// positionDropdown 共享定位实现单元测试 (R29 C3 — 原 3 份并行实现的收敛面)
// jsdom + getBoundingClientRect/offsetHeight 桩; 覆盖四分支决策 + 两种测量/不可见策略。
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { JSDOM } = require(path.join(__dirname, '..', '..', 'electron', 'node_modules', 'jsdom'));

let dom;
let positionDropdown;

const HTML = '<div id="sel"></div><div id="opt"></div>';

before(async () => {
  dom = new JSDOM(HTML, { pretendToBeVisual: true });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(dom.window, 'innerHeight', { value: 600, configurable: true });
  const mod = await import('../../electron/renderer/core/utils/dropdownPosition.js');
  positionDropdown = mod.positionDropdown;
});

after(() => {
  delete global.window;
  delete global.document;
  dom = null;
});

beforeEach(() => {
  const opt = global.document.getElementById('opt');
  opt.className = '';
  opt.style.cssText = '';
});

const sel = () => global.document.getElementById('sel');
const opt = () => global.document.getElementById('opt');

function stubRect(rect) {
  sel().getBoundingClientRect = () => ({ width: 180, height: 50, left: 20, top: 0, bottom: 0, ...rect });
}

function stubHeight(h) {
  Object.defineProperty(opt(), 'offsetHeight', { value: h, configurable: true });
}

test('下方充足 → 向下展开 + show 类 + 宽度对齐', () => {
  stubRect({ top: 100, bottom: 150 });
  stubHeight(100);
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '154px', 'bottom(150) + gap(4)');
  assert.strictEqual(opt().style.left, '20px');
  assert.strictEqual(opt().style.width, '180px');
  assert.strictEqual(opt().style.transform, 'none');
  assert.ok(opt().classList.contains('show'), '测量时加 show 类');
});

test('上方充足且下方低于阈值 → 向上展开', () => {
  stubRect({ top: 400, bottom: 450 }); // spaceAbove 396 >= 100; spaceBelow 146 < 200
  stubHeight(100);
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '296px', 'top(400) - h(100) - gap(4)');
});

test('上方不足但下方充足 → 向下展开', () => {
  stubRect({ top: 10, bottom: 60 }); // spaceAbove 6 < 100
  stubHeight(100);
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '64px');
});

test('两侧都不足且下方更多 → 向下展开', () => {
  stubRect({ top: 200, bottom: 300 }); // above 196 / below 296, h=250 都放不下
  stubHeight(250);
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '304px');
});

test('两侧都不足且上方更多 → 向上展开 (含顶部最小偏移兜底)', () => {
  stubRect({ top: 530, bottom: 580 }); // above 526 > below 16, h=600
  stubHeight(600);
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '10px', 'Math.max(minTopOffset=10, 负值)');
});

test('不可见 (rect 0) 默认居中回退', () => {
  stubRect({ width: 0, height: 0, top: 0, bottom: 0, left: 0 });
  positionDropdown(sel(), opt());

  assert.strictEqual(opt().style.top, '50%');
  assert.strictEqual(opt().style.left, '50%');
  assert.strictEqual(opt().style.width, '200px');
  assert.strictEqual(opt().style.transform, 'translate(-50%, -50%)');
});

test("不可见 + invisible:'skip' → 不定位 (settings tab 未激活守卫)", () => {
  stubRect({ width: 0, height: 0, top: 0, bottom: 0, left: 0 });
  positionDropdown(sel(), opt(), { invisible: 'skip' });

  assert.strictEqual(opt().style.top, '', '样式未被写入');
  assert.strictEqual(opt().classList.contains('show'), false);
});

test("measure:'display' → 临时 display:block 测量后恢复, 不加 show 类", () => {
  stubRect({ top: 100, bottom: 150 });
  stubHeight(100);
  const before = opt().style.display;
  positionDropdown(sel(), opt(), { measure: 'display' });

  assert.strictEqual(opt().style.top, '154px', '同分支结果与 class 测量一致');
  assert.strictEqual(opt().style.display, before, 'display 已恢复');
  assert.strictEqual(opt().classList.contains('show'), false);
});

test('自定义 resetTransform (test-case 语义) → transform 置空', () => {
  stubRect({ top: 100, bottom: 150 });
  stubHeight(100);
  positionDropdown(sel(), opt(), { resetTransform: '' });

  assert.strictEqual(opt().style.transform, '');
});

test('自定义常量 (test-case 语义) 生效', () => {
  stubRect({ top: 100, bottom: 150 });
  stubHeight(100);
  positionDropdown(sel(), opt(), { gap: 8, minTopOffset: 99 });

  assert.strictEqual(opt().style.top, '158px', 'bottom(150) + gap(8)');
});
