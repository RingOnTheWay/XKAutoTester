/**
 * DirectoryView - 测试执行 · 目录卡片域 (R29 C2 拆分自 test-execution/view.js)
 * 职责: 选中目录显示 / 选择按钮禁用态 / 测试文件列表渲染
 */

import { escapeHtml, getIconHtml } from './helpers.js';

export class DirectoryView {
  constructor() {
    this.els = {};
    this.#cacheElements();
  }

  // ─── 缓存本域 DOM 元素 ──────────────────────────────────

  #cacheElements() {
    this.els = {
      selectedDirectory: document.getElementById('selected-directory'),
      selectDirectoryBtn: document.getElementById('select-directory-btn'),
      testFileList: document.getElementById('test-file-list'),
    };
  }

  updateSelectedDirectory(path, displayName) {
    const { selectedDirectory } = this.els;
    if (!selectedDirectory) return;
    if (path) {
      selectedDirectory.textContent = displayName || path;
      selectedDirectory.title = path;
      selectedDirectory.removeAttribute('data-i18n');
      // MVC: 颜色由 CSS .selected-path 统一管理 (var(--text-secondary)),与 test-case tab 一致
    } else {
      selectedDirectory.textContent = window.i18n.t('testExecution.noDirectorySelected');
      selectedDirectory.title = '';
    }
  }

  // 更新"选择测试目录"按钮的禁用状态（选中测试计划时禁用）
  updateSelectDirectoryButton(disabled) {
    const { selectDirectoryBtn } = this.els;
    if (!selectDirectoryBtn) return;
    // 运行中状态由 updateUIForRunning 单独控制，此处仅在非运行时生效
    selectDirectoryBtn.disabled = !!disabled;
  }

  renderTestFiles(files, selectedFiles) {
    const { testFileList } = this.els;
    if (!testFileList) return;
    testFileList.innerHTML = '';

    if (!files || files.length === 0) {
      testFileList.innerHTML = `<div class="placeholder-message">${getIconHtml(
        'info',
        'vertical-align:middle;'
      )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.noTestFilesInDir', { defaultValue: '当前目录下没有测试文件' })}</span></div>`;
      return;
    }

    files.forEach((file) => {
      const isChecked = selectedFiles?.includes(file) ? 'checked' : '';
      const item = document.createElement('div');
      item.className = 'test-file-item';
      item.innerHTML = `
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
        <input type="checkbox" value="${escapeHtml(file)}" ${isChecked}>
        <span>${escapeHtml(file)}</span>
      </label>
    `;
      testFileList.appendChild(item);
    });
  }
}
