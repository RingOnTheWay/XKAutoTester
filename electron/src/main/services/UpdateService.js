// UpdateService — 自动更新深模块。
//
// 藏 5 类副作用 (HTTP×2 + fs + spawn + app.quit) + 60+ 行错误分类 + 构造期 I/O。
// 下载会话 (进度/速度/取消归因/完整性) 在 services/update/DownloadSession.js (R29 C1 深模块)。
// factory-or-default (对称 I18nService.js 3-factory + PagePackageService.js 2-factory)。
//
// 生产: new UpdateService(versionService, userDataService)  # 2 参, opts 默认 {}
// 测试: new UpdateService(versionService, userDataService, { updateSourceFactory: fake, ... })
//
// 内部组织:
//   _ensureInitialized()        — 懒初始化 (首次 downloadUpdate 触发 ensureDir + cleanupOldUpdates)
//   _cleanupOldUpdates()        — 清理旧 .exe 文件 (经 fileSystem factory)
//   checkForUpdate()            — updateSource.fetchLatestRelease → versionComparator → 提取 asset
//   downloadUpdate()            — 懒初始化 + fileSystem.exists 快路径 + 新建 DownloadSession 执行下载
//   installUpdate()             — fileSystem.exists 检查 + installStrategy.install
//   deleteUpdateFile()          — fileSystem.exists + fileSystem.unlink

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { app } = require('electron');
const { spawn } = require('child_process');
const { ensureDirectoryExists } = require('../utils/pathHelper');
const { UPDATE_DOWNLOAD_STATE } = require('../../shared/constants');
const { compareVersions, normalizeVersionTag } = require('../utils/versionCompare');
const { isPathInside } = require('../utils/pathGuard');
const { DownloadSession, calcProgressPercent } = require('./update/DownloadSession');
const { buildFetchDispatcher, defaultStreamSourceFactory } = require('./update/streamSource');

const GITHUB_OWNER = 'RingOnTheWay';
const GITHUB_REPO = 'XKAutoTester';
const GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;

// ── R30: 本地更新回环 (dev-only) ─────────────────────────────────
// XKAT_UPDATE_FEED 指向本地 mock 更新源 (scripts/update-feed-server.js) 时,
// 检查更新与下载全部改走该源 —— 免打包免发版即可验证整条更新链路。
// 安全门: 默认仅开发模式 (app.isPackaged === false) 生效;
// 打包产物需额外显式设置 XKAT_UPDATE_FEED_ALLOW_PACKAGED=1 (双开关, 供本地验证打包产物;
// 发布给用户的机器不会带这两个变量, 行为与现状一致)。
/**
 * @returns {string|null} 归一化后的 feed 基址 (无尾斜杠); 未启用/非法时 null
 */
function resolveDevUpdateFeed() {
  const raw = process.env.XKAT_UPDATE_FEED;
  if (!raw) return null;
  try {
    if (app.isPackaged && process.env.XKAT_UPDATE_FEED_ALLOW_PACKAGED !== '1') return null;
  } catch {
    return null;
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

// ── module-level 纯函数 (对称 I18nService default factory 模式) ──
// (compareVersions 已抽取至 utils/versionCompare, 见文件头部 import)

/** GitHub release 下载可信 host 白名单 (P0-4: 防下载任意 URL) */
const TRUSTED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com'];

/** 更新包扩展名白名单 (P0-4: 防写入任意文件类型) */
const UPDATE_FILE_EXTENSIONS = ['.exe', '.zip'];

/**
 * 清洗更新文件名 (P0-4: 防路径穿越)。
 * 仅保留 basename + 白名单扩展名, 非法时返回 null。
 * @param {string} rawFileName
 * @returns {string|null}
 */
function sanitizeUpdateFileName(rawFileName) {
  if (typeof rawFileName !== 'string' || !rawFileName.trim()) return null;
  const fileName = path.basename(rawFileName); // 剥离一切路径成分
  const ext = path.extname(fileName).toLowerCase();
  if (!UPDATE_FILE_EXTENSIONS.includes(ext)) return null;
  // 防控制字符/隐藏文件残留 (basename 已保证无路径分隔符, 扩展名已白名单)
  if (!/^[^\x00-\x1f]+$/.test(fileName)) return null;
  return fileName;
}

/**
 * 校验下载 URL 是否属于本项目 GitHub release 域 (P0-4: 防下载任意 URL 落盘)。
 * @param {string} url
 * @returns {boolean}
 */
function isTrustedDownloadUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return TRUSTED_DOWNLOAD_HOSTS.includes(host);
  } catch {
    return false;
  }
}

/** 错误分类纯函数: 将 axios/network error 转 classified error (含 .code + .statusCode) */
function normalizeUpdateError(error) {
  let errorCode = 'unknown';
  let errorMessage = error.message;

  if (error.response) {
    const status = error.response.status;
    switch (status) {
      case 403:
        if (error.response.headers && error.response.headers['x-ratelimit-remaining'] === '0') {
          errorCode = 'rate_limited';
          errorMessage = 'API rate limit exceeded';
        } else {
          errorCode = 'forbidden';
          errorMessage = 'Access forbidden';
        }
        break;
      case 404:
        errorCode = 'repo_not_found';
        errorMessage = 'Repository not found';
        break;
      case 429:
        errorCode = 'rate_limited';
        errorMessage = 'Too many requests';
        break;
      default:
        errorCode = `http_${status}`;
        errorMessage = `HTTP error ${status}`;
        break;
    }
  } else {
    // R27: fetch 化后底层错误包在 error.cause (fetch 的 TypeError/AggregateError) —
    // axios 时代 error.code 顶层语义失效 → 递归提取 cause 链的 code
    let code = error.code;
    if (!code && error.cause) {
      code = error.cause.code;
      if (!code && error.cause.errors && error.cause.errors[0]) {
        code = error.cause.errors[0].code;
      }
    }
    switch (code) {
      case 'ECONNREFUSED':
        errorCode = 'connection_refused';
        errorMessage = 'Connection refused';
        break;
      case 'ECONNRESET':
        errorCode = 'connection_reset';
        errorMessage = 'Connection reset';
        break;
      case 'ETIMEDOUT':
      case 'ECONNABORTED':
        errorCode = 'timeout';
        errorMessage = 'Connection timed out';
        break;
      case 'ENOTFOUND':
        errorCode = 'dns_failed';
        errorMessage = 'DNS resolution failed';
        break;
      case 'ENETUNREACH':
        errorCode = 'network_unreachable';
        errorMessage = 'Network unreachable';
        break;
      case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      case 'CERT_HAS_EXPIRED':
      case 'DEPTH_ZERO_SELF_SIGNED_CERT':
      case 'SELF_SIGNED_CERT_IN_CHAIN':
      case 'ERR_TLS_CERT_ALTNAME_INVALID':
      case 'ERR_TLS_PROTOCOL_VERSION':
        errorCode = 'ssl_failed';
        errorMessage = 'SSL certificate verification failed';
        break;
      default:
        // R27: code 为空 (无 response/code/cause) → 保持 unknown 兜底, 不造 network_undefined
        if (code) {
          errorCode = `network_${code}`;
          errorMessage = `Network error: ${code}`;
        }
        break;
    }
  }

  const errorObj = new Error(errorMessage);
  errorObj.code = errorCode;
  errorObj.statusCode = error.response ? error.response.status : null;
  return errorObj;
}

/**
 * 从 GitHub Release body 解析 SHA256 hash, 按 asset 名匹配。
 * 约定格式 (多 asset Release notes, 各 asset 独立标注):
 *   **XKAutoTester Setup v2.0.0.exe**
 *   SHA256: a3f5b8c1d2e4f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1
 *
 *   **XKAutoTester Setup v2.0.0 Lite.exe**
 *   SHA256: b4c6d9e2f3a5b7c8d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2
 *
 * 解析顺序:
 * 1. 若传 fileName, 优先找 `**<fileName>**` 后的 SHA256 (asset 专属 hash)
 * 2. 回退: 取首个 SHA256 行 (兼容旧格式单 hash Release, 不区分 asset)
 * 3. 都没找到返 null (向后兼容, 跳过校验)
 *
 * @param {string} body - Release notes body
 * @param {string} [fileName] - asset 文件名 (可选, 多 asset 时按名匹配)
 * @returns {string|null} 64位小写 hex hash, 未找到返 null
 */
function parseSha256FromBody(body, fileName) {
  if (typeof body !== 'string' || body.length === 0) return null;

  // 优先: 按 fileName 匹配 asset 专属 hash
  if (fileName) {
    // 转义 fileName 中的正则特殊字符 (如 . + ( ))
    const escapedName = fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // R26 P3-2: 块边界 `(?:(?!\*\*)[\s\S])*?` 防跨 asset 块误配 — 原 `[\s\S]*?` 非贪婪
    // 会取到下一个 asset 块的 SHA256 (A 块无 hash 时误配 B 块的 hash); [\s\S] 允许跨换行
    const assetPattern = new RegExp(
      `\\*\\*${escapedName}\\*\\*(?:(?!\\*\\*)[\\s\\S])*?SHA256:\\s*([a-fA-F0-9]{64})\\b`,
      'i'
    );
    const assetMatch = body.match(assetPattern);
    if (assetMatch) return assetMatch[1].toLowerCase();
    // R26 P3-2: body 含该 asset 标记但块内无 hash → 明确 null (不跨块/回退到别的 asset hash 误配)
    if (body.includes(`**${fileName}**`)) return null;
  }

  // 回退: 取首个 SHA256 行 (兼容旧格式单 hash Release)
  const fallbackMatch = body.match(/SHA256:\s*([a-fA-F0-9]{64})\b/);
  return fallbackMatch ? fallbackMatch[1].toLowerCase() : null;
}

/**
 * 计算文件 SHA256 (流式, 避免大文件 OOM)。
 * @param {string} filePath - 待校验文件路径
 * @returns {Promise<string>} 64位小写 hex hash
 */
async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

// ── 默认 factory (factory-or-default, 对称 I18nService 3-factory + PagePackageService 2-factory) ──

const defaultFileSystemFactory = () => ({
  ensureDir: (dir) => ensureDirectoryExists(dir),
  exists: (p) => fs.existsSync(p),
  stat: (p) => fs.statSync(p),
  unlink: (p) => fs.unlinkSync(p),
  readdir: (dir) => fs.readdirSync(dir),
  createWriteStream: (p) => fs.createWriteStream(p),
});

// R25: axios → Node 22 全局 fetch + undici Agent — buildFetchDispatcher 移至
// services/update/streamSource.js (check 与 download 两条 HTTP 路径共用)。

const defaultUpdateSourceFactory = (httpsAgent, feedBaseUrl = null) => ({
  async fetchLatestRelease() {
    const dispatcher = buildFetchDispatcher(httpsAgent);
    // R30: dev-feed 模式改请求本地源 (GitHub 同构 JSON); 生产恒为 GitHub API
    const apiUrl = feedBaseUrl ? `${feedBaseUrl}/releases` : GITHUB_API_URL;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let response;
      try {
        response = await fetch(apiUrl, {
          headers: {
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'XKAutoTester-Update-Checker',
          },
          signal: controller.signal,
          ...(dispatcher ? { dispatcher } : {}),
        });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) {
        throw new Error(`GitHub API 请求失败: HTTP ${response.status}`);
      }
      const releases = await response.json();
      if (!Array.isArray(releases) || releases.length === 0) return null;
      // 本项目仅发布 dev/prerelease, 若过滤 prerelease 会找不到任何候选导致永远"已是最新"。
      // 故仅排除 draft, 新旧统一交由 compareVersions 按 tag 语义版本判定, 取最高者。
      const candidates = releases.filter((r) => !r.draft && r.tag_name);
      if (candidates.length === 0) return null;
      return candidates.sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0];
    } catch (error) {
      throw normalizeUpdateError(error);
    }
  },
});

// DownloadSession 默认工厂: 每次下载由 UpdateService 传入 deps 新建会话 (单次使用)
const defaultDownloadSessionFactory = (deps) => new DownloadSession(deps);

const defaultInstallStrategyFactory = () => ({
  async install(filePath) {
    // SHA256 校验已在 UpdateService.installUpdate 层完成, 此处直接 spawn。
    const detached = spawn(filePath, ['--force-run'], {
      detached: true,
      stdio: 'ignore',
    });
    // R30: 防未处理 'error' 事件 (损坏/非可执行文件时 ChildProcess error 无监听会抛未捕获异常)
    detached.on('error', (err) => {
      console.error('[UpdateService] installer spawn failed:', err && err.message);
    });
    detached.unref();
    setTimeout(() => {
      app.quit();
    }, 1000);
    return { success: true };
  },
});

// 默认 hash 计算器 (流式 SHA256), 测试可注入 fake
const defaultHashCalculatorFactory = () => ({
  compute: computeFileSha256,
});

// ── UpdateService 类 ──

class UpdateService {
  /**
   * @param {Object} versionService
   * @param {Object} userDataService
   * @param {Object} [opts] - factory-or-default (全可选, 生产不传)
   * @param {Function} [opts.updateSourceFactory] - 默认包装 fetch + 错误分类
   * @param {Function} [opts.streamSourceFactory] - 默认包装 fetch 流 (DownloadSession.openStream 生产 adapter)
   * @param {Function} [opts.downloadSessionFactory] - 默认 new DownloadSession(deps); 测试注入 fake 会话
   * @param {number} [opts.downloadTimeoutMs] - 下载超时 (默认 300000, abort → 归 cancelled)
   * @param {Function} [opts.installStrategyFactory] - 默认包装 spawn + app.quit
   * @param {Function} [opts.fileSystemFactory] - 默认包装 fs 5 方法 + ensureDirectoryExists
   * @param {Function} [opts.versionComparator] - 默认 module-level compareVersions
   * @param {Function} [opts.hashCalculatorFactory] - 默认包装 crypto SHA256 流式计算
   */
  constructor(versionService, userDataService, opts = {}) {
    this.versionService = versionService;
    this.userDataService = userDataService;
    this.updateDir = path.join(userDataService.getUserConfigPath(), 'updates');
    this._initialized = false; // 懒初始化 flag (对称 I18nService.initialized)
    this._updateSourceFactory = opts.updateSourceFactory || defaultUpdateSourceFactory;
    this._streamSourceFactory = opts.streamSourceFactory || defaultStreamSourceFactory;
    this._downloadSessionFactory = opts.downloadSessionFactory || defaultDownloadSessionFactory;
    this._downloadTimeoutMs = opts.downloadTimeoutMs || 300000;
    this._installStrategyFactory = opts.installStrategyFactory || defaultInstallStrategyFactory;
    this._fileSystemFactory = opts.fileSystemFactory || defaultFileSystemFactory;
    this._versionComparator = opts.versionComparator || compareVersions;
    this._hashCalculatorFactory = opts.hashCalculatorFactory || defaultHashCalculatorFactory;
    this._allowInsecureSSL = !!opts.allowInsecureSSL;
    // R30: dev-only 本地更新源 (默认打包产物忽略; 见 resolveDevUpdateFeed)
    this._devFeed = resolveDevUpdateFeed();
    this._devFeedOrigin = this._devFeed ? new URL(this._devFeed).origin : null;
    if (this._devFeed) {
      console.warn(
        `[UpdateService] DEV UPDATE FEED 生效 — 检查更新/下载走本地源: ${this._devFeed}` +
          (app.isPackaged ? ' (打包产物 + ALLOW_PACKAGED 双开关!)' : ' (开发模式)')
      );
    }
    // 预构建 httpsAgent: allowInsecureSSL=true 时跳过证书校验 (用于代理/加速等导致证书异常的场景)
    this._httpsAgent = this._allowInsecureSSL ? new https.Agent({ rejectUnauthorized: false }) : undefined;
    this._updateSource = this._updateSourceFactory(this._httpsAgent, this._devFeed);
    this._streamSource = this._streamSourceFactory(this._httpsAgent);
    this._installStrategy = this._installStrategyFactory();
    this._fileSystem = this._fileSystemFactory();
    this._hashCalculator = this._hashCalculatorFactory();
    // 在飞下载会话 (cancelDownload 代理目标; 完成/失败后由 downloadUpdate finally 清引用)
    this._activeSession = null;
    // checkForUpdate 解析 Release body 后存此处, 供 download/install 校验
    // P3-2: 全局单值改按文件名 Map — 两次 checkForUpdate (完整/Lite) 交替时
    // 旧文件不再被新 hash 误拒; 单文件场景回退 _expectedSha256 兼容
    this._expectedSha256Map = new Map();
    this._expectedSha256 = null;
  }

  /**
   * P3-2: 按文件名取预期 SHA256 — Map 优先 (checkForUpdate 按 asset 名绑定),
   * 回退 _expectedSha256 (直接注入/旧行为兼容)。
   * @param {string|null} fileName
   * @returns {string|null}
   */
  _getExpectedSha256(fileName) {
    if (fileName) {
      const hit = this._expectedSha256Map.get(fileName);
      if (hit !== undefined) return hit;
    }
    return this._expectedSha256;
  }

  /**
   * 运行时切换 allowInsecureSSL (设置页 toggle 触发, 立即生效).
   * 重新构建 httpsAgent + updateSource + streamSource; install/fileSystem 不受影响.
   * 在飞下载会话不受影响 — 会话持自身 controller (R29 C1: 修「切换后无法取消在飞下载」竞态).
   * @param {boolean} enable
   */
  setAllowInsecureSSL(enable) {
    const next = !!enable;
    if (next === this._allowInsecureSSL) return;
    this._allowInsecureSSL = next;
    this._httpsAgent = next ? new https.Agent({ rejectUnauthorized: false }) : undefined;
    this._updateSource = this._updateSourceFactory(this._httpsAgent, this._devFeed);
    this._streamSource = this._streamSourceFactory(this._httpsAgent);
  }

  /**
   * R30: 下载 URL 信任校验 — 默认仅 GitHub 域 (isTrustedDownloadUrl 纯函数不变);
   * dev-feed 模式下额外放行 feed 源同源。_devFeedOrigin 仅开发模式/双开关下非空,
   * 打包发布产物恒为 null → 行为与现状一致。
   * @param {string} url
   * @returns {boolean}
   */
  _isTrustedDownloadUrl(url) {
    if (isTrustedDownloadUrl(url)) return true;
    if (this._devFeedOrigin) {
      try {
        return new URL(url).origin === this._devFeedOrigin;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * 启动期二段构造: 接收 config 对象应用初始配置 (对称 ApkParserService.initialize).
   * 当前仅应用 allowInsecureSSL; 懒初始化 (_ensureInitialized) 不受影响.
   * @param {object} config - config.json 解析后的对象
   */
  initialize(config) {
    const allowInsecureSSL = !!(config && config.APP_SETTINGS && config.APP_SETTINGS.allowInsecureSSL);
    this.setAllowInsecureSSL(allowInsecureSSL);
  }

  // 懒初始化 (消除构造期 I/O, 对称 I18nService.init 幂等模式)
  _ensureInitialized() {
    if (this._initialized) return;
    this._fileSystem.ensureDir(this.updateDir);
    this._cleanupOldUpdates();
    this._initialized = true;
  }

  /**
   * 判断当前是否完整版安装 (含 bundled .venv)。
   * 完整版: 打包模式 process.resourcesPath/.venv 存在 (extraResources 含 .venv)
   * Lite 版/开发模式: .venv 不存在
   */
  _isFullInstall() {
    try {
      if (!app.isPackaged) return false; // 开发模式不作完整版判定
      const venvPath = path.join(process.resourcesPath, '.venv');
      return fs.existsSync(venvPath);
    } catch {
      return false;
    }
  }

  _cleanupOldUpdates() {
    try {
      if (this._fileSystem.exists(this.updateDir)) {
        const files = this._fileSystem.readdir(this.updateDir);
        for (const file of files) {
          // P3-6: 按白名单扩展名统一清理 (原仅 .exe, .zip 资产下载后永不清理)
          if (file.endsWith('.exe') || file.endsWith('.zip')) {
            const filePath = path.join(this.updateDir, file);
            try {
              this._fileSystem.unlink(filePath);
            } catch (e) {
              console.error('[UpdateService] Failed to delete old update file:', filePath, e.message);
            }
          }
        }
      }
    } catch (error) {
      console.error('[UpdateService] Cleanup old updates failed:', error.message);
    }
  }

  async checkForUpdate() {
    const latestRelease = await this._updateSource.fetchLatestRelease();

    if (!latestRelease) {
      return {
        hasUpdate: false,
        currentVersion: this.versionService.getFullVersion(),
        latestVersion: this.versionService.getFullVersion(),
        secure: false, // 无 release 不存在安装场景, secure=false
      };
    }

    const latestVersion = normalizeVersionTag(latestRelease.tag_name);
    // 用 fullVersion (含 prerelease, 如 0.1.5-dev.2) 与 tag 去 v 后的 latestVersion 比较。
    // 若用 version (0.1.5), 会把 prerelease 段解析成数字段导致同版本误判为有更新。
    const currentVersion = this.versionService.getFullVersion();
    const hasUpdate = this._versionComparator(currentVersion, latestVersion) < 0;

    let downloadUrl = null;
    let fileName = null;
    let fileSize = 0;

    if (hasUpdate && latestRelease.assets && latestRelease.assets.length > 0) {
      // 按当前安装类型选 asset, 避免完整版用户被降级更新为 Lite
      // 完整版: process.resourcesPath/.venv 存在 (extraResources 含 .venv)
      // Lite 版: .venv 未打包
      const isLiteInstall = !this._isFullInstall();
      let exeAsset;
      if (isLiteInstall) {
        // Lite 版: 优先选 Lite asset
        exeAsset = latestRelease.assets.find((a) => a.name.endsWith('.exe') && a.name.includes('Lite'));
      } else {
        // 完整版: 优先选非 Lite 的 .exe
        exeAsset = latestRelease.assets.find((a) => a.name.endsWith('.exe') && !a.name.includes('Lite'));
      }
      // 回退: 任意 .exe
      if (!exeAsset) {
        exeAsset = latestRelease.assets.find((a) => a.name.endsWith('.exe'));
      }
      if (exeAsset) {
        downloadUrl = exeAsset.browser_download_url;
        fileName = exeAsset.name;
        fileSize = exeAsset.size;
      }
    }

    // 解析 Release body 中的 SHA256, 按 fileName 匹配 asset 专属 hash
    // 完整版用户匹配完整包 hash, Lite 版用户匹配 Lite 包 hash, 互不干扰
    const sha256 = parseSha256FromBody(latestRelease.body || '', fileName);
    // P3-2: 按文件名绑定 hash (Map), 旧 _expectedSha256 保留最近一次值兼容
    const mapKey = sanitizeUpdateFileName(fileName) || fileName;
    if (mapKey) {
      this._expectedSha256Map.set(mapKey, sha256);
    }
    this._expectedSha256 = sha256;

    return {
      hasUpdate,
      currentVersion,
      latestVersion,
      // R27: UI 显示保留 'v' 前缀 (与 tag_name 一致) — latestVersion 给比较器用 (semver 需剥 v)
      latestVersionDisplay: latestRelease.tag_name,
      releaseNotes: latestRelease.body || '',
      releaseName: latestRelease.name || '',
      downloadUrl,
      fileName,
      fileSize,
      sha256, // 透出给 UI 显示校验状态 (null 表示 Release 未预埋 hash)
      secure: sha256 !== null, // 是否可安全安装 (有 hash 才能 download/install)
      htmlUrl: latestRelease.html_url,
    };
  }

  /**
   * R27: 取消进行中的更新下载 — 代理到活跃会话 (会话持自身取消旗 + abort controller)。
   * 无活跃会话 → 幂等成功 (state=no_active), 不打扰 UI。
   */
  cancelDownload() {
    if (!this._activeSession) {
      return { success: true, state: UPDATE_DOWNLOAD_STATE.NO_ACTIVE, message: 'No active download' };
    }
    return this._activeSession.cancel();
  }

  async downloadUpdate(downloadUrl, fileName, eventSender) {
    try {
      this._ensureInitialized(); // 懒初始化触发

      // P0-4: 文件名清洗 + 下载 URL 域名校验, 防路径穿越/任意文件删除写入。
      // 渲染进程可传任意 fileName/downloadUrl, 此处做最后一次强制校验。
      const safeFileName = sanitizeUpdateFileName(fileName);
      if (!safeFileName) {
        const err = new Error('非法更新文件名, 拒绝下载');
        err.code = 'invalid_file_name';
        throw err;
      }
      if (!this._isTrustedDownloadUrl(downloadUrl)) {
        const err = new Error('非法下载地址, 拒绝下载');
        err.code = 'invalid_download_url';
        throw err;
      }

      // 严格拒绝无 hash 版本, 防供应链攻击。
      // P3-2: 按清洗后的文件名查 hash (Map 优先); 未查到表示 checkForUpdate 未调
      // 或 Release 未预埋 hash, 一律拒绝下载。
      if (!this._getExpectedSha256(safeFileName)) {
        const err = new Error('Release 缺少 SHA256 hash, 拒绝下载 (安全闭环)');
        err.code = 'missing_hash';
        throw err;
      }

      const filePath = path.join(this.updateDir, safeFileName);

      if (this._fileSystem.exists(filePath)) {
        // 快路径也校验 SHA256: 防止已被篡改/损坏的缓存文件被直接安装
        const verifyError = await this._verifySha256IfExists(filePath);
        if (verifyError) {
          // 校验失败 → 删除缓存文件, 走全量下载
          console.error(`[UpdateService] 缓存文件 SHA256 校验失败, 重新下载: ${verifyError}`);
          try {
            this._fileSystem.unlink(filePath);
          } catch (e) {
            /* ignore */
          }
        } else {
          return {
            success: true,
            filePath,
            message: 'File already downloaded',
          };
        }
      }

      // R29 C1: 每次下载新建会话 (DownloadSession 持自身取消旗/controller, 单次使用);
      // 重建 streamSource (如 allowInsecureSSL 切换) 不影响在飞会话 — 会话已捕获 openStream。
      const session = this._downloadSessionFactory({
        openStream: this._streamSource,
        fileSystem: this._fileSystem,
        timeoutMs: this._downloadTimeoutMs,
      });
      this._activeSession = session;
      let result;
      try {
        result = await session.start(downloadUrl, filePath, eventSender);
      } finally {
        if (this._activeSession === session) this._activeSession = null;
      }

      // UI 取消 (abort) — 临时文件已清, 直接返回, 跳过 SHA 校验防误报下载失败
      if (result && result.state === UPDATE_DOWNLOAD_STATE.CANCELLED) {
        return result;
      }

      // 下载完成后校验 SHA256: 防止下载不完整/中间人篡改
      const postDownloadError = await this._verifySha256IfExists(filePath);
      if (postDownloadError) {
        try {
          this._fileSystem.unlink(filePath);
        } catch (e) {
          /* ignore */
        }
        throw new Error(`下载文件 SHA256 校验失败: ${postDownloadError}`);
      }

      return result;
    } catch (error) {
      console.error('[UpdateService] Download update failed:', error.message);
      // 保留 missing_hash code 透出给 UI 区分 (而非统一 unknown)
      const wrapped = new Error(`Failed to download update: ${error.message}`);
      if (error.code) wrapped.code = error.code;
      throw wrapped;
    }
  }

  async installUpdate(filePath) {
    try {
      // R26 P2-3: filePath 必须位于 updateDir 内 — 与 deleteUpdateFile 对称。
      // 渲染层可控, 原无约束: 任意路径文件 hash 匹配即被 spawn 执行 (--force-run)
      if (typeof filePath !== 'string' || !isPathInside(this.updateDir, filePath)) {
        throw new Error('path outside update directory');
      }
      if (!this._fileSystem.exists(filePath)) {
        throw new Error('Update file not found');
      }
      // 严格拒绝无 hash 版本安装。 (P3-2: 按文件 basename 查 hash)
      if (!this._getExpectedSha256(path.basename(filePath))) {
        const err = new Error('Release 缺少 SHA256 hash, 拒绝安装 (安全闭环)');
        err.code = 'missing_hash';
        throw err;
      }
      // 安装前重新校验 SHA256: 防止下载后被替换/篡改 (TOCTOU)
      const verifyError = await this._verifySha256IfExists(filePath);
      if (verifyError) {
        throw new Error(`安装前 SHA256 校验失败: ${verifyError}`);
      }
      return await this._installStrategy.install(filePath);
    } catch (error) {
      console.error('[UpdateService] Install update failed:', error.message);
      const wrapped = new Error(`Failed to install update: ${error.message}`);
      if (error.code) wrapped.code = error.code;
      throw wrapped;
    }
  }

  /**
   * 校验文件 SHA256, 仅当该文件有预期 hash 时执行。
   * downloadUpdate/installUpdate 入口已严格拒绝无 hash,
   * 此处保留跳过分支仅作防御性兜底 (例如直接调 _verifySha256IfExists 的内部测试)。
   * @param {string} filePath - 待校验文件路径
   * @returns {Promise<string|null>} null=通过/跳过; string=失败原因
   */
  async _verifySha256IfExists(filePath) {
    // P3-2: 按文件 basename 查 hash (Map 优先)
    const expectedSha256 = this._getExpectedSha256(path.basename(filePath));
    if (!expectedSha256) return null; // 防御性兜底 (入口已拒绝)
    let actualHash;
    try {
      actualHash = await this._hashCalculator.compute(filePath);
    } catch (e) {
      return `计算 hash 失败: ${e.message}`;
    }
    if (actualHash !== expectedSha256) {
      return `预期 ${expectedSha256}, 实际 ${actualHash}`;
    }
    return null;
  }

  async deleteUpdateFile(filePath) {
    try {
      // P3-1: 仅允许删除 updateDir 内文件 — filePath 渲染层可控,
      // 一旦经 IPC 暴露即任意文件删除 (当前无暴露, 防御性收口)
      if (typeof filePath !== 'string' || !filePath || !isPathInside(this.updateDir, filePath)) {
        return { success: false, error: 'path outside update directory' };
      }
      if (this._fileSystem.exists(filePath)) {
        this._fileSystem.unlink(filePath);
      }
      return { success: true };
    } catch (error) {
      console.error('[UpdateService] Delete update file failed:', error.message);
      return { success: false, error: error.message };
    }
  }
}

module.exports = {
  UpdateService,
  normalizeUpdateError,
  parseSha256FromBody,
  calcProgressPercent,
  computeFileSha256,
  sanitizeUpdateFileName,
  isTrustedDownloadUrl,
  resolveDevUpdateFeed,
};
