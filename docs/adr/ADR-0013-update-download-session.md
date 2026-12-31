# ADR-0013: 更新下载会话提取为 DownloadSession 深模块

- **状态**: 已接受 (2026-10-16)
- **领域**: 自动更新 / 下载生命周期
- **来源**: improve-codebase-architecture 候选 C1 (git 热点驱动: 近两月十余个修复/诊断提交集中在下载链路; ADR-0001 词汇已定但机制活在闭包里)

## 背景

`UpdateService.js` 的 `defaultDownloadStrategyFactory` (:288-444, 155 行) 把 HTTP 下载、进度节流、速度计算、取消态、写流、完整性校验、错误竞态全部塞进一个闭包; 取消旗 `_cancelled` 与活跃 abort controller 挂在**策略对象**上 (ADR-0001 实现补充的落位)。

后果 (locality / 测试性):

- ADR-0001 的唯一航标 (abort → cancelled) 无法直接断言: 测试只能整体替换 `downloadStrategyFactory` 或 mock `global.fetch` 走集成路径, 且有测试伸手私有字段 (`svc._downloadStrategy._cancelled = true`, test_update_service.js:1411)。
- 1s 速度节拍 / 百分比去重 / 完整性校验 / 超时无任何独立测试面 —— 恰是近期 bug 高发区 (双 toast / 速度字段 / 100% 隐藏速度 / 取消竞态, 十余个提交)。
- `setAllowInsecureSSL` 重建策略对象 → 在飞下载的 abort controller 被孤儿化 → 取消返回 `no_active` 但下载继续 (潜在竞态)。

## 决策

### 1. 深模块: DownloadSession, 每次下载一个会话

接口仅 `start(url, filePath, eventSender) → DownloadOutcome` + `cancel() → { cancelled | no_active }`;
进度去重 / 1s 速度节拍 / 取消归因 (先置旗再 abort) / 超时 / 完整性校验 / 写流清理全部内聚实现。
UpdateService 持 `_activeSession` 引用 (每次下载新建, 结算后 finally 清), `cancelDownload` 仅在有活跃会话时代理 (无会话 → 幂等 `no_active`)。

### 2. 接缝两面各一个 adapter

- `openStream(url, signal) → { totalLength, reader }`: 生产 = fetch 流 (`update/streamSource.js`, 含 undici dispatcher / GITHUB_TOKEN 头 / 非 2xx 抛错), 测试 = 脚本流 (chunk 序列 + 挂起/abort 模拟)。
- 文件系统复用既有 `fileSystem` factory —— 写流/删除自此不再裸用 `fs`。

### 3. 行为冻结 + 两处顺带修正

语义逐点保持 (1s 节拍 / 百分比去重 / 超时 abort → cancelled 不 reject / writer error 在 abort 后静默 / 完整性不符 unlink + reject)。顺带修正:

- `setAllowInsecureSSL` 重建流源不再影响在飞会话 (会话持自身 controller) —— 修「下载中切换后无法取消」竞态;
- 会话结算后 controller/定时器清引用 (原策略对象在失败后仍留 stale controller, 使后续取消误报 `cancelled` 而非 `no_active`)。

### 4. 词汇与注入面

`DownloadSession` 登记 CONTEXT.md (DownloadOutcome 的宿主)。`downloadStrategyFactory` → `downloadSessionFactory`、`_downloadStrategy` → `_activeSession` + `_streamSource` (生产零依赖, 测试 ~5 处随之更新)。

## 后果

- **正面**: 取消归因 / 进度 / 速度 / 完整性全部成为直接单测面 (test_download_session.js 14 例: 脚本流 + mock.timers, 不再 mock global.fetch / 伸手私有字段); ADR-0001 航标可锁; 顺带修两处竞态。
- **负面 / 注意**: 新增 `services/update/` 子目录 2 个文件; 下载语义改动须同时更新 test_download_session.js 与 test_update_service.js 两处测试面。
- **改动文件**: `services/update/DownloadSession.js` (新)、`services/update/streamSource.js` (新)、`UpdateService.js`、`tests/electron/test_download_session.js` (新)、`tests/electron/test_update_service.js`、`tests/electron/test_ipc_chain_consistency.js`。
