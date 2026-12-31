// TestExecutionController 单元测试 (R29 C2 — BaseController 接入 + IPC 接缝 + 子域访问)
// 需用 --require tests/electron/_setup.js 预加载 electron mock
// jsdom 提供 DOM (绑定真实 addEventListener, 供 unbinds 断言), view 用记录型 fake, model 用 EventEmitter fake。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { JSDOM } = require(path.join(__dirname, '..', '..', 'electron', 'node_modules', 'jsdom'));

// 覆盖 bindDomEvents 的全部 addAction 选择器 (元素存在 → 绑定真实生效, 可断言解绑)
const CONTROLLER_HTML = `<!DOCTYPE html><html><body>
  <button id="select-directory-btn"></button>
  <button id="run-tests-btn"></button>
  <button id="stop-tests-btn"></button>
  <button id="view-report-btn"></button>
  <button id="clear-output-btn"></button>
  <button id="open-xkat-folder-btn"></button>
  <button id="new-plan-btn"></button>
  <button id="edit-plan-btn"></button>
  <button id="delete-plan-btn"></button>
  <button id="modal-close-btn"></button>
  <button id="modal-cancel-btn"></button>
  <button id="update-plan-btn"></button>
  <button id="new-scheduled-plan-btn"></button>
  <button id="edit-scheduled-plan-btn"></button>
  <button id="delete-scheduled-plan-btn"></button>
  <button id="scheduled-plan-modal-close-btn"></button>
  <button id="scheduled-plan-cancel-btn"></button>
  <button id="update-scheduled-plan-btn"></button>
  <button id="report-modal-close-btn"></button>
  <button id="report-modal-cancel-btn"></button>
  <button id="report-modal-open-btn"></button>
</body></html>`;

let dom;
let savedGlobals = {};
let ControllerClass;
let BaseControllerClass;

function setupJsdom() {
  dom = new JSDOM(CONTROLLER_HTML, { pretendToBeVisual: true });
  const { window } = dom;
  savedGlobals.document = global.document;
  savedGlobals.window = global.window;

  global.document = window.document;
  global.window = window;
  global.window.i18n = { t: (k) => k };
  global.window.__XKAT_MODALS__ = {
    port: { open: () => {}, close: () => {} },
  };
}

function teardownJsdom() {
  Object.keys(savedGlobals).forEach((k) => {
    if (savedGlobals[k] === undefined) delete global[k];
    else global[k] = savedGlobals[k];
  });
  savedGlobals = {};
  dom = null;
}

// ── Fakes ──────────────────────────────────────────────

/** 记录型 fake view: 任意 a.b.c(...) 调用被记录; 返回值被消费的方法用 overrides 提供安全默认 */
function makeFakeView() {
  const calls = [];
  const overrides = {
    showDeviceSelection: async () => 'device-1',
    'planEditor.getModalSelectedTestFiles': () => [],
    'planEditor.getModalSelectedTestTypes': () => [],
    'planEditor.getEditDeviceIdFormData': () => ({ deviceName: '', platformVersion: '', blePort: '' }),
    'planEditor.isBleMockPortGroupVisible': () => false,
    'planEditor.collectPlanFormData': () => ({ name: '', testFiles: [], testTypes: [] }),
    'scheduledPlans.collectScheduledPlanFormData': () => ({ name: '', scheduledTime: '', testPlans: [] }),
    'scheduledPlans.getSelectedTestPlansFromModal': () => [],
    'portModal.getSelectedPortId': () => null,
  };
  function node(pathParts) {
    return new Proxy(function () {}, {
      get(t, prop) {
        if (typeof prop !== 'string') return undefined;
        if (prop === 'then') return undefined; // 防 await 将 proxy 视为 thenable
        return node([...pathParts, prop]);
      },
      apply(t, thisArg, args) {
        const key = pathParts.join('.');
        calls.push({ key, args });
        const impl = overrides[key];
        if (impl) return impl(...args);
        return () => {}; // 默认返回 noop (供 bindElement 登记解绑)
      },
    });
  }
  return { view: node([]), calls };
}

function makeFakeModel() {
  // 对齐 renderer/core/EventEmitter 语义: on() 返回解绑函数 (Node EventEmitter 返回 this, 不符)
  const inner = new EventEmitter();
  const model = {
    on(event, handler) {
      inner.on(event, handler);
      return () => inner.removeListener(event, handler);
    },
    emit(event, ...args) {
      return inner.emit(event, ...args);
    },
    listenerCount(event) {
      return inner.listenerCount(event);
    },
  };
  model.loadCalls = 0;
  model.destroyCalls = 0;
  model.loadTestPlansCalls = 0;
  model.loadScheduledPlansCalls = 0;
  model.appended = [];
  model.appendedErrors = [];
  model.scheduledStarts = [];
  model.expired = [];
  model.currentTestPlan = null;
  model.currentScheduledPlan = null;
  model.isRunning = false;
  model.runningTestPlanName = null;
  model.runningScheduledPlanId = null;
  model.testPlans = [];
  model.selectedTestFiles = [];
  model.load = async () => {
    model.loadCalls++;
  };
  model.destroy = () => {
    model.destroyCalls++;
  };
  model.loadTestPlans = () => {
    model.loadTestPlansCalls++;
  };
  model.loadScheduledPlans = () => {
    model.loadScheduledPlansCalls++;
  };
  model.appendOutput = (t) => model.appended.push(t);
  model.appendError = (t) => model.appendedErrors.push(t);
  model.handleScheduledTestStart = (d) => model.scheduledStarts.push(d);
  model.handleScheduledPlanExpired = (d) => model.expired.push(d);
  return model;
}

function makeFakeIpc() {
  const listeners = {};
  let unsubCount = 0;
  const api = {};
  for (const name of ['onTestOutput', 'onTestError', 'onScheduledTestStart', 'onScheduledPlanExpired']) {
    api[name] = (handler) => {
      listeners[name] = handler;
      return () => {
        unsubCount++;
        delete listeners[name];
      };
    };
  }
  return {
    api,
    listeners,
    get unsubCount() {
      return unsubCount;
    },
  };
}

function makeController() {
  const model = makeFakeModel();
  const { view, calls } = makeFakeView();
  const ipc = makeFakeIpc();
  const controller = new ControllerClass(model, view, ipc.api);
  return { controller, model, view, calls, ipc };
}

const keysOf = (calls) => calls.map((c) => c.key);
const callsFor = (calls, key) => calls.filter((c) => c.key === key);

before(async () => {
  setupJsdom();
  const mod = await import('../../electron/renderer/tabs/test-execution/controller.js');
  ControllerClass = mod.TestExecutionController;
  const base = await import('../../electron/renderer/core/BaseController.js');
  BaseControllerClass = base.BaseController;
});
after(teardownJsdom);

// ── 生命周期 ───────────────────────────────────────────

describe('TestExecutionController 生命周期与基类接入', () => {
  test('接 BaseController: init 走钩子 + onReady 拉数据并初始化视图', async () => {
    const { controller, model, calls } = makeController();
    assert.ok(controller instanceof BaseControllerClass, '应继承 BaseController');

    await controller.init();

    assert.strictEqual(model.loadCalls, 1, 'onReady 触发 model.load');
    const keys = keysOf(calls);
    assert.ok(keys.includes('testPlans.showSection'), '显示测试计划区域');
    assert.ok(keys.includes('scheduledPlans.showSection'), '显示定时计划区域');
    assert.ok(keys.includes('output.updateRunButtonState'), '初始运行按钮态');
    assert.ok(keys.includes('scheduledPlans.updateScheduledPlanButtons'), '初始定时计划按钮态');

    assert.ok(controller.unbindModel.size >= 30, `model 订阅登记进基类容器 (${controller.unbindModel.size})`);
    assert.ok(controller.unbinds.size >= 20, `DOM 绑定登记进基类容器 (${controller.unbinds.size})`);
  });

  test('destroy 收口: 解绑订阅 + model.destroy; 之后事件不再触达 view', async () => {
    const { controller, model, calls } = makeController();
    await controller.init();

    model.emit('output-cleared');
    const before = callsFor(calls, 'output.clearOutputDisplay').length;
    assert.strictEqual(before, 1, '销毁前事件触达 view');

    controller.destroy();

    assert.strictEqual(model.destroyCalls, 1, 'model.destroy 被调用');
    assert.strictEqual(controller.unbindModel.size, 0, 'model 订阅全解绑');
    assert.strictEqual(controller.unbinds.size, 0, 'DOM 绑定全解绑');

    model.emit('output-cleared');
    assert.strictEqual(callsFor(calls, 'output.clearOutputDisplay').length, before, '销毁后事件不再触达');
  });

  test('onTabActivated 刷新两类计划', async () => {
    const { controller, model } = makeController();
    await controller.init();
    controller.onTabActivated();
    assert.strictEqual(model.loadTestPlansCalls, 1);
    assert.strictEqual(model.loadScheduledPlansCalls, 1);
  });
});

// ── IPC 接缝 ───────────────────────────────────────────

describe('TestExecutionController IPC 接缝 (#ipc 注入)', () => {
  test('启动经接缝订阅 4 通道, 输出事件清洗后转发 model', async () => {
    const { controller, model, ipc } = makeController();
    await controller.init();

    for (const name of ['onTestOutput', 'onTestError', 'onScheduledTestStart', 'onScheduledPlanExpired']) {
      assert.strictEqual(typeof ipc.listeners[name], 'function', `${name} 已经接缝订阅`);
    }

    ipc.listeners.onTestOutput('hello\x1b[31m\rworld');
    assert.deepStrictEqual(model.appended, ['helloworld'], 'ANSI 与 \\r 被清洗');

    ipc.listeners.onTestError('err \x1b[0mline');
    assert.deepStrictEqual(model.appendedErrors, ['err line']);

    ipc.listeners.onScheduledTestStart({ planId: 's1' });
    assert.strictEqual(model.scheduledStarts.length, 1);

    ipc.listeners.onScheduledPlanExpired({ planId: 's2' });
    assert.strictEqual(model.expired.length, 1);
  });

  test('destroy 后 4 个 IPC 订阅全部解绑', async () => {
    const { controller, ipc } = makeController();
    await controller.init();
    controller.destroy();
    assert.strictEqual(ipc.unsubCount, 4, 'IPC 订阅解绑计数 = 4');
    assert.strictEqual(Object.keys(ipc.listeners).length, 0);
  });
});

// ── Model 事件 → 子域渲染 ──────────────────────────────

describe('TestExecutionController Model 事件 → 子域渲染', () => {
  test("'testPlans-changed' → view.testPlans.renderTestPlans", async () => {
    const { controller, model, calls } = makeController();
    await controller.init();
    model.currentTestPlan = { id: 'p1' };
    model.emit('testPlans-changed', [{ id: 'p1' }]);
    const hit = callsFor(calls, 'testPlans.renderTestPlans');
    assert.strictEqual(hit.length, 1);
    assert.deepStrictEqual(hit[0].args[1], 'p1', '传入当前计划 id');
  });

  test("'output-flushed' → 逐条 appendOutputToDOM", async () => {
    const { controller, model, calls } = makeController();
    await controller.init();
    model.emit('output-flushed', [
      { text: 'a', isError: false },
      { text: 'b', isError: true },
    ]);
    const hit = callsFor(calls, 'output.appendOutputToDOM');
    assert.strictEqual(hit.length, 2);
    assert.deepStrictEqual(hit[0].args, ['a', false]);
    assert.deepStrictEqual(hit[1].args, ['b', true]);
  });

  test("'run-complete' → 按钮复位 (词汇对齐回归)", async () => {
    const { controller, model, calls } = await (async () => {
      const c = makeController();
      await c.controller.init();
      return c;
    })();
    model.currentTestPlan = { id: 'p1' };
    model.emit('run-complete');
    const keys = keysOf(calls);
    assert.ok(keys.includes('output.updateRunButtonState'), 'run-complete 恢复运行按钮');
    assert.ok(keys.includes('testPlans.updatePlanButtons'), 'run-complete 恢复计划按钮');
    assert.ok(keys.includes('output.updateViewReportButton'), 'run-complete 开启报告按钮');
  });

  test("'isRunning-changed' → updateUIForRunning 跨域编排", async () => {
    const { controller, model, calls } = makeController();
    await controller.init();
    model.emit('isRunning-changed', true);
    assert.strictEqual(callsFor(calls, 'updateUIForRunning').length, 1);
  });
});
