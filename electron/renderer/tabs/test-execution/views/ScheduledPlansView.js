/**
 * ScheduledPlansView - 测试执行 · 定时计划列表/弹窗域 (R29 C2 拆分)
 * 职责: 定时计划卡片渲染/选中/运行态 + 弹窗表单/关联测试计划勾选
 */

import { escapeHtml, getIconHtml, formatDateTime, getScheduledPlanStatus } from './helpers.js';
import { DateTimePicker } from '../../../components/datetime-picker.js';

export class ScheduledPlansView {
  constructor() {
    this.els = {};
    this.#cacheElements();
  }

  // ─── 缓存本域 DOM 元素 ──────────────────────────────────

  #cacheElements() {
    this.els = {
      scheduledPlanSection: document.getElementById('scheduled-plan-section'),
      scheduledPlanList: document.getElementById('scheduled-plans-list'),
      scheduledPlanModalOverlay: document.getElementById('scheduled-plan-modal-overlay'),
      scheduledPlanForm: document.getElementById('scheduled-plan-form'),
      scheduledPlanModalTitle: document.getElementById('scheduled-plan-modal-title'),
      scheduledPlanNameInput: document.getElementById('scheduled-plan-name'),
      scheduledPlanTimeInput: document.getElementById('scheduled-plan-time'),
      scheduledPlanTestPlansList: document.getElementById('scheduled-test-plans-list'),
      saveScheduledPlanBtn: document.getElementById('save-scheduled-plan-btn'),
      updateScheduledPlanBtn: document.getElementById('update-scheduled-plan-btn'),
      editScheduledPlanBtn: document.getElementById('edit-scheduled-plan-btn'),
      deleteScheduledPlanBtn: document.getElementById('delete-scheduled-plan-btn'),
    };
  }

  renderScheduledPlansList(plans, currentPlanId, onSelectPlan, runningPlanId = null) {
    const { scheduledPlanList } = this.els;
    if (!scheduledPlanList) return;
    scheduledPlanList.innerHTML = '';

    if (!plans || plans.length === 0) {
      scheduledPlanList.innerHTML = `<div class="placeholder-message">${getIconHtml(
        'info',
        'vertical-align:middle;'
      )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.noScheduledPlans')}</span></div>`;
      return;
    }

    plans.forEach((plan) => {
      const item = document.createElement('div');
      item.className = `scheduled-plan-item${plan.id === currentPlanId ? ' selected' : ''}${plan.id === runningPlanId ? ' running' : ''}`;
      item.setAttribute('data-plan-id', plan.id);
      const formattedTime = plan.scheduledTime ? formatDateTime(new Date(plan.scheduledTime)) : '-';
      const status = getScheduledPlanStatus(plan);
      const planNames = plan.testPlanNames ? plan.testPlanNames.join(', ') : window.i18n.t('testExecution.noTestPlans');

      item.innerHTML = `
      ${getIconHtml('schedule')}
      <div class="test-plan-content">
        <div class="test-plan-header">
          <div style="font-weight: 500;">${escapeHtml(plan.name)}</div>
        </div>
        <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(planNames)}</div>
        <div class="test-plan-meta">
          <span class="scheduled-time"><span>${formattedTime}</span></span>
          <span class="scheduled-status ${status.class}">${status.text}</span>
        </div>
      </div>
    `;
      item.addEventListener('click', () => onSelectPlan?.(plan));
      scheduledPlanList.appendChild(item);
    });
  }

  selectScheduledPlanItem(planId) {
    const { scheduledPlanList } = this.els;
    if (!scheduledPlanList) return;
    scheduledPlanList
      .querySelectorAll('.scheduled-plan-item.selected')
      .forEach((el) => el.classList.remove('selected'));
    if (planId) {
      const target = scheduledPlanList.querySelector(`.scheduled-plan-item[data-plan-id="${CSS.escape(planId)}"]`);
      if (target) target.classList.add('selected');
    }
  }

  /**
   * 设置定时计划项的运行中状态（边框渐变动画）
   * @param {string|null} planId - 定时计划 ID，null 表示清除运行状态
   * @param {boolean} isRunning - 是否正在运行
   */
  setScheduledPlanRunning(planId, isRunning) {
    const { scheduledPlanList } = this.els;
    if (!scheduledPlanList) return;
    scheduledPlanList.querySelectorAll('.scheduled-plan-item.running').forEach((el) => el.classList.remove('running'));
    if (isRunning && planId) {
      const target = scheduledPlanList.querySelector(`.scheduled-plan-item[data-plan-id="${CSS.escape(planId)}"]`);
      if (target) target.classList.add('running');
    }
  }

  updateScheduledPlanButtons(hasPlan) {
    const { editScheduledPlanBtn, deleteScheduledPlanBtn } = this.els;
    if (editScheduledPlanBtn) editScheduledPlanBtn.disabled = !hasPlan;
    if (deleteScheduledPlanBtn) deleteScheduledPlanBtn.disabled = !hasPlan;
  }

  openScheduledPlanModal() {
    // 初始化执行时间输入框的日期时间选择器
    // 注: DateTimePicker 无 destroy 方法, 但构造时通过 inputElement.dataset.pickerInitialized 防止重复绑定;
    //     同一 input 重复 new 不会叠加监听器, 旧实例被 GC 回收, 无资源累积/泄漏。
    const { scheduledPlanTimeInput } = this.els;
    if (scheduledPlanTimeInput) {
      const mountContainer = this.els.scheduledPlanModalOverlay || document.body;
      new DateTimePicker(scheduledPlanTimeInput, { mountContainer });
    }
    window.__XKAT_MODALS__?.scheduledPlan?.open();
  }

  closeScheduledPlanModal() {
    window.__XKAT_MODALS__?.scheduledPlan?.close();
  }

  collectScheduledPlanFormData() {
    const { scheduledPlanNameInput, scheduledPlanTimeInput } = this.els;
    return {
      name: scheduledPlanNameInput?.value?.trim() || '',
      scheduledTime: scheduledPlanTimeInput?.value?.trim() || '',
      testPlans: this.getSelectedTestPlansFromModal(),
    };
  }

  renderScheduledPlanTestPlansList(testPlans, selectedPlanIds, onPlanCheck) {
    const { scheduledPlanTestPlansList } = this.els;
    if (!scheduledPlanTestPlansList) return;
    scheduledPlanTestPlansList.innerHTML = '';

    if (!testPlans || testPlans.length === 0) {
      scheduledPlanTestPlansList.innerHTML = `<div class="placeholder-message">${getIconHtml(
        'info',
        'vertical-align:middle;'
      )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.noTestPlans', { defaultValue: '暂无测试计划' })}</span></div>`;
      return;
    }

    const fragment = document.createDocumentFragment();
    testPlans.forEach((plan) => {
      const isSelected = selectedPlanIds?.includes(plan.id);
      const planElement = document.createElement('div');
      planElement.className = 'checkbox-item scheduled-plan-checkbox';
      planElement.innerHTML = `
      <input type="checkbox" id="scheduled-plan-${escapeHtml(plan.id)}" value="${escapeHtml(plan.id)}" ${isSelected ? 'checked' : ''}>
      <label for="scheduled-plan-${escapeHtml(plan.id)}">${escapeHtml(plan.name)}</label>
    `;
      const checkbox = planElement.querySelector('input');
      checkbox.addEventListener('change', (e) => onPlanCheck?.(plan.id, e.target.checked));
      fragment.appendChild(planElement);
    });
    scheduledPlanTestPlansList.appendChild(fragment);
  }

  getSelectedTestPlansFromModal() {
    const { scheduledPlanTestPlansList } = this.els;
    if (!scheduledPlanTestPlansList) return [];
    const checked = scheduledPlanTestPlansList.querySelectorAll('input[type="checkbox"]:checked');
    return Array.from(checked).map((cb) => cb.value);
  }

  /**
   * 设置定时计划弹窗标题
   * @param {string} title - 标题文本
   */
  setScheduledPlanModalTitle(title) {
    const { scheduledPlanModalTitle } = this.els;
    if (scheduledPlanModalTitle) scheduledPlanModalTitle.textContent = title;
  }

  /**
   * 填充定时计划表单（自动将 ISO 时间转换为 "YYYY-MM-DD HH:mm" 格式）
   * @param {Object} data - { name, scheduledTime }
   */
  fillScheduledPlanForm({ name = '', scheduledTime = null } = {}) {
    const { scheduledPlanNameInput, scheduledPlanTimeInput } = this.els;
    if (scheduledPlanNameInput) scheduledPlanNameInput.value = name || '';

    if (scheduledTime && scheduledPlanTimeInput) {
      const date = new Date(scheduledTime);
      if (!isNaN(date.getTime())) {
        const pad = (n) => String(n).padStart(2, '0');
        scheduledPlanTimeInput.value = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
      } else {
        scheduledPlanTimeInput.value = scheduledTime;
      }
    } else if (scheduledPlanTimeInput) {
      scheduledPlanTimeInput.value = '';
    }
  }

  /**
   * 设置定时计划弹窗模式：控制保存/更新按钮可见性
   * @param {'new'|'edit'} mode - 'new' 显示保存按钮，'edit' 显示更新按钮
   */
  setScheduledPlanModalMode(mode) {
    const { saveScheduledPlanBtn, updateScheduledPlanBtn } = this.els;
    if (mode === 'edit') {
      if (saveScheduledPlanBtn) saveScheduledPlanBtn.classList.add('hidden');
      if (updateScheduledPlanBtn) updateScheduledPlanBtn.classList.remove('hidden');
    } else {
      if (saveScheduledPlanBtn) saveScheduledPlanBtn.classList.remove('hidden');
      if (updateScheduledPlanBtn) updateScheduledPlanBtn.classList.add('hidden');
    }
  }

  /**
   * 绑定定时计划表单 submit 事件
   * @param {Function} handler - submit 处理函数
   * @returns {Function} unbind 函数
   */
  bindScheduledPlanFormSubmit(handler) {
    const { scheduledPlanForm } = this.els;
    if (!scheduledPlanForm) return () => {};
    const submitHandler = (e) => {
      e.preventDefault();
      handler();
    };
    scheduledPlanForm.addEventListener('submit', submitHandler);
    return () => scheduledPlanForm.removeEventListener('submit', submitHandler);
  }

  /** R29 C2: 显示本区域 (原 showScheduledPlanSection) */
  showSection() {
    const { scheduledPlanSection } = this.els;
    if (scheduledPlanSection) scheduledPlanSection.classList.remove('hidden');
  }
}
