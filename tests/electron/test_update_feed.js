// 本地更新源 (dev feed, R30) 单测 — 环境门控 / URL 信任面 / checkForUpdate 源重定向。
// 需用 --require tests/electron/_setup.js 预加载 electron mock (app.isPackaged 缺省 undefined = 开发模式)。
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const UPDATE_SERVICE_PATH = path.join(__dirname, '..', '..', 'electron', 'src', 'main', 'services', 'UpdateService.js');
const { UpdateService, resolveDevUpdateFeed } = require(UPDATE_SERVICE_PATH);

const { app } = require('electron');

function makeFakeVersionService() {
  return { getVersion: () => '0.1.0', getFullVersion: () => '0.1.0' };
}
function makeFakeUserDataService() {
  return { getUserConfigPath: () => path.join('/fake', 'config') };
}
function makeService() {
  return new UpdateService(makeFakeVersionService(), makeFakeUserDataService(), {});
}

afterEach(() => {
  delete process.env.XKAT_UPDATE_FEED;
  delete process.env.XKAT_UPDATE_FEED_ALLOW_PACKAGED;
  delete app.isPackaged;
});

// ── resolveDevUpdateFeed: 门控与归一化 ─────────────────────

test('resolveDevUpdateFeed: 未设置 → null', () => {
  assert.strictEqual(resolveDevUpdateFeed(), null);
});

test('resolveDevUpdateFeed: 开发模式 + 合法 http 地址 → 归一化 (去尾斜杠)', () => {
  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787/';
  assert.strictEqual(resolveDevUpdateFeed(), 'http://127.0.0.1:8787');

  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787/sub/path/';
  assert.strictEqual(resolveDevUpdateFeed(), 'http://127.0.0.1:8787/sub/path', '保留子路径');
});

test('resolveDevUpdateFeed: 非法协议 / 非法 URL → null', () => {
  process.env.XKAT_UPDATE_FEED = 'ftp://127.0.0.1:8787';
  assert.strictEqual(resolveDevUpdateFeed(), null);

  process.env.XKAT_UPDATE_FEED = 'not-a-url';
  assert.strictEqual(resolveDevUpdateFeed(), null);
});

test('resolveDevUpdateFeed: 打包产物默认忽略 (需双开关 ALLOW_PACKAGED)', () => {
  app.isPackaged = true;
  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787';
  assert.strictEqual(resolveDevUpdateFeed(), null, '打包 + 仅 feed 变量 → 忽略');

  process.env.XKAT_UPDATE_FEED_ALLOW_PACKAGED = '1';
  assert.strictEqual(resolveDevUpdateFeed(), 'http://127.0.0.1:8787', '双开关 → 启用');
});

// ── _isTrustedDownloadUrl: 信任面 ───────────────────────────

test('_isTrustedDownloadUrl: 无 feed 时仅 GitHub 域', () => {
  const svc = makeService();
  assert.strictEqual(svc._devFeed, null);
  assert.strictEqual(svc._isTrustedDownloadUrl('https://github.com/a/b.exe'), true);
  assert.strictEqual(svc._isTrustedDownloadUrl('http://127.0.0.1:8787/x.exe'), false, '无 feed 不放行本地');
  assert.strictEqual(svc._isTrustedDownloadUrl('https://evil.example.com/x.exe'), false);
});

test('_isTrustedDownloadUrl: feed 模式放行 feed 同源, 其它依旧拒绝', () => {
  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787';
  const svc = makeService();
  assert.strictEqual(svc._devFeed, 'http://127.0.0.1:8787');

  assert.strictEqual(svc._isTrustedDownloadUrl('http://127.0.0.1:8787/download/x.exe'), true, 'feed 同源放行');
  assert.strictEqual(svc._isTrustedDownloadUrl('https://github.com/a/b.exe'), true, 'GitHub 依旧放行');
  assert.strictEqual(svc._isTrustedDownloadUrl('http://127.0.0.1:9999/x.exe'), false, '同 host 不同端口拒绝');
  assert.strictEqual(svc._isTrustedDownloadUrl('https://evil.example.com/x.exe'), false);
});

// ── checkForUpdate: 源重定向 (端到端) ───────────────────────

function makeReleasePayload(downloadUrl) {
  return [
    {
      tag_name: 'v9.9.9-dev.1',
      name: 'v9.9.9-dev.1 (local dev feed)',
      body: `**XKAutoTester Setup v9.9.9-dev.1 Lite.exe**\nSHA256: ${'a'.repeat(64)}\n`,
      html_url: 'http://127.0.0.1:8787/',
      draft: false,
      prerelease: true,
      assets: [
        {
          name: 'XKAutoTester Setup v9.9.9-dev.1 Lite.exe',
          browser_download_url: downloadUrl,
          size: 1024,
        },
      ],
    },
  ];
}

test('checkForUpdate: feed 模式请求本地 /releases 并返回其资产', async () => {
  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787';
  const downloadUrl = 'http://127.0.0.1:8787/download/XKAutoTester%20Setup%20v9.9.9-dev.1%20Lite.exe';
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => makeReleasePayload(downloadUrl) };
  };
  try {
    const svc = makeService();
    const result = await svc.checkForUpdate();

    assert.strictEqual(calls[0], 'http://127.0.0.1:8787/releases', 'checkForUpdate 改请求本地源');
    assert.strictEqual(result.hasUpdate, true, '9.9.9-dev.1 > 0.1.0');
    assert.strictEqual(result.downloadUrl, downloadUrl, '资产下载 URL 来自本地源');
    assert.strictEqual(result.sha256, 'a'.repeat(64), 'Release body SHA256 解析正常');
    assert.strictEqual(result.secure, true);
  } finally {
    global.fetch = originalFetch;
  }
});

test('checkForUpdate: 打包产物 (无双开关) 依旧请求 GitHub API', async () => {
  app.isPackaged = true;
  process.env.XKAT_UPDATE_FEED = 'http://127.0.0.1:8787';
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] };
  };
  try {
    const svc = makeService();
    assert.strictEqual(svc._devFeed, null, '打包产物 feed 未生效');
    await svc.checkForUpdate();
    assert.ok(calls[0].startsWith('https://api.github.com/'), `请求 GitHub API (实际: ${calls[0]})`);
  } finally {
    global.fetch = originalFetch;
  }
});
