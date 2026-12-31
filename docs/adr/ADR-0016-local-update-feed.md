# ADR-0016: dev-only 本地更新源（update feed）双开关门控

- **状态**: 已接受 (2026-10-16)
- **领域**: 自动更新 / 开发工具链
- **来源**: 用户反馈「更新链路验证需要打包两个版本并发布到 GitHub，太麻烦」

## 背景

更新链路（检查更新 → 下载 → 进度/速度 → 取消 → SHA 校验 → 安装）的端到端验证原先依赖：
① 打包"当前版本"，② 打包"更高版本"，③ 两者都发 GitHub Release，④ 安装①并更新到②。
一轮修复要往复两次打包 + 两次发布，反馈环路过长（近期十余个修复提交都在此链路）。

## 决策

在 `UpdateService` 引入环境变量 `XKAT_UPDATE_FEED`（指向本地 mock 更新源，配套
`scripts/update-feed-server.js`）：命中时 **检查更新请求改打 `${feed}/releases`，且下载 URL 信任面
额外放行 feed 同源**；SHA 校验 / 完整性校验 / 安全闭环全部保留（feed 会按
`parseSha256FromBody` 约定在 Release body 注入真实 SHA256）。

### 安全门控（双开关）

| 运行形态 | 行为 |
|---|---|
| `app.isPackaged === false`（开发模式） | 设置 `XKAT_UPDATE_FEED` 即生效 |
| 打包产物 | **默认完全忽略**；需同时设置 `XKAT_UPDATE_FEED_ALLOW_PACKAGED=1` 才生效 |

- 生效时 `console.warn` 播报（含当前形态），便于日志审计。
- 发布给用户的机器不带这两个环境变量 → 行为与现状完全一致。
- 威胁模型：绕过需要"能设置本机环境变量 + 用户点击安装"双前提，属本地社工面（与诱导用户手动运行 exe 同级），接受并记录。

## 后果

- **正面**: 更新链路反馈环从"两次打包 + 两次发布"降为"改代码重启 dev + 起本地 feed"；
  可参数化复现 慢速（速度显示/取消）、篡改（SHA 失败提示）、大/小包、任意版本号。
- **负面 / 注意**: `_isTrustedDownloadUrl` 由纯函数调用改为实例方法（纯函数本身不变，仍导出）；
  下载 URL 信任面新增一个来源，改动 `UpdateService.js` 时须回看 `_devFeedOrigin` 生命周期。
- **顺带修复**: 默认 install strategy 的 `spawn` 补 `error` 监听 —— 安装包损坏/非可执行时
  ChildProcess 'error' 事件无监听会抛未捕获异常（本地 feed 用占位 exe 时必触发）。
- **改动文件**: `services/UpdateService.js`、`scripts/update-feed-server.js`（新）、
  `tests/electron/test_update_feed.js`（新）、`electron/package.json`（`update:feed` 脚本）。
