/**
 * PortModalView - 测试执行 · 端口管理弹窗域 (R29 C2 拆分)
 * 职责: 端口扫描态 / 端口列表渲染(空/错误) / 选中读取 / 按钮绑定
 */

import { escapeHtml, getIconHtml } from './helpers.js';

export class PortModalView {
  constructor() {
    this.els = {};
    this.#cacheElements();
  }

  // ─── 缓存本域 DOM 元素 ──────────────────────────────────

  #cacheElements() {
    this.els = {
      portScanning: document.getElementById('port-scanning'),
      portList: document.getElementById('port-list'),
      portModalCloseBtn: document.getElementById('port-modal-close-btn'),
      portModalCancelBtn: document.getElementById('port-modal-cancel-btn'),
      portModalConfirmBtn: document.getElementById('port-modal-confirm-btn'),
    };
  }

  /**
   * 批量绑定端口管理弹窗按钮
   * @param {Object} handlers - { onClose, onCancel, onConfirm }
   * @returns {Function} unbind 函数
   */
  bindPortModalButtons({ onClose, onCancel, onConfirm } = {}) {
    const unbinds = [];
    const { portModalCloseBtn, portModalCancelBtn, portModalConfirmBtn } = this.els;
    if (portModalCloseBtn && onClose) {
      const h = () => onClose();
      portModalCloseBtn.addEventListener('click', h);
      unbinds.push(() => portModalCloseBtn.removeEventListener('click', h));
    }
    if (portModalCancelBtn && onCancel) {
      const h = () => onCancel();
      portModalCancelBtn.addEventListener('click', h);
      unbinds.push(() => portModalCancelBtn.removeEventListener('click', h));
    }
    if (portModalConfirmBtn && onConfirm) {
      const h = () => onConfirm();
      portModalConfirmBtn.addEventListener('click', h);
      unbinds.push(() => portModalConfirmBtn.removeEventListener('click', h));
    }
    return () => unbinds.forEach((fn) => fn());
  }

  /**
   * 显示端口扫描中状态（禁用确认按钮）
   */
  showPortScanningState() {
    const { portScanning, portList, portModalConfirmBtn } = this.els;
    if (portScanning) portScanning.style.display = 'flex';
    if (portList) portList.classList.add('hidden');
    if (portModalConfirmBtn) portModalConfirmBtn.disabled = true;
  }

  /**
   * 渲染端口扫描结果列表
   * @param {Array} ports - 端口数组 [{ deviceId, name, ... }]
   * @param {Function} onSelect - 选中端口回调 (port) => void
   */
  renderPortList(ports, onSelect) {
    const { portList, portModalConfirmBtn, portScanning } = this.els;
    if (!portList) return;
    if (portScanning) portScanning.style.display = 'none';
    portList.classList.remove('hidden');
    portList.innerHTML = '';
    ports.forEach((port) => {
      const item = document.createElement('div');
      item.className = 'device-item';
      item.setAttribute('data-port-id', port.deviceId);
      item.innerHTML = `
      <div style="display:flex;align-items:center;">
        ${getIconHtml('cable', 'margin-right:8px;')}
        <div>
          <div style="font-weight:500;">${escapeHtml(port.deviceId)}</div>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(port.name || '')}</div>
        </div>
      </div>
    `;
      item.addEventListener('click', () => {
        portList.querySelectorAll('.device-item').forEach((i) => i.classList.remove('selected'));
        item.classList.add('selected');
        if (portModalConfirmBtn) portModalConfirmBtn.disabled = false;
        onSelect?.(port);
      });
      portList.appendChild(item);
    });
  }

  /**
   * 渲染端口列表空态
   */
  renderPortListEmpty() {
    const { portList, portScanning } = this.els;
    if (portScanning) portScanning.style.display = 'none';
    if (portList) {
      portList.classList.remove('hidden');
      portList.innerHTML = `
      <div style="padding:16px;text-align:center;color:var(--text-secondary);">
        ${window.i18n.t('testExecution.deviceSelection.noPortsFound', { defaultValue: '未找到串口设备' })}
      </div>
    `;
    }
  }

  /**
   * 渲染端口列表错误状态
   * @param {string} errorMsg - 错误消息
   */
  renderPortListError(errorMsg) {
    const { portList, portScanning } = this.els;
    if (portScanning) portScanning.style.display = 'none';
    if (portList) {
      portList.classList.remove('hidden');
      portList.innerHTML = `
      <div style="padding:16px;text-align:center;color:var(--text-secondary);">
        ${errorMsg || window.i18n.t('testExecution.deviceSelection.scanPortsFailed', { defaultValue: '获取串口列表失败' })}
      </div>
    `;
    }
  }

  /**
   * 隐藏端口扫描状态（用于扫描完成的过渡）
   */
  hidePortScanningState() {
    const { portScanning, portList } = this.els;
    if (portScanning) portScanning.style.display = 'none';
    if (portList) portList.classList.remove('hidden');
  }

  /**
   * 获取当前选中的端口 ID
   * @returns {string|null}
   */
  getSelectedPortId() {
    const { portList } = this.els;
    if (!portList) return null;
    const selected = portList.querySelector('.device-item.selected');
    return selected?.getAttribute('data-port-id') || null;
  }
}
