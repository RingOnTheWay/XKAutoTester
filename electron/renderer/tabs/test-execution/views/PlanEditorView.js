/**
 * PlanEditorView - 测试执行 · 测试计划弹窗 + 编辑设备弹窗域 (R29 C2 拆分)
 * 职责: 表单收集/预选/重置 + 弹窗内文件与类型渲染 + 编辑设备弹窗读写
 */

import { escapeHtml, getIconHtml } from './helpers.js';
import { inferTestTypeFromFileName } from '../../../core/utils/testFile.js';

export class PlanEditorView {
  constructor() {
    this.els = {};
    this.#cacheElements();
  }

  // ─── 缓存本域 DOM 元素 ──────────────────────────────────

  #cacheElements() {
    this.els = {
      modalTitle: document.getElementById('modal-title'),
      savePlanBtn: document.getElementById('save-plan-btn'),
      testPlanForm: document.getElementById('test-plan-form'),
      planNameInput: document.getElementById('plan-name'),
      planDescriptionInput: document.getElementById('plan-description'),
      planLoopCountInput: document.getElementById('loop-count'),
      planContinueOnFailureCheckbox: document.getElementById('continue-on-failure'),
      modalTestFileList: document.getElementById('modal-test-files'),
      modalTestTypeList: document.getElementById('modal-test-types'),
      testTypeWarning: document.getElementById('test-type-warning'),
      updatePlanBtn: document.getElementById('update-plan-btn'),
      planNameError: document.getElementById('plan-name-error'),
      editDeviceCloseBtn: document.getElementById('edit-device-id-modal-close-btn'),
      editDeviceCancelBtn: document.getElementById('edit-device-id-cancel-btn'),
      editDeviceConfirmBtn: document.getElementById('edit-device-id-confirm-btn'),
      editDeviceManageBtn: document.getElementById('edit-device-id-manage-btn'),
      editDeviceIdInput: document.getElementById('edit-device-id-input'),
      editAndroidVersionInput: document.getElementById('edit-android-version-input'),
      editBlePortInput: document.getElementById('edit-ble-port-input'),
      bleMockPortGroup: document.getElementById('ble-mock-port-group'),
      editPortManageBtn: document.getElementById('edit-port-manage-btn'),
    };
  }

  openPlanModal() {
    window.__XKAT_MODALS__?.plan?.open();
  }

  closePlanModal() {
    window.__XKAT_MODALS__?.plan?.close();
  }

  /**
   * 绑定测试计划表单 submit 事件
   * @param {Function} handler - submit 处理函数
   * @returns {Function} unbind 函数
   */
  bindTestPlanFormSubmit(handler) {
    const { testPlanForm } = this.els;
    if (!testPlanForm) return () => {};
    const submitHandler = (e) => {
      e.preventDefault();
      handler();
    };
    testPlanForm.addEventListener('submit', submitHandler);
    return () => testPlanForm.removeEventListener('submit', submitHandler);
  }

  openEditDeviceIdModal({
    deviceName = '',
    platformVersion = '',
    blePort = '',
    isAndroid = false,
    hasBleSteps = false,
  } = {}) {
    const deviceIdInput = this.els.editDeviceIdInput;
    const androidVersionInput = this.els.editAndroidVersionInput;
    const blePortInput = this.els.editBlePortInput;
    const blePortGroup = this.els.bleMockPortGroup;
    const portManageBtn = this.els.editPortManageBtn;

    if (deviceIdInput) deviceIdInput.value = deviceName;
    if (androidVersionInput) androidVersionInput.value = platformVersion;
    if (blePortInput) blePortInput.value = blePort;

    // 根据条件显示/隐藏蓝牙端口输入框和端口管理按钮
    if (blePortGroup) blePortGroup.style.display = hasBleSteps ? 'block' : 'none';
    if (portManageBtn) portManageBtn.style.display = hasBleSteps ? 'inline-flex' : 'none';

    window.__XKAT_MODALS__?.editDeviceId?.open();
  }

  closeEditDeviceIdModal() {
    window.__XKAT_MODALS__?.editDeviceId?.close();
  }

  getEditDeviceIdFormData() {
    const deviceIdInput = this.els.editDeviceIdInput;
    const androidVersionInput = this.els.editAndroidVersionInput;
    const blePortInput = this.els.editBlePortInput;
    return {
      deviceName: deviceIdInput?.value?.trim() || '',
      platformVersion: androidVersionInput?.value?.trim() || '',
      blePort: blePortInput?.value?.trim() || '',
    };
  }

  fillEditDeviceIdFields({ deviceName, platformVersion }) {
    const deviceIdInput = this.els.editDeviceIdInput;
    const androidVersionInput = this.els.editAndroidVersionInput;
    if (deviceIdInput) deviceIdInput.value = deviceName || '';
    if (androidVersionInput && platformVersion && platformVersion !== '-') {
      androidVersionInput.value = platformVersion;
    }
  }

  /**
   * 批量绑定编辑设备连接标识弹窗按钮
   * @param {Object} handlers - { onClose, onCancel, onConfirm, onManageDevice, onManagePort }
   * @returns {Function} unbind 函数
   */
  bindEditDeviceModalButtons({ onClose, onCancel, onConfirm, onManageDevice, onManagePort } = {}) {
    const unbinds = [];
    const { editDeviceCloseBtn, editDeviceCancelBtn, editDeviceConfirmBtn, editDeviceManageBtn, editPortManageBtn } =
      this.els;
    if (editDeviceCloseBtn && onClose) {
      const h = () => onClose();
      editDeviceCloseBtn.addEventListener('click', h);
      unbinds.push(() => editDeviceCloseBtn.removeEventListener('click', h));
    }
    if (editDeviceCancelBtn && onCancel) {
      const h = () => onCancel();
      editDeviceCancelBtn.addEventListener('click', h);
      unbinds.push(() => editDeviceCancelBtn.removeEventListener('click', h));
    }
    if (editDeviceConfirmBtn && onConfirm) {
      const h = () => onConfirm();
      editDeviceConfirmBtn.addEventListener('click', h);
      unbinds.push(() => editDeviceConfirmBtn.removeEventListener('click', h));
    }
    if (editDeviceManageBtn && onManageDevice) {
      const h = () => onManageDevice();
      editDeviceManageBtn.addEventListener('click', h);
      unbinds.push(() => editDeviceManageBtn.removeEventListener('click', h));
    }
    if (editPortManageBtn && onManagePort) {
      const h = () => onManagePort();
      editPortManageBtn.addEventListener('click', h);
      unbinds.push(() => editPortManageBtn.removeEventListener('click', h));
    }
    return () => unbinds.forEach((fn) => fn());
  }

  /**
   * 检查蓝牙端口分组当前是否可见
   * @returns {boolean}
   */
  isBleMockPortGroupVisible() {
    const { bleMockPortGroup } = this.els;
    return !!bleMockPortGroup?.style.display?.includes('block');
  }

  // 设置计划弹窗标题
  setPlanModalTitle(title) {
    const titleEl = this.els.modalTitle;
    if (titleEl) {
      titleEl.textContent = title;
      titleEl.removeAttribute('data-i18n');
    }
  }

  /**
   * 渲染弹窗内的测试文件列表
   * @param {Array} files - 文件列表
   * @param {Array} selectedFiles - 已选文件
   * @param {Function} onFileCheck - 文件选中回调
   * @param {Function} onEditDevice - 编辑设备回调
   * @param {Function} getFileInfo - MVC: 文件元数据查询回调 (由 controller 提供,内部调 model)
   */
  async renderModalTestFiles(files, selectedFiles, onFileCheck, onEditDevice, getFileInfo) {
    const { modalTestFileList } = this.els;
    if (!modalTestFileList) return;
    const loadStart = Date.now();
    // P1-10: loading 时长自适应 — 原固定等满 1s, 数据已就绪也白等
    modalTestFileList.innerHTML = `<div class="placeholder-message modal-loading-placeholder">${getIconHtml(
      'refresh',
      'animation: spin 1s linear infinite; vertical-align:middle;'
    )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.loadingFiles', { defaultValue: '加载中...' })}</span></div>`;

    // 统一 selectedFiles 为路径字符串数组（兼容对象数组与字符串数组）
    const selectedPaths = (selectedFiles || []).map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean);

    // P1-10: 并行获取所有文件元数据 (原 for 循环内串行 await getFileInfo,
    // N 个文件 = N 次 IPC 往返, 弹窗打开明显卡顿)
    const fileInfos = await Promise.all(
      (files || []).map(async (file) => {
        const filePath = typeof file === 'string' ? file : file?.path;
        const fileName = typeof file === 'string' ? file.split(/[\\/]/).pop() : file?.name;
        if (!filePath) return null;
        let testCaseFileName = fileName;
        if (testCaseFileName && testCaseFileName.endsWith('.py')) {
          testCaseFileName = testCaseFileName.slice(0, -3);
        }
        let platform = null;
        let deviceName = '';
        let hasBleSteps = false;
        let blePort = '';
        try {
          const result = getFileInfo ? await getFileInfo(testCaseFileName) : null;
          if (result && result.data) {
            platform = result.data.platform || null;
            deviceName = result.data.deviceConfig?.deviceName || '';
            blePort = result.data.bleDevice?.port || '';
            hasBleSteps = result.data.steps && result.data.steps.some((step) => step.type === 'ble');
          }
        } catch (error) {
          // 忽略错误，使用默认值
        }
        return {
          file,
          filePath,
          fileName,
          testCaseFileName,
          platform,
          deviceName,
          hasBleSteps,
          blePort,
        };
      })
    );
    const infos = (fileInfos || []).filter(Boolean);

    // 最小 loading 时长 300ms (防闪烁), 超过则不再补等待
    const elapsed = Date.now() - loadStart;
    if (elapsed < 300) {
      await new Promise((resolve) => setTimeout(resolve, 300 - elapsed));
    }
    modalTestFileList.innerHTML = '';

    if (!files || files.length === 0) {
      modalTestFileList.innerHTML = `<div class="placeholder-message">${getIconHtml(
        'info',
        'vertical-align:middle;'
      )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.noTestFilesInDir', { defaultValue: '当前目录下没有测试文件' })}</span></div>`;
      return;
    }

    for (const info of infos) {
      const { filePath, fileName, testCaseFileName } = info;
      const isChecked = selectedPaths.includes(filePath) ? 'checked' : '';

      // 显示编辑按钮的条件: 安卓平台 或 有蓝牙步骤
      const isAndroid = info.platform && info.platform.toLowerCase() === 'android';
      const hasDeviceName = info.deviceName && info.deviceName !== '{{DEVICE_NAME}}' && info.deviceName.trim() !== '';
      const showEditBtn = isAndroid || info.hasBleSteps;

      // 构建设备信息显示（安卓用例显示设备ID，蓝牙用例显示端口）
      let deviceInfoHtml = '';
      let editBtnHtml = '';
      if (showEditBtn) {
        let infoItems = [];

        // 安卓设备信息
        if (isAndroid) {
          const deviceDisplay = hasDeviceName ? info.deviceName : window.i18n.t('testExecution.deviceSelection.notSet');
          const deviceStatusClass = hasDeviceName ? 'device-set' : 'device-not-set';
          infoItems.push(`
          <span class="test-file-device-info ${deviceStatusClass}" data-file-name="${escapeHtml(testCaseFileName)}" data-type="device">
            ${getIconHtml('devices')}
            <span class="device-name-display">${escapeHtml(deviceDisplay)}</span>
          </span>
        `);
        }

        // 蓝牙端口信息
        if (info.hasBleSteps) {
          const portDisplay = info.blePort || window.i18n.t('testExecution.deviceSelection.notSet');
          const portStatusClass = info.blePort ? 'device-set' : 'device-not-set';
          infoItems.push(`
          <span class="test-file-device-info ${portStatusClass}" data-file-name="${escapeHtml(testCaseFileName)}" data-type="ble-port">
            ${getIconHtml('cable')}
            <span class="ble-port-display">${escapeHtml(portDisplay)}</span>
          </span>
        `);
        }

        if (infoItems.length > 0) {
          deviceInfoHtml = `<div class="test-file-device-row">${infoItems.join('')}</div>`;
        }

        editBtnHtml = `
        <button type="button" class="edit-device-btn" data-file-name="${escapeHtml(testCaseFileName)}" data-file-path="${escapeHtml(filePath)}" data-has-ble="${info.hasBleSteps}" data-is-android="${isAndroid}">
          ${getIconHtml('edit')}
        </button>
      `;
      }

      const item = document.createElement('div');
      item.className = 'modal-test-file-item';
      item.innerHTML = `
      <div class="test-file-main-row" style="display:flex;align-items:center;gap:8px;width:100%;">
        <input type="checkbox" id="modal-file-${escapeHtml(fileName)}" value="${escapeHtml(filePath)}" ${isChecked}>
        <label for="modal-file-${escapeHtml(fileName)}">
          ${getIconHtml('description')}
          <span>${escapeHtml(fileName)}</span>
        </label>
      </div>
      ${deviceInfoHtml}
      ${editBtnHtml}
    `;
      const checkbox = item.querySelector('input[type="checkbox"]');
      checkbox.checked = selectedPaths.includes(filePath);
      // 选中态样式跟随主题色（.selected 类）
      if (checkbox.checked) item.classList.add('selected');
      checkbox.addEventListener('change', (e) => {
        item.classList.toggle('selected', e.target.checked);
        onFileCheck?.(info, e.target.checked);
      });

      // 为整个文件项添加点击事件，点击时切换复选框状态
      item.addEventListener('click', (e) => {
        // 排除编辑按钮的点击
        if (e.target.closest('.edit-device-btn')) return;
        // 复选框自身点击走原生行为
        if (e.target.type === 'checkbox') return;
        // label 点击: 阻止原生 for 关联 (防止与手动 toggle 竞态导致双 flip,
        // 以及 id 特殊字符导致关联失效), 统一手动切换保证恰好一次 change
        if (e.target.closest('label')) {
          e.preventDefault();
        }
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
      });

      // 为编辑按钮添加事件监听
      const editBtn = item.querySelector('.edit-device-btn');
      if (editBtn && onEditDevice) {
        editBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onEditDevice(testCaseFileName, filePath);
        });
      }

      modalTestFileList.appendChild(item);
    }
  }

  renderModalTestTypes(markers, selectedTypes, onTypeCheck) {
    const { modalTestTypeList } = this.els;
    if (!modalTestTypeList) return;
    modalTestTypeList.innerHTML = '';

    if (!markers || markers.length === 0) {
      modalTestTypeList.innerHTML = `<div class="placeholder-message">${getIconHtml(
        'info',
        'vertical-align:middle;'
      )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.noMarkers', { defaultValue: '没有找到pytest标记，将执行所有测试' })}</span></div>`;
      return;
    }

    markers.forEach((marker) => {
      // marker 可能是字符串或 {name, description} 对象
      const markerName = typeof marker === 'string' ? marker : marker?.name;
      const markerDesc = typeof marker === 'string' ? marker : marker?.description || marker?.name;
      if (!markerName) return;
      const isChecked = selectedTypes?.includes(markerName) ? 'checked' : '';
      const item = document.createElement('div');
      item.className = 'modal-test-type-item';
      item.innerHTML = `
      <input type="checkbox" id="modal-type-${escapeHtml(markerName)}" value="${escapeHtml(markerName)}" ${isChecked}>
      <label for="modal-type-${escapeHtml(markerName)}">
        ${getIconHtml('category')}
        <span>${escapeHtml(markerDesc)}</span>
      </label>
    `;
      const checkbox = item.querySelector('input[type="checkbox"]');
      checkbox.checked = selectedTypes?.includes(markerName) ?? false;
      // 选中态样式跟随主题色（.selected 类）
      if (checkbox.checked) item.classList.add('selected');
      checkbox.addEventListener('change', (e) => {
        item.classList.toggle('selected', e.target.checked);
        onTypeCheck?.(markerName, e.target.checked);
      });
      // 与测试文件项一致: label 点击统一手动切换, 防止原生 for 关联竞态/失效
      item.addEventListener('click', (e) => {
        if (e.target.type === 'checkbox') return;
        if (e.target.closest('label')) {
          e.preventDefault();
        }
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
      });
      modalTestTypeList.appendChild(item);
    });
  }

  // 渲染测试类型占位符（未选择测试文件时提示）
  renderModalTestTypesPlaceholder() {
    const { modalTestTypeList } = this.els;
    if (!modalTestTypeList) return;
    modalTestTypeList.innerHTML = `<div class="placeholder-message">${getIconHtml(
      'info',
      'vertical-align:middle;'
    )}<span style="vertical-align:middle;">${window.i18n.t('testExecution.selectTestFileFirst', { defaultValue: '请先选择测试文件' })}</span></div>`;
  }

  updateTestTypeWarning(hasTypes) {
    const { testTypeWarning } = this.els;
    if (!testTypeWarning) return;
    if (hasTypes) {
      testTypeWarning.classList.add('warning-hidden');
    } else {
      testTypeWarning.classList.remove('warning-hidden');
    }
  }

  collectPlanFormData() {
    const { planNameInput, planDescriptionInput, planLoopCountInput, planContinueOnFailureCheckbox } = this.els;
    return {
      name: planNameInput?.value?.trim() || '',
      description: planDescriptionInput?.value?.trim() || '',
      loopCount: parseInt(planLoopCountInput?.value) || 1,
      continueOnFailure: planContinueOnFailureCheckbox?.checked ?? true,
      testFiles: this.getModalSelectedTestFiles(),
      testTypes: this.getModalSelectedTestTypes(),
    };
  }

  getModalSelectedTestFiles() {
    const { modalTestFileList } = this.els;
    if (!modalTestFileList) return [];
    const checked = modalTestFileList.querySelectorAll('input[type="checkbox"]:checked');
    // 类型判定领域规则收敛到 model.inferTestTypeFromFileName (原 view 内字符串嗅探)
    return Array.from(checked).map((cb) => {
      const filePath = cb.value;
      const fileName = filePath.split(/[\\/]/).pop();
      return { name: fileName, path: filePath, type: inferTestTypeFromFileName(fileName) };
    });
  }

  getModalSelectedTestTypes() {
    const { modalTestTypeList } = this.els;
    if (!modalTestTypeList) return [];
    const checked = modalTestTypeList.querySelectorAll('input[type="checkbox"]:checked');
    return Array.from(checked).map((cb) => cb.value);
  }

  preselectModalItems(plan) {
    const { planNameInput, planDescriptionInput, planLoopCountInput, planContinueOnFailureCheckbox, updatePlanBtn } =
      this.els;

    if (planNameInput) planNameInput.value = plan.name || '';
    if (planDescriptionInput) planDescriptionInput.value = plan.description || '';
    if (planLoopCountInput) planLoopCountInput.value = plan.loopCount || 1;
    if (planContinueOnFailureCheckbox) planContinueOnFailureCheckbox.checked = plan.continueOnFailure !== false;

    // 编辑模式：隐藏保存按钮，显示更新按钮
    const savePlanBtn = this.els.savePlanBtn;
    if (savePlanBtn) savePlanBtn.classList.add('hidden');
    if (updatePlanBtn) updatePlanBtn.classList.remove('hidden');

    // 预选文件和类型
    if (plan.testFiles && this.els.modalTestFileList) {
      const selectedPaths = plan.testFiles.map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean);
      this.els.modalTestFileList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.checked = selectedPaths.includes(cb.value);
        // 同步选中态样式（跟随主题色）
        cb.closest('.modal-test-file-item')?.classList.toggle('selected', cb.checked);
      });
    }
    if (plan.testTypes && this.els.modalTestTypeList) {
      this.els.modalTestTypeList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.checked = plan.testTypes.includes(cb.value);
        // 同步选中态样式（跟随主题色）
        cb.closest('.modal-test-type-item')?.classList.toggle('selected', cb.checked);
      });
    }
  }

  // 重置计划弹窗为"新建"模式：清空表单 + 显示保存按钮、隐藏更新按钮
  resetPlanModalForNew() {
    const { planNameInput, planDescriptionInput, planLoopCountInput, planContinueOnFailureCheckbox } = this.els;
    if (planNameInput) planNameInput.value = '';
    if (planDescriptionInput) planDescriptionInput.value = '';
    if (planLoopCountInput) planLoopCountInput.value = 1;
    if (planContinueOnFailureCheckbox) planContinueOnFailureCheckbox.checked = true;

    const savePlanBtn = this.els.savePlanBtn;
    const updatePlanBtn = this.els.updatePlanBtn;
    if (savePlanBtn) savePlanBtn.classList.remove('hidden');
    if (updatePlanBtn) updatePlanBtn.classList.add('hidden');

    // 隐藏计划名称错误提示
    this.hidePlanNameError();
  }

  showPlanNameError() {
    const { planNameError } = this.els;
    if (planNameError) planNameError.classList.remove('error-hidden');
  }

  hidePlanNameError() {
    const { planNameError } = this.els;
    if (planNameError) planNameError.classList.add('error-hidden');
  }

  setBlePortInput(portId) {
    const { editBlePortInput } = this.els;
    if (editBlePortInput && portId) {
      editBlePortInput.value = portId;
    }
  }
}
