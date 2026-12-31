#!/usr/bin/env node
/**
 * XKAT 本地更新源 (dev-only) — mock GitHub Releases, 免打包/免发版验证整条更新链路。
 *
 * 配套: UpdateService 读取环境变量 XKAT_UPDATE_FEED 指向本服务器;
 *   - 开发模式 (app.isPackaged === false) 直接生效
 *   - 打包产物需额外设置 XKAT_UPDATE_FEED_ALLOW_PACKAGED=1 (双开关)
 *
 * 用法:
 *   node scripts/update-feed-server.js                          # 默认 9.9.9-dev.1 + 8MB 占位包
 *   node scripts/update-feed-server.js --version 9.9.9-dev.2 --file path/to/setup.exe
 *   node scripts/update-feed-server.js --speed 128              # 限速 128 KB/s (看进度/速度/取消)
 *   node scripts/update-feed-server.js --tamper                 # Release 标注真 SHA 但下发被篡改字节 (验 SHA 失败)
 *
 * 另一终端启动应用 (在 electron 目录, bash):
 *   XKAT_UPDATE_FEED=http://127.0.0.1:8787 npm run dev
 * PowerShell:
 *   $env:XKAT_UPDATE_FEED='http://127.0.0.1:8787'; npm run dev
 * 然后: 设置页 → 检查更新 → 下载 (观察 进度/速度/取消/双 toast/SHA 校验)。
 * 说明: 应用侧不可见本工具; 生产/发布产物不带 XKAT_* 环境变量时行为与现状完全一致。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// ── 参数解析 ─────────────────────────────────────────────

function parseArgs(argv) {
  const opts = {
    version: '9.9.9-dev.1',
    file: null,
    name: null,
    port: 8787,
    speedKBps: 512,
    tamper: false,
    notes: '',
    sizeMB: 8,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--version') opts.version = next();
    else if (arg === '--file') opts.file = next();
    else if (arg === '--name') opts.name = next();
    else if (arg === '--port') opts.port = Number(next());
    else if (arg === '--speed') opts.speedKBps = Number(next());
    else if (arg === '--size') opts.sizeMB = Number(next());
    else if (arg === '--notes') opts.notes = next();
    else if (arg === '--tamper') opts.tamper = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else {
      console.error(`未知参数: ${arg}  (用 --help 查看用法)`);
      process.exit(1);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`XKAT 本地更新源 (dev-only)

用法: node scripts/update-feed-server.js [options]

  --version <tag>   发布版本号 (默认 9.9.9-dev.1; 需大于当前应用版本才有更新)
  --file <path>     作为更新包的文件 (默认自动生成 ~8MB 占位 .exe)
  --name <name>     资产文件名 (默认: --file 的 basename, 或 "XKAutoTester Setup v<version> Lite.exe")
  --port <n>        监听端口 (默认 8787)
  --speed <n>       限速 KB/s, 0 = 不限速 (默认 512)
  --size <mb>       占位包大小 MB (默认 8, 仅未指定 --file 时生效)
  --tamper          篡改模式: Release 标注真实 SHA256 但下发被改字节 (验证 SHA 校验失败提示)
  --notes <text>    附加到 Release body 的说明文字
  --help            显示本帮助
`);
}

// ── 资产准备 ─────────────────────────────────────────────

function ensureDummyExe(sizeMB) {
  const dir = path.join(os.tmpdir(), 'xkat-update-feed');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `dummy-${sizeMB}mb.exe`);
  if (!fs.existsSync(filePath)) {
    const chunk = crypto.randomBytes(1024 * 1024);
    const fd = fs.openSync(filePath, 'w');
    for (let i = 0; i < sizeMB; i++) fs.writeSync(fd, chunk);
    fs.closeSync(fd);
    console.log(`[feed] 已生成占位包: ${filePath} (${sizeMB} MB)`);
  }
  return filePath;
}

function tamper(buf) {
  const copy = Buffer.from(buf);
  const pos = Math.floor(copy.length * 0.75);
  copy[pos] = copy[pos] ^ 0xff;
  return copy;
}

// ── 启动 ─────────────────────────────────────────────────

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return printHelp();

  const filePath = opts.file ? path.resolve(opts.file) : ensureDummyExe(opts.sizeMB);
  if (!fs.existsSync(filePath)) {
    console.error(`[feed] 文件不存在: ${filePath}`);
    process.exit(1);
  }

  const fileName = opts.name || (opts.file ? path.basename(filePath) : `XKAutoTester Setup v${opts.version} Lite.exe`);
  const original = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(original).digest('hex');
  const served = opts.tamper ? tamper(original) : original;

  const base = `http://127.0.0.1:${opts.port}`;
  const downloadUrl = `${base}/download/${encodeURIComponent(fileName)}`;
  const body =
    `**${fileName}**\nSHA256: ${sha256}\n` +
    (opts.notes ? `\n${opts.notes}\n` : '') +
    `\n(本地 dev feed — scripts/update-feed-server.js)`;

  const release = {
    tag_name: `v${opts.version}`,
    name: `v${opts.version} (local dev feed)`,
    body,
    html_url: `${base}/`,
    draft: false,
    prerelease: true,
    assets: [{ name: fileName, browser_download_url: downloadUrl, size: served.length }],
  };

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/releases') {
      const payload = JSON.stringify([release]);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
      res.end(payload);
      console.log(`[feed] 200 /releases (v${opts.version})`);
      return;
    }

    if (urlPath.startsWith('/download/')) {
      console.log(
        `[feed] 200 ${urlPath} — ${(served.length / 1024 / 1024).toFixed(1)} MB, 限速 ${opts.speedKBps || '不限'} KB/s${opts.tamper ? ' [篡改]' : ''}`
      );
      const headers = {
        'Content-Type': 'application/octet-stream',
        'Content-Length': served.length,
      };
      if (!opts.speedKBps) {
        res.writeHead(200, headers);
        res.end(served);
        return;
      }
      res.writeHead(200, headers);
      const chunkSize = Math.max(8 * 1024, Math.floor((opts.speedKBps * 1024) / 10));
      let offset = 0;
      const timer = setInterval(() => {
        if (offset >= served.length) {
          clearInterval(timer);
          res.end();
          return;
        }
        const end = Math.min(offset + chunkSize, served.length);
        res.write(served.subarray(offset, end));
        offset = end;
      }, 100);
      res.on('close', () => clearInterval(timer));
      return;
    }

    // 根路径: 人读信息
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      `XKAT 本地更新源 (dev feed)\n\n` +
        `Releases API : ${base}/releases\n` +
        `下载          : ${downloadUrl}\n` +
        `资产          : ${fileName} (${(served.length / 1024 / 1024).toFixed(1)} MB)\n` +
        `版本          : v${opts.version}\n` +
        `SHA256(标注)  : ${sha256}\n`
    );
  });

  server.listen(opts.port, '127.0.0.1', () => {
    console.log('');
    console.log('════════════════════════════════════════════════════════════');
    console.log('  XKAT 本地更新源已启动 (dev-only, 仅本机回环)');
    console.log('════════════════════════════════════════════════════════════');
    console.log(`  版本(tag)   : v${opts.version}   (需大于当前安装版本才有更新)`);
    console.log(`  资产        : ${fileName}`);
    console.log(`  大小/限速   : ${(served.length / 1024 / 1024).toFixed(1)} MB @ ${opts.speedKBps || '不限'} KB/s`);
    console.log(`  篡改模式    : ${opts.tamper ? '是 (SHA 校验应失败)' : '否'}`);
    console.log(`  SHA256      : ${sha256}`);
    console.log(`  Releases API: ${base}/releases`);
    console.log('────────────────────────────────────────────────────────────');
    console.log('  另开终端启动应用并注入环境变量 (electron 目录下):');
    console.log(`    bash:       cd electron && XKAT_UPDATE_FEED=${base} npm run dev`);
    console.log(`    PowerShell: cd electron; $env:XKAT_UPDATE_FEED='${base}'; npm run dev`);
    console.log('  (打包产物验证: 再加 XKAT_UPDATE_FEED_ALLOW_PACKAGED=1)');
    console.log('  然后: 设置页 → 检查更新 → 下载 / 取消 / 安装');
    console.log('════════════════════════════════════════════════════════════');
    console.log('');
  });
}

main();
