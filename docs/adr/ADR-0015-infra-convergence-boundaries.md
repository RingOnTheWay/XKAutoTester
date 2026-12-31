# ADR-0015: 基础设施收敛边界 — 下拉定位合一 / spawn 样板部分收敛

- **状态**: 已接受 (2026-10-16)
- **领域**: 渲染层共享工具 / 主进程进程执行
- **来源**: 2026-10-16 架构审查候选 C3（渲染基础设施收敛）+ C6（spawn 样板收敛）；实施中对两候选做了**边界裁剪**，本 ADR 记录边界以防后续审查重复提议

## 背景

- C3 盘点: `positionDropdown` 4 份实现中, custom-select / test-case view / settings view 三份算法同源 (四分支视口决策), device-cascade-select 一份算法不同 (padding 80 / maxHeight 截断 / `--above` 类 / zIndex)。
- C6 盘点: `ProcessRunner` 已是统一接缝, 但 6+ 处手写中, 部分场景其语义表达不了 (见下)。

## 决策

### 1. 下拉定位: 三份同源实现合一, device-cascade-select 保持独立

- 新增 `core/utils/dropdownPosition.js`: 四分支算法单一实现, 差异参数化 (`measure: class|display`、`invisible: center|skip`、`resetTransform`、gap/threshold/minTopOffset/fallbackWidth)。
- custom-select / test-case view / settings view 三处改为薄委托; 新增 10 例 jsdom 单测 (原 3 份零测试)。
- **device-cascade-select._positionDropdown 不并入**: 其算法含底部 padding 预算与 maxHeight 截断, 参数化会把两套语义挤进一个接口 (浅而杂), 保持独立。

### 2. spawn 样板: push/pull 收敛到 ProcessRunner, 三类场景明确不收敛

- `FileTransferService` 的 upload push / download pull 双路径收敛到 `ProcessRunner` (`spawnFn` 注入面保持), 超时/累积/settled 单点维护; 超时哨兵文案与错误分类按原语义逐点映射 (13 例存量测试零改动通过)。
- **不收敛清单** (未来审查勿重复提议, 除非 ProcessRunner 先扩展相应语义):
  1. `_processTarAndCreateZip` 的 tar 命令: 需 `stdout.pipe(writeStream)` **二进制直通**; ProcessRunner 的文本累积会损坏 tar 数据。
  2. `ADBService.executeAdbCommand` / `_executeDeviceCommand`: 需**软截断保留尾部** (`MAX_ADB_OUTPUT_BYTES`, 非 maxBuffer 的 kill 语义) 与 **tcpip 流中命中即 kill** 的提前结算; ProcessRunner 无此两项能力。
  3. 长驻进程 (PythonTestService / JsonStdioTransport / ScrcpyService / 更新安装 detached) 属另一类生命周期, 本就不在收敛面。

## 后果

- **正面**: 下拉定位从 4 份降为 1+1 (独立那份有不同算法); push/pull 样板删除 ~90 行; 两个收敛点均有测试面。
- **负面 / 注意**: `positionDropdown` 行为变更需同步 3 个调用方 + `test_dropdown_position.js`; FileTransfer 语义映射集中在 push/pull 两段 (改 ProcessRunner 返回值约定需回看此二处)。
- **改动文件**: `core/utils/dropdownPosition.js` (新)、`ui/custom-select.js`、`tabs/test-case/view.js`、`tabs/settings/view.js`、`tests/electron/test_dropdown_position.js` (新)、`services/adb/FileTransferService.js`。
