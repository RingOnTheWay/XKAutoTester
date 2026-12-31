import { Action } from '../../core/Action.js';
import { Toast } from '../../components/toast.js';
import { showConfirmModal } from '../../core/utils/confirmModal.js';
import { BaseController } from '../../core/BaseController.js';

/**
 * TestExecutionController - 测试执行 Tab 控制器
 * 绑定 Model 事件到 View 渲染，绑定 DOM 事件到 Model 方法
 *
 * R10: 原 5 个 controller mixin 内联到本类，移除 Object.assign prototype 注入。
 * R29 C2: 接入 BaseController (生命周期模板方法 bindModelEvents/bindDomEvents/onReady,
 *         unbinds/unbindModel 双容器) + IPC 订阅/命令收敛到注入接缝 #ipc (默认 window.electronAPI)
 *         + view 经子域访问 (this.view.<域>.<方法>)。
 */
export class TestExecutionController extends BaseController {
  /** IPC 接缝 (R29 C2: 测试可注入 fake; 生产默认 window.electronAPI) */
  #ipc;

  constructor(model, view, ipc = window.electronAPI) {
    super(model, view);
    this.#ipc = ipc;
  }

  // ─── 生命周期 ────────────────────────────────────────────
  // init/destroy 由 BaseController 模板方法提供:
  //   init = bindModelEvents + bindDomEvents + onReady; destroy 收口 unbinds/unbindModel + model.destroy

  async onReady() {
    await this.model.load();
    // 显示测试计划和定时计划区域（HTML 中默认 hidden）
    this.view.testPlans.showSection();
    this.view.scheduledPlans.showSection();
    // 设置初始视图状态
    this.view.output.updateRunButtonState(false, false);
    this.view.testPlans.updatePlanButtons(false, false);
    this.view.scheduledPlans.updateScheduledPlanButtons(false);
    this.view.output.updateViewReportButton(false);
  }

  // ─── Tab 生命周期 ──────────────────────────────────────────

  onTabActivated() {
    // 刷新数据
    this.model.loadTestPlans();
    this.model.loadScheduledPlans();
  }

  onTabDeactivated() {
    // 无特殊处理
  }

  // ─── 访问器 ─────────────────────────────────────────────
  // model/view getter 由 BaseController 提供; 解绑容器为 unbinds/unbindModel

  // ═════════════════════════════════════════════════════════════════
  // ─── Model 事件 → View 渲染（原 controllerModelEventsMixin） ─────
  // ═════════════════════════════════════════════════════════════════

  bindModelEvents() {
    const model = this.model;
    const view = this.view;

    // 测试计划列表变更
    this.onModel('testPlans-changed', (plans) => {
      view.testPlans.renderTestPlans(
        plans,
        model.currentTestPlan?.id,
        (plan) => {
          // toggle: 再次点击已选中的计划则取消选中
          if (model.currentTestPlan?.id === plan.id) {
            model.deselectTestPlan();
          } else {
            model.selectTestPlan(plan);
          }
        },
        model.runningTestPlanName
      );
    });

    // 当前测试计划变更
    this.onModel('currentTestPlan-changed', (plan) => {
      view.testPlans.selectTestPlanItem(plan?.id);
      // 选中测试计划时取消定时计划选中
      if (plan && model.currentScheduledPlan) {
        model.deselectScheduledPlan();
      }
      view.testPlans.updatePlanButtons(!!plan, model.isRunning);
      view.output.updateRunButtonState(!!plan, model.isRunning);
      view.output.updateViewReportButton(!!plan);

      // 根据测试计划自动设置测试目录，并禁用/启用"选择测试目录"按钮
      if (plan && plan.testFiles && plan.testFiles.length > 0) {
        const firstFile = plan.testFiles[0];
        const filePath = firstFile.path || firstFile;
        if (filePath) {
          const pathParts = String(filePath).split(/[\\/]/);
          const directoryPath = pathParts.slice(0, -1).join('/');
          const displayName = pathParts[pathParts.length - 2] || directoryPath.split(/[\\/]/).pop() || directoryPath;
          model.updateSelectedDirectory(directoryPath, displayName);
        }
        // 同步设置 selectedTestFiles（runTests/checkAndroidDeviceConfig/checkBlePortConfig 依赖此值）
        model.setSelectedTestFiles(plan.testFiles);
        // 选中计划时禁用"选择测试目录"按钮
        view.directory.updateSelectDirectoryButton(true);
        // 用计划的testTypes渲染测试类型，并禁用checkbox
        const testTypes = plan.testTypes || [];
        const markers = testTypes.map((t) => (typeof t === 'string' ? t : t?.name || t));
        view.testPlans.displayTestTypes(
          markers,
          null,
          false,
          (selectedTypes) => {
            model.emit('test-types-selection-changed', selectedTypes);
          },
          true,
          testTypes
        );
      } else {
        // 取消选中或计划无文件时清空目录并启用按钮
        model.updateSelectedDirectory(null, null);
        view.directory.updateSelectDirectoryButton(false);
        // 清空测试类型显示，恢复占位消息
        view.testPlans.displayTestTypes([], window.i18n.t('testExecution.selectTestPlanFirstPlaceholder'), false);
      }
    });

    // 定时计划列表变更
    this.onModel('scheduledPlans-changed', (plans) => {
      view.scheduledPlans.renderScheduledPlansList(
        plans,
        model.currentScheduledPlan?.id,
        (plan) => {
          // toggle: 再次点击已选中的计划则取消选中
          if (model.currentScheduledPlan?.id === plan.id) {
            model.deselectScheduledPlan();
          } else {
            model.selectScheduledPlan(plan);
          }
        },
        model.runningScheduledPlanId
      );
    });

    // 当前定时计划变更
    this.onModel('currentScheduledPlan-changed', (plan) => {
      view.scheduledPlans.selectScheduledPlanItem(plan?.id);
      // 选中定时计划时取消测试计划选中
      if (plan && model.currentTestPlan) {
        model.deselectTestPlan();
      }
      view.scheduledPlans.updateScheduledPlanButtons(!!plan);

      if (plan) {
        // 选中定时计划时：自动选中关联的测试计划（不启用编辑/删除按钮）
        const testPlanIds = (plan.testPlans || []).map((p) => (typeof p === 'string' ? p : p.id));

        // 视觉上高亮关联的测试计划卡片
        view.testPlans.highlightTestPlanItems(testPlanIds);

        // 找到关联的测试计划来显示目录和测试类型
        const allPlans = model.testPlans;
        const matchedPlans = allPlans.filter((p) => testPlanIds.includes(p.id));
        const firstPlan = matchedPlans.length > 0 ? matchedPlans[0] : null;

        if (firstPlan) {
          // 显示目录
          if (firstPlan.testDirectory) {
            model.updateSelectedDirectory(firstPlan.testDirectory, firstPlan.testDirectory.split(/[/\\]/).pop());
          }
          // 显示测试类型（禁用状态）
          const testTypes = firstPlan.testTypes || [];
          const markers = testTypes.map((t) => (typeof t === 'string' ? t : t?.name || t));
          view.testPlans.displayTestTypes(markers, null, false, () => {}, true, testTypes);
        } else {
          model.updateSelectedDirectory(null, null);
          view.testPlans.displayTestTypes([], window.i18n.t('testExecution.selectTestPlanFirstPlaceholder'), false);
        }

        // 不启用测试计划的编辑/删除按钮
        view.testPlans.updatePlanButtons(false, model.isRunning);
        view.directory.updateSelectDirectoryButton(true);
        view.output.updateRunButtonState(true, model.isRunning);
        view.output.updateViewReportButton(true);
      } else {
        view.testPlans.highlightTestPlanItems([]);
        model.setSelectedTestFiles([]);
        model.updateSelectedDirectory(null, null);
        view.testPlans.displayTestTypes([], window.i18n.t('testExecution.selectTestPlanFirstPlaceholder'), false);
        view.testPlans.updatePlanButtons(false, model.isRunning);
        view.directory.updateSelectDirectoryButton(false);
        view.output.updateRunButtonState(false, model.isRunning);
        view.output.updateViewReportButton(false);
      }
    });

    // 运行状态变更
    this.onModel('isRunning-changed', (isRunning) => {
      view.updateUIForRunning(isRunning);
      view.output.updateRunButtonState(!!model.currentTestPlan, isRunning);
      // 运行结束后，若仍有测试计划选中，保持"选择测试目录"按钮禁用
      if (!isRunning && model.currentTestPlan) {
        view.directory.updateSelectDirectoryButton(true);
      }
    });

    // 正在执行的测试计划名称变更 → 边框渐变动画
    this.onModel('runningTestPlanName-changed', (planName) => {
      view.testPlans.setTestPlanRunning(planName, model.isRunning);
    });

    // 正在执行的定时计划 ID 变更 → 边框渐变动画
    this.onModel('runningScheduledPlanId-changed', (planId) => {
      view.scheduledPlans.setScheduledPlanRunning(planId, model.isRunning);
    });

    // 选中目录变更
    this.onModel('selectedDirectory-changed', (path) => {
      const displayName = path ? path.split(/[\\/]/).pop() : '';
      view.directory.updateSelectedDirectory(path, displayName);
    });

    // 选中测试文件变更（仅手动选择目录时重新加载标记）
    this.onModel('selectedTestFiles-changed', () => {
      // 从计划选择文件时不重新加载标记（计划已有testTypes）
      if (!model.currentTestPlan) {
        // 无选中文件时显示占位，不读 pytest.ini 全部 marker
        const files = model.selectedTestFiles;
        if (!files || files.length === 0) {
          view.testPlans.displayTestTypes([], window.i18n.t('testExecution.selectTestPlanFirstPlaceholder'), false);
          return;
        }
        // 从选中文件提取实际使用的 @pytest.mark.xxx
        model.extractMarkersFromSelectedFiles();
      }
    });

    // 当前标记（测试类型）变更
    this.onModel('currentMarkers-changed', (markers) => {
      const isPlanSelected = !!model.currentTestPlan;
      const planTestTypes = model.currentTestPlan?.testTypes || [];
      const preselected = planTestTypes.map((t) => (typeof t === 'string' ? t : t?.name || t));
      view.testPlans.displayTestTypes(
        markers,
        null,
        false,
        (selectedTypes) => {
          model.emit('test-types-selection-changed', selectedTypes);
        },
        isPlanSelected,
        preselected
      );
    });

    // 输出刷新（批量缓冲）
    this.onModel('output-flushed', (bufferedItems) => {
      for (const item of bufferedItems) {
        view.output.appendOutputToDOM(item.text, item.isError);
      }
    });

    // 输出清除
    this.onModel('output-cleared', () => {
      view.output.clearOutputDisplay();
    });

    // MVC: model 请求显示设备选择弹窗 → controller 调 view,结果回传 model
    this.onModel('request-device-selection', async ({ mode, resolve, reject }) => {
      try {
        const deviceId = await view.showDeviceSelection({ mode });
        resolve(deviceId);
      } catch (error) {
        reject(error);
      }
    });

    // R26 候选④: 删除幽灵订阅 'progress-changed' — model 从未发射该事件
    // (MVC 重构起词汇漂移, 处理器静默失联; 进度显示实际由 loop-progress-changed
    // 与 isRunning-changed 驱动), view.updateProgress 死方法一并移除。

    // 循环进度变更
    this.onModel('loop-progress-changed', ({ current, total }) => {
      view.output.updateLoopProgress(current, total);
    });

    // 测试运行完成
    // R26 候选④: 词汇对齐 — model 发射的是 'run-complete' (自 MVC 重构起订阅名
    // 漂移为 'test-run-complete' 导致本处理器从未触发, 按钮复位仅靠
    // isRunning-changed 兜底; 契约测试 test_mvc_events_contract 锁定回归)
    this.onModel('run-complete', () => {
      view.output.updateRunButtonState(!!model.currentTestPlan, false);
      view.testPlans.updatePlanButtons(!!model.currentTestPlan, false);
      view.output.updateViewReportButton(true);
    });

    // 报告模态框事件
    this.onModel('show-report-modal', (testPlan) => {
      view.report.openReportModal();
      view.report.resetReportModalButtons();
      view.report.setReportPlanName(testPlan?.name || '');
      // 显示加载状态
      view.report.showReportLoading();
    });

    // 定时计划整合报告弹窗事件
    this.onModel('show-scheduled-report-modal', (scheduledPlan) => {
      view.report.openReportModal();
      view.report.resetReportModalButtons();
      // 标题: 定时计划名 + "报告历史" 后缀
      const title = `${scheduledPlan?.name || ''} ${window.i18n.t('reportModal.scheduledReportHistory')}`;
      view.report.setReportPlanName(title);
      view.report.showReportLoading();
    });

    this.onModel('report-runs-loaded', (runs) => {
      view.report.renderReportRuns(
        runs,
        null,
        (run) => {
          // 直接存储选中的 run 对象
          model.selectReportRun(run);
        },
        (run) => {
          // 删除按钮回调: 弹确认框 (R24 P1-6: 统一 core Promise 版)
          // R26 P3-7: 补 catch — confirmModal 当前无 reject 路径, 防御性兜底
          showConfirmModal(window.i18n.t('reportModal.delete'), window.i18n.t('reportModal.deleteConfirm'))
            .then((ok) => {
              if (ok) model.deleteReportRun(run);
            })
            .catch((e) => console.error('[confirm] delete run failed:', e));
        }
      );
      // 初始禁用"打开"按钮（选择运行记录后启用）
      view.report.enableViewReportButton(false);
    });

    // 定时计划整合报告分组渲染
    this.onModel('scheduled-report-runs-loaded', (groups) => {
      view.report.renderScheduledReportGroups(
        groups,
        (run) => {
          model.selectReportRun(run);
        },
        (run) => {
          showConfirmModal(window.i18n.t('reportModal.delete'), window.i18n.t('reportModal.deleteConfirm'))
            .then((ok) => {
              if (ok) model.deleteReportRun(run);
            })
            .catch((e) => console.error('[confirm] delete scheduled run failed:', e));
        }
      );
      view.report.enableViewReportButton(false);
    });

    this.onModel('report-runs-error', (errorMsg) => {
      view.report.showReportError(errorMsg);
    });

    this.onModel('report-run-selected', () => {
      view.report.enableViewReportButton(true);
    });

    this.onModel('report-run-deleted', () => {
      Toast.success(window.i18n.t('reportModal.deleteSuccess'));
      view.report.enableViewReportButton(false);
    });

    this.onModel('report-opened', () => {
      view.report.closeReportModal();
      view.report.resetReportModalButtons();
      Toast.success(window.i18n.t('python.pytestRunner.reportOpened'));
    });

    this.onModel('report-open-failed', (error) => {
      view.report.resetReportModalButtons();
      const reason = error?.message || window.i18n.t('python.pytestRunner.reportOpenFailed');
      Toast.error(window.i18n.t('python.pytestRunner.reportOpenFailed') + ': ' + reason);
    });

    // 通用错误
    this.onModel('error', (err) => {
      const msg = typeof err === 'string' ? err : err?.error?.message || err?.message || err?.source || String(err);
      view.output.showError(msg);
    });

    // 编辑测试计划弹窗
    this.onModel('show-edit-plan-modal', async (plan) => {
      view.planEditor.openPlanModal();
      view.planEditor.setPlanModalTitle(window.i18n.t('testExecution.editTestPlan'));
      // 先扫描并渲染文件列表（传入编辑设备按钮回调）
      const files = await this.model.scanTestFiles();
      await view.planEditor.renderModalTestFiles(
        files || [],
        plan.testFiles || [],
        (file, checked) => {
          // 文件选择变更时重新提取测试类型
          this.refreshModalTestTypes();
        },
        (fileName, filePath) => {
          // 编辑设备按钮回调
          this.model.showEditDeviceIdModal(fileName, filePath);
        },
        (fileName) => this.model.getTestCase(fileName)
      );
      // 预选表单字段（名称、描述、循环等）+ 按钮切换为更新模式
      view.planEditor.preselectModalItems(plan);
      // 从计划文件提取 markers 并渲染测试类型，预选 plan.testTypes
      const selectedFiles = view.planEditor.getModalSelectedTestFiles();
      if (selectedFiles.length > 0) {
        const markers = await this.model.extractMarkersFromFiles(selectedFiles);
        view.planEditor.renderModalTestTypes(markers, plan.testTypes || [], (type, checked) => {
          // 类型选择变更回调
        });
      } else {
        view.planEditor.renderModalTestTypesPlaceholder();
      }
    });

    // 编辑定时计划弹窗
    this.onModel('show-edit-scheduled-plan-modal', (plan) => {
      // 设置弹窗标题
      view.scheduledPlans.setScheduledPlanModalTitle(
        window.i18n.t('scheduledPlan.editTitle', {
          defaultValue: '编辑定时计划',
        })
      );

      // 填充定时计划表单数据（ISO 时间 → "YYYY-MM-DD HH:mm"）
      view.scheduledPlans.fillScheduledPlanForm({
        name: plan.name || '',
        scheduledTime: plan.scheduledTime,
      });

      // 显示/隐藏按钮：编辑模式显示更新按钮
      view.scheduledPlans.setScheduledPlanModalMode('edit');

      // 渲染测试计划列表并预选
      // plan.testPlans 可能是 ID 字符串数组 ["id1","id2"] 或对象数组 [{id,name}]
      let selectedPlanIds = [];
      if (plan.testPlans && Array.isArray(plan.testPlans)) {
        selectedPlanIds = plan.testPlans.map((p) => (typeof p === 'string' ? p : p.id));
      }
      const plans = model.testPlans;
      view.scheduledPlans.renderScheduledPlanTestPlansList(plans, selectedPlanIds, (planId, checked) => {
        // checkbox 变更回调
      });

      view.scheduledPlans.openScheduledPlanModal();
    });

    // 定时计划弹窗的测试计划列表
    this.onModel('test-plans-for-scheduled-modal', (plans) => {
      view.scheduledPlans.renderScheduledPlanTestPlansList(plans, [], () => {});
    });

    // 编辑设备连接标识弹窗
    this.onModel(
      'show-edit-device-id-modal',
      ({ fileName, filePath, deviceName, platformVersion, blePort, isAndroid, hasBleSteps }) => {
        view.planEditor.openEditDeviceIdModal({
          deviceName,
          platformVersion,
          blePort,
          isAndroid,
          hasBleSteps,
        });
      }
    );

    // 运行警告（设备未配置等）
    this.onModel('run-warning', ({ message }) => {
      Toast.warning(message);
    });
  }

  // ═════════════════════════════════════════════════════════════════
  // ─── DOM 事件 + IPC 事件绑定（原 controllerDomBindingMixin） ──────
  // ═════════════════════════════════════════════════════════════════

  bindDomEvents() {
    // ── 目录选择 ─────────────────────────────────────────────
    this.addAction('#select-directory-btn', () => this.handleSelectDirectory());

    // ── 测试执行控制 ─────────────────────────────────────────
    this.addAction('#run-tests-btn', () => this.handleRunTests());
    this.addAction('#stop-tests-btn', () => this.handleStopTests());
    this.addAction('#view-report-btn', () => this.handleViewReport());
    this.addAction('#clear-output-btn', () => this.model.clearOutput());
    this.addAction('#open-xkat-folder-btn', () => this.handleOpenXkatFolder());

    // ── 测试计划 CRUD ────────────────────────────────────────
    this.addAction('#new-plan-btn', () => this.handleShowNewPlanModal());
    this.addAction('#edit-plan-btn', () => this.handleEditTestPlan());
    this.addAction('#delete-plan-btn', () => this.handleDeleteTestPlan());
    this.addAction('#modal-close-btn', () => this.view.planEditor.closePlanModal());
    this.addAction('#modal-cancel-btn', () => this.view.planEditor.closePlanModal());
    this.addAction('#update-plan-btn', () => this.handleUpdateTestPlan());

    // 测试计划表单提交
    this.bindElement(this.view.planEditor.bindTestPlanFormSubmit(() => this.handleSaveTestPlan()));

    // ── 定时计划 CRUD ────────────────────────────────────────
    this.addAction('#new-scheduled-plan-btn', () => this.handleShowNewScheduledPlanModal());
    this.addAction('#edit-scheduled-plan-btn', () => this.handleEditScheduledPlan());
    this.addAction('#delete-scheduled-plan-btn', () => this.handleDeleteScheduledPlan());
    this.addAction('#scheduled-plan-modal-close-btn', () => this.view.scheduledPlans.closeScheduledPlanModal());
    this.addAction('#scheduled-plan-cancel-btn', () => this.view.scheduledPlans.closeScheduledPlanModal());
    this.addAction('#update-scheduled-plan-btn', () => this.handleUpdateScheduledPlan());

    // 定时计划表单提交
    this.bindElement(this.view.scheduledPlans.bindScheduledPlanFormSubmit(() => this.handleSaveScheduledPlan()));

    // ── 报告弹窗 ─────────────────────────────────────────────
    this.addAction('#report-modal-close-btn', () => this.view.report.closeReportModal());
    this.addAction('#report-modal-cancel-btn', () => this.view.report.closeReportModal());
    this.addAction('#report-modal-open-btn', () => this.model.openSelectedReport(this.model.currentTestPlan));

    // 全局确认弹窗按钮由 settings tab 绑定 (document 级事件委托, 所有 tab 共享)
    // test-execution 不重复绑定, 避免 callback 执行两次导致 toast 重复

    // ── 编辑设备连接标识弹窗 ─────────────────────────────────
    // 使用 addEventListener 直接绑定（避免和 android-connection controller 的 Action.bind 冲突）
    this.bindElement(
      this.view.planEditor.bindEditDeviceModalButtons({
        onClose: () => this.view.planEditor.closeEditDeviceIdModal(),
        onCancel: () => this.view.planEditor.closeEditDeviceIdModal(),
        onConfirm: () => this.handleConfirmEditDeviceId(),
        onManageDevice: async () => {
          // 保存当前弹窗中的蓝牙端口数据
          const currentData = this.view.planEditor.getEditDeviceIdFormData();
          this._editDeviceBlePortBackup = currentData.blePort;
          this._editDeviceHasBleBackup = this.view.planEditor.isBleMockPortGroupVisible();

          // 先关闭编辑设备弹窗（解决z-index问题）
          this.view.planEditor.closeEditDeviceIdModal();

          const result = await this.model.selectDeviceForEdit();
          // 重新打开编辑弹窗
          this.view.planEditor.openEditDeviceIdModal({
            blePort: this._editDeviceBlePortBackup || '',
            hasBleSteps: this._editDeviceHasBleBackup,
          });
          if (result) {
            this.view.planEditor.fillEditDeviceIdFields(result);
          }
        },
        onManagePort: async () => {
          // 打开端口管理弹窗 + 扫描端口（不依赖 android-connection controller）
          await this.handleShowPortModal();
        },
      })
    );

    // ── 端口管理弹窗按钮（android-connection 可能延迟初始化，需独立绑定） ──
    this.bindElement(
      this.view.portModal.bindPortModalButtons({
        onClose: () => window.__XKAT_MODALS__?.port?.close(),
        onCancel: () => window.__XKAT_MODALS__?.port?.close(),
        onConfirm: () => this.handleConfirmPortSelection(),
      })
    );

    // ── IPC 订阅 (R29 C2: 经 #ipc 接缝, 生产 = window.electronAPI) ──
    this.bindIpcEvents();
  }

  bindIpcEvents() {
    // 测试输出
    if (this.#ipc?.onTestOutput) {
      const unsub = this.#ipc.onTestOutput((data) => {
        // 清理 ANSI 转义码和 \r 字符
        const cleaned = typeof data === 'string' ? data.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '') : data;
        this.model.appendOutput(cleaned);
      });
      if (typeof unsub === 'function') this.bindElement(unsub);
    }

    // 测试错误输出
    if (this.#ipc?.onTestError) {
      const unsub = this.#ipc.onTestError((data) => {
        // 清理 ANSI 转义码和 \r 字符
        const cleaned = typeof data === 'string' ? data.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '') : data;
        this.model.appendError(cleaned);
      });
      if (typeof unsub === 'function') this.bindElement(unsub);
    }

    // 定时计划触发执行
    if (this.#ipc?.onScheduledTestStart) {
      const unsub = this.#ipc.onScheduledTestStart((data) => {
        this.model.handleScheduledTestStart(data);
      });
      if (typeof unsub === 'function') this.bindElement(unsub);
    }

    // 定时计划过期
    if (this.#ipc?.onScheduledPlanExpired) {
      const unsub = this.#ipc.onScheduledPlanExpired((data) => {
        this.model.handleScheduledPlanExpired(data);
      });
      if (typeof unsub === 'function') this.bindElement(unsub);
    }
  }

  // ─── 辅助方法（DOM 绑定） ──────────────────────────────────

  addAction(selector, handler) {
    const unbind = Action.bind(selector, 'click', handler);
    this.bindElement(unbind);
  }

  // ═════════════════════════════════════════════════════════════════
  // ─── 测试计划 Handler（原 controllerTestPlansMixin） ─────────────
  // ═════════════════════════════════════════════════════════════════

  handleSelectDirectory() {
    this.model.selectDirectory();
  }

  handleRunTests() {
    // R27: 选中定时计划时"开始执行"= 立即执行该计划 (非调度到点, 不改计划状态);
    // 未选中定时计划则走普通测试计划执行
    const scheduledPlan = this.model.currentScheduledPlan;
    if (scheduledPlan) {
      this.model.runScheduledPlanNow(scheduledPlan);
      return;
    }
    this.model.runTests();
  }

  handleStopTests() {
    this.model.stopTests();
  }

  handleViewReport() {
    // 优先走定时计划整合报告分支 (选中定时计划时整合显示所有关联测试计划的历史记录)
    const scheduledPlan = this.model.currentScheduledPlan;
    if (scheduledPlan) {
      this.model.showScheduledReportModal(scheduledPlan);
      return;
    }
    this.model.showReportModal(this.model.currentTestPlan);
  }

  async handleOpenXkatFolder() {
    try {
      const result = await this.#ipc?.getDataPath?.();
      const dataPath = result?.currentPath || (typeof result === 'string' ? result : '');
      if (dataPath) {
        // P1 修复: 文件/目录打开走 openPath (shell.openPath), 不走 openExternal + file://。
        // openExternal 现强制 https: + 白名单 host, file:// 会被拒绝。
        const normalized = dataPath.replace(/\\/g, '/').replace(/\/$/, '');
        const logsPath = `${normalized}/logs`;
        const openResult = await this.#ipc?.openPath?.(logsPath);
        if (openResult && openResult.success === false) {
          Toast.error(window.i18n.t('testExecution.openFolderFailed'));
          return;
        }
        Toast.success(window.i18n.t('testExecution.openFolderSuccess'));
      } else {
        Toast.error(window.i18n.t('testExecution.openFolderFailed'));
      }
    } catch (error) {
      console.error('[TestExecution] 打开日志目录失败:', error);
      Toast.error(window.i18n.t('testExecution.openFolderFailed'));
    }
  }

  async handleShowNewPlanModal() {
    this.view.planEditor.openPlanModal();
    // 重置弹窗为"新建"模式：标题 + 清空表单 + 显示保存按钮、隐藏更新按钮
    this.view.planEditor.setPlanModalTitle(window.i18n.t('testExecution.newTestPlan'));
    this.view.planEditor.resetPlanModalForNew();
    const files = await this.model.scanTestFiles();
    // 初始渲染文件列表（无选中）和测试类型占位符（未选文件时提示）
    await this.view.planEditor.renderModalTestFiles(
      files || [],
      [],
      (file, checked) => {
        // 文件选择变更时重新提取测试类型
        this.refreshModalTestTypes();
      },
      (fileName, filePath) => {
        // 编辑设备按钮回调
        this.model.showEditDeviceIdModal(fileName, filePath);
      },
      (fileName) => this.model.getTestCase(fileName)
    );
    this.view.planEditor.renderModalTestTypesPlaceholder();
  }

  /**
   * 根据弹窗内当前选中的测试文件重新提取并渲染测试类型
   */
  async refreshModalTestTypes() {
    try {
      const selectedFiles = this.view.planEditor.getModalSelectedTestFiles();
      if (selectedFiles.length === 0) {
        this.view.planEditor.renderModalTestTypesPlaceholder();
        return;
      }
      const markers = await this.model.extractMarkersFromFiles(selectedFiles);
      // 保留当前已选中的测试类型
      const previouslySelected = this.view.planEditor.getModalSelectedTestTypes();
      this.view.planEditor.renderModalTestTypes(markers, previouslySelected, (type, checked) => {
        // 类型选择变更回调（无需重新提取）
      });
    } catch (error) {
      // 防御: 任何异常不中断交互, 类型区保持当前状态
      console.error('[TestExecution] refreshModalTestTypes failed:', error);
    }
  }

  handleEditTestPlan() {
    if (!this.model.currentTestPlan) return;
    this.model.showEditPlanModal(this.model.currentTestPlan);
  }

  async handleSaveTestPlan() {
    const planData = this.view.planEditor.collectPlanFormData();
    await this.model.saveTestPlan(planData);
    this.view.planEditor.closePlanModal();
    await this.model.loadTestPlans();
  }

  async handleUpdateTestPlan() {
    if (!this.model.currentTestPlan) return;
    const planData = this.view.planEditor.collectPlanFormData();
    await this.model.updateTestPlan(this.model.currentTestPlan.id, planData);
    this.view.planEditor.closePlanModal();
    await this.model.loadTestPlans();
  }

  async handleDeleteTestPlan() {
    if (!this.model.currentTestPlan) return;
    const ok = await showConfirmModal(
      window.i18n.t('testExecution.deletePlan'),
      window.i18n.t('testExecution.deletePlanConfirm')
    );
    if (ok) {
      await this.model.deleteTestPlan(this.model.currentTestPlan.id);
      await this.model.loadTestPlans();
    }
  }

  // ═════════════════════════════════════════════════════════════════
  // ─── 定时计划 Handler（原 controllerScheduledPlansMixin） ─────────
  // ═════════════════════════════════════════════════════════════════

  async handleShowNewScheduledPlanModal() {
    // 重置弹窗状态
    this.view.scheduledPlans.setScheduledPlanModalTitle(
      window.i18n.t('scheduledPlan.newTitle', { defaultValue: '新建定时计划' })
    );
    this.view.scheduledPlans.fillScheduledPlanForm({});
    this.view.scheduledPlans.setScheduledPlanModalMode('new');

    this.view.scheduledPlans.openScheduledPlanModal();
    await this.model.loadTestPlansForScheduledModal();
  }

  handleEditScheduledPlan() {
    if (!this.model.currentScheduledPlan) return;
    this.model.showEditScheduledPlanModal(this.model.currentScheduledPlan);
  }

  async handleSaveScheduledPlan() {
    const formData = this.view.scheduledPlans.collectScheduledPlanFormData();

    // 将 scheduledTime 从 "YYYY-MM-DD HH:mm" 转换为 ISO 格式
    let scheduledTime = null;
    if (formData.scheduledTime) {
      scheduledTime = new Date(formData.scheduledTime.replace(' ', 'T'));
      if (isNaN(scheduledTime.getTime())) {
        Toast.error(window.i18n.t('scheduledPlan.invalidTime'));
        return;
      }
    }

    const planData = {
      name: formData.name,
      scheduledTime: scheduledTime ? scheduledTime.toISOString() : '',
      testPlans: formData.testPlans,
      testPlanNames: this.getTestPlanNames(formData.testPlans),
      status: 'pending',
    };

    // 检查时间冲突 (R26 P2-5: 新建路径的 planData 无 excludeId 键, || null 恒为 null;
    // 保留签名兼容编辑路径复用此流程时的 excludeId 语义)
    const conflictResult = await this.model.checkTimeConflict(planData.scheduledTime, planData.excludeId || null);
    if (conflictResult?.hasConflict) {
      const override = await this.showConfirmDialog(
        window.i18n.t('scheduledPlan.timeConflict'),
        window.i18n.t('scheduledPlan.timeConflictMessage')
      );
      if (!override) return;
    }
    await this.model.saveScheduledPlan(planData);
    this.view.scheduledPlans.closeScheduledPlanModal();
    await this.model.loadScheduledPlans();
  }

  async handleUpdateScheduledPlan() {
    if (!this.model.currentScheduledPlan) return;
    const formData = this.view.scheduledPlans.collectScheduledPlanFormData();
    const currentPlan = this.model.currentScheduledPlan;

    // 将 scheduledTime 从 "YYYY-MM-DD HH:mm" 转换为 ISO 格式
    let newScheduledTime = null;
    if (formData.scheduledTime) {
      newScheduledTime = new Date(formData.scheduledTime.replace(' ', 'T'));
      if (isNaN(newScheduledTime.getTime())) {
        Toast.error(window.i18n.t('scheduledPlan.invalidTime'));
        return;
      }
    }

    // 根据新时间重置状态（不打扰执行中的计划）
    let status = currentPlan.status;
    const now = new Date();
    if (status !== 'running') {
      if (newScheduledTime && newScheduledTime <= now) {
        // 新时间是过去时间 → 标记为已过期
        status = 'expired';
      } else if ((status === 'completed' || status === 'expired') && newScheduledTime && newScheduledTime > now) {
        // 原是已完成/已过期，但新时间是未来时间 → 重置为待执行
        status = 'pending';
      }
    }

    const planData = {
      id: currentPlan.id,
      name: formData.name,
      scheduledTime: newScheduledTime ? newScheduledTime.toISOString() : '',
      testPlans: formData.testPlans,
      testPlanNames: this.getTestPlanNames(formData.testPlans),
      status: status,
      created: currentPlan.created,
    };

    // P1-3: 编辑路径此前完全绕过冲突检测, 可静默保存与已有计划同分钟的冲突计划。
    // 补充检测并排除自身 (excludeId = currentPlan.id), 与新建路径行为对齐。
    if (newScheduledTime) {
      const conflictResult = await this.model.checkTimeConflict(planData.scheduledTime, currentPlan.id);
      if (conflictResult?.hasConflict) {
        const override = await this.showConfirmDialog(
          window.i18n.t('scheduledPlan.timeConflict'),
          window.i18n.t('scheduledPlan.timeConflictMessage')
        );
        if (!override) return;
      }
    }

    await this.model.updateScheduledPlan(currentPlan.id, planData);
    this.view.scheduledPlans.closeScheduledPlanModal();
    await this.model.loadScheduledPlans();
  }

  getTestPlanNames(testPlanIds) {
    const allPlans = this.model.testPlans;
    if (!testPlanIds || !allPlans) return [];
    return testPlanIds.map((id) => {
      const plan = allPlans.find((p) => p.id === id);
      return plan ? plan.name : id;
    });
  }

  async handleDeleteScheduledPlan() {
    if (!this.model.currentScheduledPlan) return;
    const ok = await showConfirmModal(
      window.i18n.t('testExecution.deleteScheduledPlan'),
      window.i18n.t('testExecution.deleteScheduledPlanConfirm')
    );
    if (ok) {
      await this.model.deleteScheduledPlan(this.model.currentScheduledPlan.id);
      await this.model.loadScheduledPlans();
    }
  }

  // ─── 辅助方法（定时计划） ──────────────────────────────────

  async showConfirmDialog(title, message) {
    // P2-3: 收敛到全局 confirm modal (原 Electron 原生 showDialog, 交互不一致)
    return showConfirmModal(title, message);
  }

  // ═════════════════════════════════════════════════════════════════
  // ─── 设备/端口 Handler（原 controllerDevicePortMixin） ────────────
  // ═════════════════════════════════════════════════════════════════

  /**
   * 打开端口管理弹窗并扫描串口（独立于 android-connection controller）
   * 因为 android-connection 是延迟初始化的，从测试执行 Tab 打开端口弹窗时可能还没 ready
   */
  async handleShowPortModal() {
    window.__XKAT_MODALS__?.port?.open();
    this.view.portModal.showPortScanningState();

    try {
      // wrapper 已处理 IPC 失败,错误由外层 catch 接
      const result = await this.#ipc.getSerialPorts();
      const ports = result?.data || [];

      if (ports.length > 0) {
        this.view.portModal.renderPortList(ports, () => {});
      } else {
        this.view.portModal.renderPortListEmpty();
      }
    } catch (error) {
      console.error('获取串口列表失败:', error);
      this.view.portModal.renderPortListError();
    }
  }

  /** 确认端口选择 → 回填到蓝牙端口输入框 */
  handleConfirmPortSelection() {
    const portId = this.view.portModal.getSelectedPortId();
    if (!portId) return;
    this.view.planEditor.setBlePortInput(portId);
    window.__XKAT_MODALS__?.port?.close();
  }

  async handleConfirmEditDeviceId() {
    const { deviceName, platformVersion, blePort } = this.view.planEditor.getEditDeviceIdFormData();

    if (!deviceName) {
      Toast.error(
        window.i18n.t('android.deviceNameRequired', {
          defaultValue: '请输入设备名称',
        })
      );
      return;
    }

    // BLE 端口格式校验
    if (blePort && !/^COM\d+$/i.test(blePort)) {
      Toast.error(
        window.i18n.t('android.blePortFormatError', {
          defaultValue: '蓝牙端口格式应为 COM+数字',
        })
      );
      return;
    }

    await this.model.confirmEditDeviceId(deviceName, platformVersion, blePort);
    this.view.planEditor.closeEditDeviceIdModal();

    // 刷新测试计划弹窗中的文件列表（更新设备信息显示）
    // 新建计划场景下 currentTestPlan 为 null,需用 view 当前选中文件回填
    const selectedFiles = this.view.planEditor.getModalSelectedTestFiles();
    const files = await this.model.scanTestFiles();
    await this.view.planEditor.renderModalTestFiles(
      files || [],
      selectedFiles,
      (file, checked) => {
        this.refreshModalTestTypes();
      },
      (fileName, filePath) => {
        this.model.showEditDeviceIdModal(fileName, filePath);
      },
      (fileName) => this.model.getTestCase(fileName)
    );

    Toast.success(
      window.i18n.t('android.deviceIdUpdated', {
        defaultValue: '设备信息已更新',
      })
    );
  }
}
