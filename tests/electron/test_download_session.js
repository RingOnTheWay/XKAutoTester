// DownloadSession 单测 — 深模块接缝直测 (R29 C1)。
// 接缝: openStream 注入脚本流 (不再 mock global.fetch / 伸手私有字段); fileSystem 注入 fake;
//      mock.timers 驱动 1s 速度节拍与超时, 不真实等待 (先例: test_scrcpy_service.js:419)。
// 覆盖: 完成路径 + 进度百分比去重 + 无 eventSender 静默 +
//      取消三窗口 (连接期 / 流中期 / writer error 竞态) + 超时归 cancelled +
//      完整性不符 reject+unlink + streamSource adapter (fetch 直测)。
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { EventEmitter } = require('node:events');

const SESSION_PATH = path.join(
  __dirname,
  '..',
  '..',
  'electron',
  'src',
  'main',
  'services',
  'update',
  'DownloadSession.js'
);
const { DownloadSession, calcProgressPercent } = require(SESSION_PATH);
const STREAM_SOURCE_PATH = path.join(
  __dirname,
  '..',
  '..',
  'electron',
  'src',
  'main',
  'services',
  'update',
  'streamSource.js'
);
const { defaultStreamSourceFactory } = require(STREAM_SOURCE_PATH);
const { IPC_CHANNELS } = require('../../electron/src/shared/constants');

// ── Fakes ──────────────────────────────────────────────

function makeSender() {
  const calls = [];
  return { calls, send: (channel, payload) => calls.push({ channel, payload }) };
}

function makeFakeFileSystem() {
  const calls = { createWriteStream: [], unlink: [] };
  const writers = [];
  return {
    calls,
    writers,
    createWriteStream(filePath) {
      calls.createWriteStream.push(filePath);
      const writer = new EventEmitter();
      writer.chunks = [];
      writer.write = (buf) => {
        writer.chunks.push(buf);
        return true;
      };
      writer.end = () => {
        setImmediate(() => writer.emit('finish'));
      };
      writers.push(writer);
      return writer;
    },
    unlink(filePath) {
      calls.unlink.push(filePath);
    },
  };
}

function abortError() {
  const e = new Error('This operation was aborted');
  e.name = 'AbortError';
  return e;
}

function flush() {
  return new Promise((r) => setImmediate(r));
}

/**
 * 脚本流: chunks 顺序播完即 done; holdAt 下标处挂起读, 由 source.hold.release() 放行。
 * signal abort 时挂起的 read 以 AbortError reject (模拟 fetch 流中断)。
 */
function makeScriptedSource(chunks, opts = {}) {
  const totalLength = opts.totalLength !== undefined ? opts.totalLength : chunks.reduce((n, c) => n + c.length, 0);
  const source = { calls: [], hold: null };
  source.openStream = async (url, signal) => {
    source.calls.push({ url, signal });
    let i = 0;
    const reader = {
      read() {
        if (opts.holdAt === i) {
          return new Promise((resolve, reject) => {
            source.hold = {
              release: () => {
                const v = chunks[i];
                i += 1;
                resolve({ done: false, value: v });
              },
              finish: () => resolve({ done: true }),
            };
            signal.addEventListener('abort', () => reject(abortError()), { once: true });
          });
        }
        if (i < chunks.length) return Promise.resolve({ done: false, value: chunks[i++] });
        return Promise.resolve({ done: true });
      },
    };
    return { totalLength, reader };
  };
  return source;
}

function makeSession(source, fs, timeoutMs) {
  return new DownloadSession({
    openStream: source.openStream,
    fileSystem: fs,
    timeoutMs,
  });
}

// ── 完成路径 / 进度 ─────────────────────────────────────

test('完成路径: 百分比变化逐次上报 + 完整结局 + 无 unlink', async () => {
  const fs = makeFakeFileSystem();
  const sender = makeSender();
  const source = makeScriptedSource([Buffer.alloc(30), Buffer.alloc(30), Buffer.alloc(40)], { totalLength: 100 });
  const session = makeSession(source, fs);

  const result = await session.start('https://host/y.exe', '/tmp/y.exe', sender);

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.filePath, '/tmp/y.exe');
  assert.strictEqual(result.message, 'Download completed');
  assert.deepEqual(
    sender.calls.map((c) => c.payload.percent),
    [30, 60, 100],
    '30/60/100 百分比变化各上报一次'
  );
  assert.ok(
    sender.calls.every((c) => c.channel === IPC_CHANNELS.ON_DOWNLOAD_PROGRESS),
    '通道 = ON_DOWNLOAD_PROGRESS'
  );
  assert.strictEqual(fs.writers[0].chunks.length, 3, '3 块全部写入');
  assert.strictEqual(fs.calls.unlink.length, 0, '成功不 unlink');
});

test('进度去重: 同百分比不重发 (0.1% 精度取整后相同)', async () => {
  const fs = makeFakeFileSystem();
  const sender = makeSender();
  // total 100000: 前两块各 1 字节 → 均取整为 0%; 最后一块 → 100%
  const source = makeScriptedSource([Buffer.alloc(1), Buffer.alloc(1), Buffer.alloc(99998)], { totalLength: 100000 });
  const session = makeSession(source, fs);

  await session.start('u', '/p', sender);

  assert.deepEqual(
    sender.calls.map((c) => c.payload.percent),
    [0, 100],
    '0% 只发一次 (第二块同百分比被去重), 100% 发送'
  );
});

test('1s 速度节拍: interval 计算 speed 并发送 (mock.timers)', async () => {
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const fs = makeFakeFileSystem();
  const sender = makeSender();
  const source = makeScriptedSource([Buffer.alloc(500), Buffer.alloc(500)], { totalLength: 1000, holdAt: 1 });
  const session = makeSession(source, fs);
  try {
    const p = session.start('u', '/p', sender);
    await flush();
    await flush(); // 消费第一块 (percent 50), 第二块挂起

    mock.timers.tick(1000); // 1s 节拍
    const last = sender.calls[sender.calls.length - 1];
    assert.strictEqual(last.payload.speed, 500, '1s 内 500 字节 → speed=500');
    assert.strictEqual(last.payload.downloaded, 500);
    assert.strictEqual(last.payload.percent, 50);

    source.hold.release();
    const result = await p;
    assert.strictEqual(result.success, true);
  } finally {
    mock.timers.reset();
  }
});

test('无 eventSender: 全程静默不抛', async () => {
  const fs = makeFakeFileSystem();
  const source = makeScriptedSource([Buffer.alloc(100)], { totalLength: 100 });
  const session = makeSession(source, fs);

  const result = await session.start('u', '/p', null);

  assert.strictEqual(result.success, true);
});

// ── 取消三窗口 (ADR-0001 唯一航标: abort → 必然 cancelled) ──

test('取消窗口 1 连接期: AbortError → 归 cancelled 不 reject, 无临时文件', async () => {
  const fs = makeFakeFileSystem();
  const openStream = (url, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(abortError()), { once: true });
    });
  const session = new DownloadSession({ openStream, fileSystem: fs });

  const p = session.start('u', '/p', null);
  const r = session.cancel();
  assert.strictEqual(r.success, true);
  assert.strictEqual(r.state, 'cancelled', 'cancel 返回 cancelled (有活跃控制器)');

  const result = await p;
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.state, 'cancelled');
  assert.strictEqual(fs.calls.unlink.length, 0, '连接期取消无临时文件');
});

test('取消窗口 2 流中期: 读流 AbortError → 归 cancelled + unlink 临时文件', async () => {
  const fs = makeFakeFileSystem();
  const sender = makeSender();
  const source = makeScriptedSource([Buffer.alloc(10), Buffer.alloc(90)], { totalLength: 100, holdAt: 1 });
  const session = makeSession(source, fs);

  const p = session.start('u', '/p', sender);
  await flush();
  await flush();

  session.cancel();
  const result = await p;

  assert.strictEqual(result.state, 'cancelled');
  assert.ok(fs.calls.unlink.length >= 1, '临时文件已清理');
});

test('取消窗口 3 writer error 竞态: 取消后 writer error 静默, 不二次 reject (防双 toast)', async () => {
  const fs = makeFakeFileSystem();
  const source = makeScriptedSource([Buffer.alloc(10), Buffer.alloc(90)], { totalLength: 100, holdAt: 1 });
  const session = makeSession(source, fs);

  const p = session.start('u', '/p', null);
  await flush();
  await flush();

  session.cancel();
  fs.writers[0].emit('error', Object.assign(new Error('ERR_STREAM_DESTROYED'), { code: 'ERR_STREAM_DESTROYED' }));

  const result = await p;
  assert.strictEqual(result.state, 'cancelled', 'writer error 后仍归 cancelled, 不 reject');
});

test('writer error 未取消 → reject (真实失败可透出)', async () => {
  const fs = makeFakeFileSystem();
  const source = makeScriptedSource([Buffer.alloc(10), Buffer.alloc(90)], { totalLength: 100, holdAt: 1 });
  const session = makeSession(source, fs);

  const p = session.start('u', '/p', null);
  await flush();
  await flush();

  fs.writers[0].emit('error', new Error('disk full'));
  await assert.rejects(p, /disk full/);
});

test('cancel 无活跃控制器 → 幂等 no_active', async () => {
  const fs = makeFakeFileSystem();
  const session = new DownloadSession({
    openStream: async () => ({ totalLength: 0, reader: { read: async () => ({ done: true }) } }),
    fileSystem: fs,
  });

  const r = session.cancel();

  assert.strictEqual(r.success, true);
  assert.strictEqual(r.state, 'no_active');
});

// ── 超时 ───────────────────────────────────────────────

test('超时: timeoutMs 到点 abort → 归 cancelled 不 reject (mock.timers)', async () => {
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  const fs = makeFakeFileSystem();
  const openStream = (url, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(abortError()), { once: true });
    });
  const session = new DownloadSession({ openStream, fileSystem: fs, timeoutMs: 50 });
  try {
    const p = session.start('u', '/p', null);
    mock.timers.tick(50);
    const result = await p;
    assert.strictEqual(result.state, 'cancelled', '超时 abort 归 cancelled (ADR-0001)');
  } finally {
    mock.timers.reset();
  }
});

// ── 完整性校验 ─────────────────────────────────────────

test('完整性不符: 字节数不匹配 → reject + unlink 残缺文件', async () => {
  const fs = makeFakeFileSystem();
  const source = makeScriptedSource([Buffer.alloc(30), Buffer.alloc(30)], { totalLength: 100 });
  const session = makeSession(source, fs);

  await assert.rejects(session.start('u', '/p', null), /下载不完整/);
  assert.strictEqual(fs.calls.unlink.length, 1, '残缺文件被删除');
});

// ── calcProgressPercent (re-export 面) ──────────────────

test('calcProgressPercent 保留 1 位小数 (模块导出面)', () => {
  assert.strictEqual(calcProgressPercent(1, 1000), 0.1);
  assert.strictEqual(calcProgressPercent(1500, 1000), 100);
  assert.strictEqual(calcProgressPercent(100, 0), 0);
});

// ── streamSource adapter 直测 (fetch 面) ────────────────

test('streamSource adapter: HTTP 非 2xx → 抛下载请求失败', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, body: null, headers: { get: () => null } });
  try {
    const openStream = defaultStreamSourceFactory(undefined);
    await assert.rejects(
      openStream('https://github.com/x/y.exe', new AbortController().signal),
      /下载请求失败: HTTP 500/
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('streamSource adapter: ok → { totalLength, reader } + signal/headers 透传', async () => {
  const originalFetch = global.fetch;
  const captured = [];
  const fakeReader = { read: async () => ({ done: true }) };
  global.fetch = async (url, opts) => {
    captured.push({ url, opts });
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k === 'content-length' ? '1234' : null) },
      body: { getReader: () => fakeReader },
    };
  };
  try {
    const controller = new AbortController();
    const openStream = defaultStreamSourceFactory(undefined);
    const stream = await openStream('https://github.com/x/y.exe', controller.signal);

    assert.strictEqual(stream.totalLength, 1234);
    assert.strictEqual(stream.reader, fakeReader);
    assert.strictEqual(captured[0].url, 'https://github.com/x/y.exe');
    assert.strictEqual(captured[0].opts.signal, controller.signal, 'signal 透传给 fetch (取消可 abort)');
    assert.strictEqual(captured[0].opts.headers.Accept, 'application/octet-stream');
    assert.strictEqual(captured[0].opts.headers['User-Agent'], 'XKAutoTester-Update-Checker');
  } finally {
    global.fetch = originalFetch;
  }
});
