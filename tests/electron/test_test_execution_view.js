// TestExecutionView 关键路径单元测试 (R29 C2 — 7 子域拆分后的首个 view 测试面)
// 需用 --require tests/electron/_setup.js 预加载 electron mock
// 使用 jsdom 模拟 DOM, 动态 import 加载 ESM view 模块 (Node 22 语法探测自动按 ESM 解析)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// jsdom 安装在 electron/node_modules 下，tests/ 目录无法直接 require，用绝对路径
const { JSDOM } = require(path.join(__dirname, '..', '..', 'electron', 'node_modules', 'jsdom'));

// ── 最小 test-execution tab DOM 结构 (覆盖 7 个子 view 的元素缓存) ──
const TEST_EXECUTION_HTML = `<!DOCTYPE html><html><body>
  <!-- DirectoryView -->
  <div id="selected-directory"></div>
  <button id="select-directory-btn"></button>
  <div id="test-file-list"></div>

  <!-- TestPlansView -->
  <div id="test-plan-section" class="hidden"></div>
  <div id="test-plans-list"></div>
  <button id="new-plan-btn"></button>
  <button id="edit-plan-btn"></button>
  <button id="delete-plan-btn"></button>
  <div id="test-type-selector"></div>

  <!-- RunOutputView -->
  <div id="test-output"><div class="welcome-message">welcome</div></div>
  <div id="progress-status"></div>
  <button id="run-tests-btn"></button>
  <button id="stop-tests-btn"></button>
  <button id="view-report-btn"></button>

  <!-- PlanEditorView -->
  <h3 id="modal-title"></h3>
  <button id="save-plan-btn"></button>
  <form id="test-plan-form"></form>
  <input id="plan-name" type="text">
  <textarea id="plan-description"></textarea>
  <input id="loop-count" type="text">
  <input id="continue-on-failure" type="checkbox">
  <div id="modal-test-files"></div>
  <div id="modal-test-types"></div>
  <div id="test-type-warning"></div>
  <button id="update-plan-btn"></button>
  <div id="plan-name-error" class="error-hidden"></div>
  <button id="edit-device-id-modal-close-btn"></button>
  <button id="edit-device-id-cancel-btn"></button>
  <button id="edit-device-id-confirm-btn"></button>
  <button id="edit-device-id-manage-btn"></button>
  <input id="edit-device-id-input" type="text">
  <input id="edit-android-version-input" type="text">
  <input id="edit-ble-port-input" type="text">
  <div id="ble-mock-port-group"></div>
  <button id="edit-port-manage-btn"></button>

  <!-- ScheduledPlansView -->
  <div id="scheduled-plan-section" class="hidden"></div>
  <div id="scheduled-plans-list"></div>
  <div id="scheduled-plan-modal-overlay"></div>
  <form id="scheduled-plan-form"></form>
  <h3 id="scheduled-plan-modal-title"></h3>
  <input id="scheduled-plan-name" type="text">
  <input id="scheduled-plan-time" type="text">
  <div id="scheduled-test-plans-list"></div>
  <button id="save-scheduled-plan-btn"></button>
  <button id="update-scheduled-plan-btn"></button>
  <button id="edit-scheduled-plan-btn"></button>
  <button id="delete-scheduled-plan-btn"></button>

  <!-- ReportView -->
  <div id="report-runs-list"></div>
  <div id="report-no-runs"></div>
  <div id="report-plan-name"></div>
  <button id="report-modal-open-btn"></button>

  <!-- PortModalView -->
  <div id="port-scanning"></div>
  <div id="port-list"></div>
  <button id="port-modal-close-btn"></button>
  <button id="port-modal-cancel-btn"></button>
  <button id="port-modal-confirm-btn"></button>
</body></html>`;

let dom;
let savedGlobals = {};
let ViewClass;

function setupJsdom() {
  dom = new JSDOM(TEST_EXECUTION_HTML, { pretendToBeVisual: true });
  const { window } = dom;
  savedGlobals.document = global.document;
  savedGlobals.window = global.window;
  savedGlobals.Node = global.Node;
  savedGlobals.Event = global.Event;
  savedGlobals.CSS = global.CSS;

  global.document = window.document;
  global.window = window;
  global.Node = window.Node;
  global.Event = window.Event;
  global.window.i18n = { t: (k) => k };
  global.window.__XKAT_APP__ = { getIconHtml: () => '' };
  global.window.__XKAT_MODALS__ = {
    plan: { open: () => {}, close: () => {} },
    scheduledPlan: { open: () => {}, close: () => {} },
    report: { open: () => {}, close: () => {} },
    editDeviceId: { open: () => {}, close: () => {} },
  };
  // icons.js 依赖全局 lucide（生产环境由 UMD bundle 注入），测试环境用空 stub
  global.window.lucide = { icons: {} };
  global.lucide = global.window.lucide;
  // jsdom 无 CSS.escape (真实 Chromium 有), 测试用等价 polyfill
  global.CSS = {
    escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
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

async function loadView() {
  if (!ViewClass) {
    const mod = await import('../../electron/renderer/tabs/test-execution/view.js');
    ViewClass = mod.TestExecutionView;
  }
  return ViewClass;
}

function el(id) {
  return global.document.getElementById(id);
}

before(async () => {
  setupJsdom();
  await loadView();
});
after(teardownJsdom);

// ── 组合根 ─────────────────────────────────────────────

describe('TestExecutionView 组合根', () => {
  test('7 个子域齐全', () => {
    const v = new ViewClass();
    for (const key of ['directory', 'testPlans', 'output', 'planEditor', 'scheduledPlans', 'report', 'portModal']) {
      assert.ok(v[key], `子域 ${key} 应存在`);
    }
  });

  test('updateUIForRunning 跨域编排: 运行/停止/目录/计划按钮', () => {
    const v = new ViewClass();
    v.updateUIForRunning(true);
    assert.strictEqual(el('run-tests-btn').disabled, true, '运行中禁用开始');
    assert.strictEqual(el('stop-tests-btn').disabled, false, '运行中启用停止');
    assert.strictEqual(el('select-directory-btn').disabled, true, '运行中禁用选目录');
    assert.strictEqual(el('new-plan-btn').disabled, true);
    assert.strictEqual(el('edit-plan-btn').disabled, true);
    assert.strictEqual(el('delete-plan-btn').disabled, true);

    v.updateUIForRunning(false);
    assert.strictEqual(el('run-tests-btn').disabled, false);
    assert.strictEqual(el('stop-tests-btn').disabled, true);
    assert.strictEqual(el('select-directory-btn').disabled, false);
    assert.strictEqual(el('new-plan-btn').disabled, false);
  });
});

// ── DirectoryView ──────────────────────────────────────

describe('DirectoryView', () => {
  test('renderTestFiles 空列表 → 占位消息', () => {
    const v = new ViewClass();
    v.directory.renderTestFiles([], []);
    assert.match(el('test-file-list').innerHTML, /placeholder-message/);
  });

  test('renderTestFiles 勾选态与转义', () => {
    const v = new ViewClass();
    v.directory.renderTestFiles(['a.py', 'b.py'], ['b.py']);
    const boxes = [...el('test-file-list').querySelectorAll('input[type="checkbox"]')];
    assert.deepStrictEqual(
      boxes.map((b) => b.value),
      ['a.py', 'b.py']
    );
    assert.strictEqual(boxes[0].checked, false);
    assert.strictEqual(boxes[1].checked, true);
  });

  test('updateSelectedDirectory 有/无路径两态', () => {
    const v = new ViewClass();
    v.directory.updateSelectedDirectory('/data/cases', 'cases');
    assert.strictEqual(el('selected-directory').textContent, 'cases');
    assert.strictEqual(el('selected-directory').title, '/data/cases');

    v.directory.updateSelectedDirectory(null, null);
    assert.strictEqual(el('selected-directory').textContent, 'testExecution.noDirectorySelected');
  });
});

// ── TestPlansView ──────────────────────────────────────

describe('TestPlansView', () => {
  test('renderTestPlans 渲染/选中类/点击回调', () => {
    const v = new ViewClass();
    const clicked = [];
    const plan = { id: 'p1', name: '计划A', testFiles: ['a.py'], testTypes: ['smoke'], loopCount: 2 };
    v.testPlans.renderTestPlans([plan], 'p1', (p) => clicked.push(p), null);

    const item = el('test-plans-list').querySelector('.test-plan-item');
    assert.ok(item, '计划项已渲染');
    assert.strictEqual(item.getAttribute('data-plan-id'), 'p1');
    assert.ok(item.classList.contains('selected'), '当前计划带 selected');

    item.dispatchEvent(new global.Event('click'));
    assert.strictEqual(clicked.length, 1);
    assert.strictEqual(clicked[0].id, 'p1');
  });

  test('setTestPlanRunning 切换运行类', () => {
    const v = new ViewClass();
    const plan = { id: 'p1', name: '计划A', testFiles: [], testTypes: [] };
    v.testPlans.renderTestPlans([plan], null, () => {}, null);
    v.testPlans.setTestPlanRunning('计划A', true);
    assert.ok(el('test-plans-list').querySelector('.test-plan-item').classList.contains('running'));
    v.testPlans.setTestPlanRunning(null, false);
    assert.ok(!el('test-plans-list').querySelector('.test-plan-item').classList.contains('running'));
  });

  test('displayTestTypes 禁用+预选 / 未禁用时 change 回调', () => {
    const v = new ViewClass();
    v.testPlans.displayTestTypes([{ name: 'smoke', description: '冒烟' }], null, false, () => {}, true, ['smoke']);
    let cb = el('test-type-selector').querySelector('input[type="checkbox"]');
    assert.strictEqual(cb.value, 'smoke');
    assert.strictEqual(cb.disabled, true);
    assert.strictEqual(cb.checked, true);

    let changes = 0;
    v.testPlans.displayTestTypes(['smoke', 'regress'], null, false, () => changes++, false);
    const boxes = [...el('test-type-selector').querySelectorAll('input[type="checkbox"]')];
    assert.strictEqual(boxes.length, 2);
    boxes[0].checked = false;
    boxes[0].dispatchEvent(new global.Event('change'));
    assert.strictEqual(changes, 1);
  });
});

// ── RunOutputView ──────────────────────────────────────

describe('RunOutputView', () => {
  test('appendOutputToDOM 移除欢迎消息 + 按行渲染 + 错误行类', () => {
    const v = new ViewClass();
    v.output.appendOutputToDOM('line1\nline2');
    assert.strictEqual(el('test-output').querySelector('.welcome-message'), null, '欢迎消息被移除');
    let lines = [...el('test-output').querySelectorAll('.output-line')];
    assert.strictEqual(lines.length, 2, '两行输出');
    assert.ok(el('test-output').classList.contains('has-content'));

    v.output.appendOutputToDOM('boom', true);
    lines = [...el('test-output').querySelectorAll('.output-line')];
    assert.strictEqual(lines.length, 3);
    assert.ok(lines[2].classList.contains('error'), '错误行带 error 类');
  });

  test('clearOutputDisplay 恢复欢迎消息', () => {
    const v = new ViewClass();
    v.output.appendOutputToDOM('x');
    v.output.clearOutputDisplay();
    assert.ok(el('test-output').querySelector('.welcome-message'), '欢迎消息恢复');
    assert.ok(!el('test-output').classList.contains('has-content'));
  });

  test('showError / showSuccess 行样式', () => {
    const v = new ViewClass();
    v.output.showError('出错了');
    assert.ok(el('test-output').querySelector('.output-line.error'));
    v.output.showSuccess('成功了');
    assert.ok(el('test-output').querySelector('.output-line.success'));
  });
});

// ── PlanEditorView ─────────────────────────────────────

describe('PlanEditorView', () => {
  test('collectPlanFormData 汇总表单与勾选', () => {
    const v = new ViewClass();
    el('plan-name').value = '新计划';
    el('plan-description').value = '描述';
    el('loop-count').value = '3';
    el('continue-on-failure').checked = false;
    el('modal-test-files').innerHTML =
      '<label class="selected"><input type="checkbox" value="/dir/test_appium_login.py" checked></label>';
    el('modal-test-types').innerHTML = '<label><input type="checkbox" value="smoke" checked></label>';

    const data = v.planEditor.collectPlanFormData();
    assert.strictEqual(data.name, '新计划');
    assert.strictEqual(data.description, '描述');
    assert.strictEqual(data.loopCount, 3);
    assert.strictEqual(data.continueOnFailure, false);
    assert.deepStrictEqual(data.testFiles, [
      { name: 'test_appium_login.py', path: '/dir/test_appium_login.py', type: 'appium' },
    ]);
    assert.deepStrictEqual(data.testTypes, ['smoke']);
  });

  test('resetPlanModalForNew 清空 + 按钮态 + 隐藏错误', () => {
    const v = new ViewClass();
    el('plan-name').value = '旧';
    el('update-plan-btn').classList.remove('hidden');
    el('plan-name-error').classList.remove('error-hidden');
    v.planEditor.resetPlanModalForNew();
    assert.strictEqual(el('plan-name').value, '');
    assert.ok(el('update-plan-btn').classList.contains('hidden'));
    assert.ok(el('plan-name-error').classList.contains('error-hidden'));
  });

  test('编辑设备表单读写 + 蓝牙组显隐', () => {
    const v = new ViewClass();
    v.planEditor.openEditDeviceIdModal({
      deviceName: 'Pixel',
      platformVersion: '14',
      blePort: 'COM3',
      hasBleSteps: true,
    });
    assert.strictEqual(el('edit-device-id-input').value, 'Pixel');
    assert.strictEqual(el('edit-android-version-input').value, '14');
    assert.strictEqual(el('ble-mock-port-group').style.display, 'block');
    assert.strictEqual(v.planEditor.isBleMockPortGroupVisible(), true);

    const form = v.planEditor.getEditDeviceIdFormData();
    assert.deepStrictEqual(form, { deviceName: 'Pixel', platformVersion: '14', blePort: 'COM3' });
  });
});

// ── ScheduledPlansView ─────────────────────────────────

describe('ScheduledPlansView', () => {
  test('renderScheduledPlansList 时间格式 (YYYY-MM-DD HH:mm) + 选中类', () => {
    const v = new ViewClass();
    const plan = {
      id: 's1',
      name: '每日回归',
      scheduledTime: new Date(2026, 0, 2, 9, 5).toISOString(),
      testPlanNames: ['A', 'B'],
      status: 'pending',
    };
    v.scheduledPlans.renderScheduledPlansList([plan], 's1', () => {}, null);
    const item = el('scheduled-plans-list').querySelector('.scheduled-plan-item');
    assert.ok(item, '定时计划项已渲染');
    assert.ok(item.classList.contains('selected'));
    assert.match(item.textContent, /2026-01-02 09:05/, '时间格式 YYYY-MM-DD HH:mm');
    assert.match(item.textContent, /A, B/);
  });

  test('updateScheduledPlanButtons 有/无计划', () => {
    const v = new ViewClass();
    v.scheduledPlans.updateScheduledPlanButtons(false);
    assert.strictEqual(el('edit-scheduled-plan-btn').disabled, true);
    v.scheduledPlans.updateScheduledPlanButtons(true);
    assert.strictEqual(el('edit-scheduled-plan-btn').disabled, false);
    assert.strictEqual(el('delete-scheduled-plan-btn').disabled, false);
  });
});

// ── ReportView ─────────────────────────────────────────

describe('ReportView', () => {
  test('renderReportRuns 空态: no-runs 显示 + 列表隐藏', () => {
    const v = new ViewClass();
    v.report.renderReportRuns(
      [],
      null,
      () => {},
      () => {}
    );
    assert.ok(!el('report-no-runs').classList.contains('hidden'));
    assert.ok(el('report-runs-list').classList.contains('hidden'));
  });

  test('renderReportRuns 非空: 渲染项 + 点击选中回调', () => {
    const v = new ViewClass();
    const selected = [];
    const run = { index: 1, available: true, timestamp: '2026-01-01 10:00', reportPath: '/r/1', isLatest: true };
    v.report.renderReportRuns(
      [run],
      null,
      (r) => selected.push(r),
      () => {}
    );
    const item = el('report-runs-list').querySelector('.report-run-item');
    assert.ok(item);
    assert.strictEqual(item.getAttribute('data-index'), '1');
    item.dispatchEvent(new global.Event('click'));
    assert.strictEqual(selected.length, 1);
    assert.ok(item.classList.contains('selected'));
  });

  test('enableViewReportButton / showReportError', () => {
    const v = new ViewClass();
    v.report.enableViewReportButton(false);
    assert.strictEqual(el('report-modal-open-btn').disabled, true);
    v.report.enableViewReportButton(true);
    assert.strictEqual(el('report-modal-open-btn').disabled, false);
    v.report.showReportError('加载失败');
    assert.match(el('report-runs-list').innerHTML, /加载失败/);
  });
});

// ── PortModalView ──────────────────────────────────────

describe('PortModalView', () => {
  test('扫描态 → 列表渲染 → 选中回读 → 确认启用', () => {
    const v = new ViewClass();
    v.portModal.showPortScanningState();
    assert.strictEqual(el('port-scanning').style.display, 'flex');
    assert.strictEqual(el('port-modal-confirm-btn').disabled, true);

    v.portModal.renderPortList([{ deviceId: 'COM3', name: 'USB Serial' }], () => {});
    assert.strictEqual(el('port-scanning').style.display, 'none');
    const item = el('port-list').querySelector('.device-item');
    assert.strictEqual(item.getAttribute('data-port-id'), 'COM3');

    item.dispatchEvent(new global.Event('click'));
    assert.ok(item.classList.contains('selected'));
    assert.strictEqual(el('port-modal-confirm-btn').disabled, false);
    assert.strictEqual(v.portModal.getSelectedPortId(), 'COM3');
  });

  test('renderPortListEmpty 空态消息', () => {
    const v = new ViewClass();
    v.portModal.renderPortListEmpty();
    assert.match(el('port-list').innerHTML, /testExecution\.deviceSelection\.noPortsFound/);
  });

  test('setBlePortInput 回填 (PlanEditorView 持有蓝牙端口输入框)', () => {
    const v = new ViewClass();
    v.planEditor.setBlePortInput('COM7');
    assert.strictEqual(el('edit-ble-port-input').value, 'COM7');
  });
});
