/**
 * TestExecutionView - 测试执行 Tab View 组合根 (R29 C2)
 *
 * 原 1577 行单类按域拆为 7 个子 view (views/), 各自持有元素缓存与渲染接口:
 *   directory      目录卡片 (选中目录 / 选择按钮 / 文件列表)
 *   testPlans      测试计划列表 + 测试类型选择器
 *   output         运行态 UI + 输出显示 + 错误/成功行
 *   planEditor     测试计划弹窗 + 编辑设备弹窗 (含弹窗内文件/类型渲染)
 *   scheduledPlans 定时计划列表/弹窗
 *   report         报告弹窗 (运行记录扁平/分组渲染)
 *   portModal      端口管理弹窗
 *
 * 组合根只保留跨域编排 (updateUIForRunning) 与跨域共享弹窗 (showDeviceSelection);
 * 控制器经 view.<域>.<方法> 访问各子 view —— 不做同名转发墙 (R29 C2 决策, 对齐 ADR-0012 模式)。
 */
import DeviceSelectionModal from '../../components/device-selection-modal.js';
import { DirectoryView } from './views/DirectoryView.js';
import { TestPlansView } from './views/TestPlansView.js';
import { RunOutputView } from './views/RunOutputView.js';
import { PlanEditorView } from './views/PlanEditorView.js';
import { ScheduledPlansView } from './views/ScheduledPlansView.js';
import { ReportView } from './views/ReportView.js';
import { PortModalView } from './views/PortModalView.js';

export class TestExecutionView {
  constructor() {
    this.directory = new DirectoryView();
    this.testPlans = new TestPlansView();
    this.output = new RunOutputView();
    this.planEditor = new PlanEditorView();
    this.scheduledPlans = new ScheduledPlansView();
    this.report = new ReportView();
    this.portModal = new PortModalView();
  }

  /**
   * 跨域编排: 运行态同时影响输出区按钮、目录按钮、计划按钮
   * (原 updateUIForRunning 单方法跨 3 域, 拆分后由组合根编排, 3 个子 view 各自收敛)
   * @param {boolean} isRunning
   */
  updateUIForRunning(isRunning) {
    this.output.setRunning(isRunning);
    this.directory.updateSelectDirectoryButton(isRunning);
    this.testPlans.setButtonsDisabledForRun(isRunning);
  }

  /**
   * 显示设备选择弹窗 (MVC: view 负责 UI 组件创建; 跨域共享, 单例复用)
   * P3-15: 单例复用 (原每次 new DeviceSelectionModal 触发全量 #cacheDom)
   * @param {Object} options - 弹窗选项 { mode: 'test' | ... }
   * @returns {Promise<string>} 用户选择的 deviceId
   */
  async showDeviceSelection(options) {
    if (!this._deviceSelectionModal) {
      this._deviceSelectionModal = new DeviceSelectionModal();
    }
    return await this._deviceSelectionModal.show(options);
  }
}
