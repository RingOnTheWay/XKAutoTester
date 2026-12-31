/**
 * RunOutputView - 测试执行 · 运行态 UI + 输出显示域 (R29 C2 拆分)
 * 职责: 运行/停止按钮态 / 报告按钮态 / 循环进度 / 输出追加与清空 / 错误与成功行
 */

import { escapeHtml, getIconHtml } from './helpers.js';

export class RunOutputView {
  constructor() {
    this.els = {};
    this.#cacheElements();
  }

  // ─── 缓存本域 DOM 元素 ──────────────────────────────────

  #cacheElements() {
    this.els = {
      testOutput: document.getElementById('test-output'),
      progressStatus: document.getElementById('progress-status'),
      runTestsBtn: document.getElementById('run-tests-btn'),
      stopTestsBtn: document.getElementById('stop-tests-btn'),
      viewReportBtn: document.getElementById('view-report-btn'),
    };
  }

  updateRunButtonState(canRun, isRunning) {
    const { runTestsBtn } = this.els;
    if (!runTestsBtn) return;
    runTestsBtn.disabled = !canRun || isRunning;
  }

  updateViewReportButton(hasPlan) {
    const { viewReportBtn } = this.els;
    if (!viewReportBtn) return;
    viewReportBtn.disabled = !hasPlan;
  }

  updateLoopProgress(current, total) {
    const { progressStatus } = this.els;
    if (progressStatus) {
      progressStatus.textContent =
        window.i18n.t('testExecution.loopProgress', { current, total }) || `循环 ${current}/${total}`;
    }
  }

  appendOutputToDOM(text, isError = false) {
    const { testOutput } = this.els;
    if (!testOutput) return;

    // 移除欢迎消息
    const welcome = testOutput.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    // 清理所有非元素子节点（HTML 源码中的缩进/换行文本节点）
    const textNodes = Array.from(testOutput.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE);
    textNodes.forEach((n) => n.remove());

    // 添加 has-content class
    testOutput.classList.add('has-content');
    // 按换行符拆分，每行创建一个 div
    const lines = text.split(/\r?\n/);
    for (const lineText of lines) {
      if (lineText.trim() === '') continue;
      const line = document.createElement('div');
      line.className = isError ? 'output-line error' : 'output-line';
      line.textContent = lineText;
      if (isError) line.style.color = 'var(--error)';
      testOutput.appendChild(line);
    }

    testOutput.scrollTop = testOutput.scrollHeight;
  }

  clearOutputDisplay() {
    const { testOutput } = this.els;
    if (!testOutput) return;
    testOutput.innerHTML = '';
    // MVC: has-content 类管理是 view 内部状态,由 view 自己维护
    testOutput.classList.remove('has-content');
    // 恢复欢迎消息（使用紧凑格式避免产生空白文本节点）
    const welcome = document.createElement('div');
    welcome.className = 'welcome-message';
    welcome.innerHTML = `<div class="welcome-text-container"><span class="welcome-text">${window.i18n.t('testExecution.welcome')}</span><span class="welcome-app-name">XKAutoTester</span></div><p>${window.i18n.t('testExecution.createTestPlan')}</p>`;
    testOutput.appendChild(welcome);
  }

  showError(message) {
    const { testOutput } = this.els;
    if (!testOutput) return;
    const welcome = testOutput.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    const line = document.createElement('div');
    line.className = 'output-line error';
    line.innerHTML = `${getIconHtml('error', 'vertical-align:middle;color:var(--error);margin-right:4px;')}<span style="vertical-align:middle;">${escapeHtml(message)}</span>`;
    testOutput.appendChild(line);
    testOutput.scrollTop = testOutput.scrollHeight;
  }

  showSuccess(message) {
    const { testOutput } = this.els;
    if (!testOutput) return;
    const welcome = testOutput.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    const line = document.createElement('div');
    line.className = 'output-line success';
    line.innerHTML = `${getIconHtml('check_circle', 'vertical-align:middle;color:var(--success);margin-right:4px;')}<span style="vertical-align:middle;">${escapeHtml(message)}</span>`;
    testOutput.appendChild(line);
    testOutput.scrollTop = testOutput.scrollHeight;
  }

  /** R29 C2: 运行态切换 (原 updateUIForRunning 的运行按钮部分拆分) */
  setRunning(isRunning) {
    const { runTestsBtn, stopTestsBtn } = this.els;
    if (runTestsBtn) runTestsBtn.disabled = isRunning;
    if (stopTestsBtn) stopTestsBtn.disabled = !isRunning;
  }
}
