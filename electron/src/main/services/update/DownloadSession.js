// DownloadSession — 更新下载的会话状态机 (深模块, R29 C1)。
//
// 由原 defaultDownloadStrategyFactory 闭包 (UpdateService.js :288-444) 提取:
// 进度去重 / 1s 速度节拍 / 取消归因 / 超时 / 完整性校验 / 写流清理 全部内聚于此,
// 对外接口仅 start / cancel → DownloadOutcome (对齐 ADR-0001 权威词汇)。
//
// 接缝 (两面各一个 adapter):
//   - openStream: 生产 = fetch 流 (services/update/streamSource.js), 测试 = 脚本流
//   - 文件系统复用 UpdateService 既有 fileSystem factory (写流/删除不再裸用 fs)
//
// 行为冻结 (R29 C1 决策): 语义与提取前逐点一致 —
//   1s 速度节拍 + 按百分比去重; 超时 abort → 归 cancelled 不 reject;
//   取消请求过 (旗) 或 AbortError → 一律 cancelled (ADR-0001 唯一航标);
//   writer error 在 abort/取消后静默 (防双 toast); 完整性不符 → unlink + reject。

const { IPC_CHANNELS, UPDATE_DOWNLOAD_STATE } = require('../../../shared/constants');

/**
 * 下载进度百分比 (1 位小数, 0.0 → 0.1 → ... 平滑; 整数会 0.0 直接跳 1.0)
 * @param {number} downloaded - 已下载字节
 * @param {number} total - 总字节 (0/未知 → 0)
 * @returns {number} 0~100 一位小数
 */
function calcProgressPercent(downloaded, total) {
  if (!total || total <= 0) return 0;
  return Math.min(Math.round((downloaded / total) * 1000) / 10, 100);
}

class DownloadSession {
  /**
   * @param {Object} deps
   * @param {Function} deps.openStream - async (url, signal) => { totalLength, reader },
   *   reader 实现 read() → { done, value }; 生产实现见 streamSource.js
   * @param {Object} deps.fileSystem - UpdateService fileSystem factory 实例 (createWriteStream/unlink)
   * @param {number} [deps.timeoutMs=300000] - 整次下载超时 (abort → 归 cancelled)
   */
  constructor({ openStream, fileSystem, timeoutMs = 300000 }) {
    this._openStream = openStream;
    this._fileSystem = fileSystem;
    this._timeoutMs = timeoutMs;
    this._controller = null;
    this._timer = null;
    this._speedInterval = null;
    this._cancelled = false;
  }

  /**
   * 执行一次下载到结算 (单次使用; UpdateService 每次下载新建)。
   * @param {string} downloadUrl
   * @param {string} filePath
   * @param {Object|null} eventSender - { send(channel, payload) } 进度出口 (可空)
   * @returns {Promise<{success:boolean, state?:string, filePath?:string, message?:string}>}
   */
  async start(downloadUrl, filePath, eventSender) {
    const controller = new AbortController();
    this._controller = controller;
    this._cancelled = false;
    const timer = setTimeout(() => controller.abort(), this._timeoutMs);
    this._timer = timer;

    let stream;
    try {
      stream = await this._openStream(downloadUrl, controller.signal);
    } catch (err) {
      this._cleanup();
      // 权威词汇: 取消请求过或 AbortError → cancelled 而非失败 (防 abort 竞态, ADR-0001)
      if (this._cancelled || (err && err.name === 'AbortError')) {
        return { success: false, state: UPDATE_DOWNLOAD_STATE.CANCELLED, message: 'Download cancelled' };
      }
      throw err;
    }

    const totalLength = stream.totalLength;
    const reader = stream.reader;
    let downloadedLength = 0;
    let lastReportedPercent = -1;
    let lastSpeedTime = Date.now();
    let lastSpeedDownloaded = 0;
    let currentSpeed = 0;

    const writer = this._fileSystem.createWriteStream(filePath);

    const sendProgress = () => {
      if (!eventSender) return;
      try {
        eventSender.send(IPC_CHANNELS.ON_DOWNLOAD_PROGRESS, {
          // R27: 保留 1 位小数进度 (0.0 → 0.1 → ... 平滑), 整数会 0.0 直接跳 1.0
          percent: calcProgressPercent(downloadedLength, totalLength),
          downloaded: downloadedLength,
          total: totalLength,
          speed: currentSpeed,
        });
      } catch (e) {}
    };

    this._speedInterval = setInterval(() => {
      const now = Date.now();
      const elapsed = (now - lastSpeedTime) / 1000;
      currentSpeed = elapsed > 0 ? (downloadedLength - lastSpeedDownloaded) / elapsed : 0;
      lastSpeedTime = now;
      lastSpeedDownloaded = downloadedLength;
      sendProgress();
    }, 1000);

    return new Promise((resolve, reject) => {
      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!writer.write(Buffer.from(value))) {
              await new Promise((r) => writer.once('drain', r));
            }
            downloadedLength += value.length;
            if (totalLength > 0 && eventSender) {
              const percent = calcProgressPercent(downloadedLength, totalLength);
              if (percent !== lastReportedPercent) {
                lastReportedPercent = percent;
                sendProgress();
              }
            }
          }
          writer.end();
          await new Promise((r) => writer.once('finish', r));
          // 下载完整性校验: 防下载不完整的 .exe 被执行
          if (totalLength > 0 && downloadedLength !== totalLength) {
            this._unlinkQuietly(filePath);
            reject(new Error(`下载不完整: 预期 ${totalLength} 字节, 实际 ${downloadedLength} 字节`));
            return;
          }
          this._cleanup();
          resolve({ success: true, filePath, message: 'Download completed' });
        } catch (err) {
          this._cleanup();
          this._unlinkQuietly(filePath);
          // 权威词汇: 取消/超时 abort 或已请求过取消 → 归 cancelled 不 reject (渲染层不弹失败提示)
          if (err && (err.name === 'AbortError' || this._cancelled)) {
            resolve({ success: false, state: UPDATE_DOWNLOAD_STATE.CANCELLED, message: 'Download cancelled' });
            return;
          }
          reject(err);
        }
      })();

      writer.on('error', (err) => {
        this._cleanup();
        this._unlinkQuietly(filePath);
        // 权威词汇: 已 abort 或已请求取消 → 忽略 writer error (promise 已结算, 无需二次 reject),
        // 防 abort 副产物 (ERR_STREAM_*) 在 abort 信号生效前的窗口内 reject → 渲染层双 toast。
        if (controller.signal.aborted || this._cancelled) {
          return;
        }
        reject(err);
      });
    });
  }

  /**
   * 取消进行中的下载 — 先置旗再 abort (abort 竞态期间任何流/连接错误都归 cancelled)。
   * 无活跃控制器视为"已无下载"幂等成功 (state=no_active), 不打扰 UI。
   * @returns {{success:boolean, state:string, message:string}}
   */
  cancel() {
    this._cancelled = true;
    if (this._controller) {
      try {
        this._controller.abort();
      } catch (e) {
        /* ignore */
      }
      return { success: true, state: UPDATE_DOWNLOAD_STATE.CANCELLED, message: 'Download cancellation requested' };
    }
    return { success: true, state: UPDATE_DOWNLOAD_STATE.NO_ACTIVE, message: 'No active download' };
  }

  _cleanup() {
    if (this._speedInterval) {
      clearInterval(this._speedInterval);
      this._speedInterval = null;
    }
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._controller = null;
  }

  _unlinkQuietly(filePath) {
    try {
      this._fileSystem.unlink(filePath);
    } catch (e) {
      /* ignore */
    }
  }
}

module.exports = { DownloadSession, calcProgressPercent };
