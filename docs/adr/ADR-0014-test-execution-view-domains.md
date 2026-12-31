# ADR-0014: test-execution view 子域拆分 + controller 接入 BaseController

- **状态**: 已接受 (2026-10-16)
- **领域**: 渲染层 MVC / 测试执行 Tab
- **来源**: 2026-10-16 架构审查候选 C2 (Strong: view 1577 行 5 域内联 + controller 988 行未接基类 + 零 view/controller 测试面)

## 背景

- `view.js` 1577 行: `#cacheElements` 一次缓存 90 个元素 (全 tab 并集), 5 个原 mixin 域 (directory/testPlans/output/planModal/scheduledReport) 内联在一个类; 改「报告弹窗」要通读另外 4 个域的 1000+ 行。
- `controller.js` 988 行: 手写 #model/#view/#cleanups 生命周期 (R28 记录声称 5/5 tab 接基类, 实测漏掉本 tab 与 page-package); IPC 订阅/命令散用 `window.electronAPI` (7 处), 测试无法替换。
- 全 tab 零 view/controller 直接测试 (仅 model 有)。

## 决策

### 1. view = 组合根 + 7 个真子域模块 (不是转发墙)

按 UI 区域 (非原 mixin) 重分为 7 域: directory / testPlans / output / planEditor / scheduledPlans / report / portModal。

- 每个子 view 类持有**自己的元素缓存**与渲染接口; 控制器经 `view.<域>.<方法>` 直达;
- 组合根只保留跨域编排 (`updateUIForRunning`) 与跨域共享弹窗 (`showDeviceSelection`);
- **不做同名方法转发墙** —— 转发会把 60+ 方法原样搬回组合根, 深度为零 (对齐 ADR-0012 的「门面纯委托」反思与 codebase-design 原则: 组合根可内部编排, 但接口不复制子模块接口)。

### 2. 共享工具收敛 helpers.js

原实例方法 getIconHtml/escapeHtml + static formatDateTime/getScheduledPlanStatus → `views/helpers.js` 单一实现, 7 个子 view 直接 import; 元素查询统一进各自 `#cacheElements` (撤销方法体内散落的 `document.getElementById`)。

### 3. controller 接 BaseController + #ipc 接缝

- 模板方法 bindModelEvents/bindDomEvents/onReady; onModel(event, handler) 走基类; unbinds/unbindModel 双容器由 destroy 统一收口 (删除手写 init/destroy/getters);
- IPC 订阅与命令 (getDataPath/openPath/getSerialPorts) 全部经构造注入的 `#ipc` (默认 `window.electronAPI`) —— controller 测试注入 fake;
- 删除 view 死方法 `getSelectedTestTypes` (全仓零读者; model 侧已有同名实现)。

### 4. 测试面 (首个 view/controller 测试)

- `test_test_execution_view.js`: jsdom + 22 例 (组合根编排 / 目录 / 计划列表与类型 / 输出 / 计划弹窗表单 / 定时计划 / 报告 / 端口);
- `test_test_execution_controller.js`: 记录型 fake view + EventEmitter 语义 fake model + fake ipc, 9 例 (生命周期钩子 / 解绑收口 / IPC 转发与解绑 / model 事件→子域渲染)。

## 后果

- **正面**: 改单域不再通读 1577 行; 31 例新测试面; IPC 可注入; 控制器生命周期词汇与其余 tab 统一; 5/5 tab 真接基类。
- **负面 / 注意**: 新增 views/ 目录 8 文件; view 行为变更须补 `test_test_execution_view.js`; controller 调 view 必须走子域前缀, 无转发兜底。
- **改动文件**: `tabs/test-execution/view.js` (组合根 59 行) + `views/*` (8 新文件) + `controller.js` (988 → 969) + 两个新测试文件 + `AGENTS.md`。
