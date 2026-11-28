# CR-01～CR-12 复核补正与最终判定

- 日期：2026-11-28
- 触发：v1.1 代码审查任务书重新下达后，对既有 CR-01～CR-11 结果做独立复核
- 方法：两路并行工作流（62 + 12 个 agent），按“核对 → 反驳式复核 → 综合”三阶段；根因判定由怀疑论审查员与发布负责人双视角交叉
- 状态：**原 CR-11“预览版可签收”结论撤回，改为部分验证**；代码缺陷已修复并重跑回归，但完整对局 GUI、小屏/DPI 与 U01 样张仍未验证，不申请放行上线

## 1. 复核结论摘要

原 CR 文档中的源码修复与日志大体可核对（EXE、截图、bun/go/npm 计数一致），但存在 13 项确认差异。其中 12 项代码/文档缺陷或流程缺口已在本次补正，1 项需具名责任人与真机证据后续完成。

| 项 | 原结论 | 复核结果 | 处置 |
|---|---|---|---|
| CR-06 `session-replaced` | 账号级终止，清登录身份 | 实为座位/观众连接被替换，服务端未删登录会话；旧标签会被误登出 | 已改为座位级；测试与文档补正 |
| CR-08 复盘对齐 | 已按 `frameIndex` 对齐 | 服务端 `replay.frames` 只有 `{time,state}`，端到端评分、高亮、跳转全失效 | 服务端写帧元数据 + 桌面端归一化旧棋谱；补端到端测试 |
| CR-11 嵌入前端 | F1 修好旧页面 | 短路 Express 时丢失 CSP 等全部安全头 | adapter 复制安全头；Go 集成测试断言 |
| CR-02/03 生命周期 | 迟到结果不改停止状态 | `finishReady` 错误分支无 stopping/stopped 守卫 | 加守卫 + 新增 Go 测试 |
| CR-07 能力矩阵 | 覆盖阵型可用、求和权限已修 | 满槽位覆盖必被拒；求和漏满员；`machine_random` 翻转必被拒；非房主不能删自己阵型 | 能力拆分与条件修正，补 3 项测试 |
| CR-09 提及 | 已与服务端对齐 | 正则区分大小写且误认 `@所有人/@全体` | 大小写无关、移除全体提及；补测试 |
| CR-08 旧棋谱 | 顺序回退列为风险 | 插帧会静默错分且状态显示 ready | 新增告警并归一化状态为 `partial` |
| CR-05 事件世代 | `connectionId` 在 adapter 中拒绝旧事件 | 服务端事件不带该字段，真正保护在 `secure-events.js` | 文档补正（低） |
| CR-11 签收 | P0 全关、可签收 | 完整点击链、DPI/窄窗截图、U01 样张均未验证 | 签收结论降级为“部分验证” |
| CR-01～11 提交 | 已获授权本地提交，未 push | 四个逻辑阶段提交见第 5 节；候选 commit 与 EXE 可追溯 |
| CR-12 | 登记草案 | 无具名负责人 | **需用户指派**；预览版合约已登记 |

## 2. 本次修改与验证

### 2.1 代码修复

| 文件 | 修改 |
|---|---|
| `code/mygo-desktop/src/app.ts`、`app-state.ts`、`storage.ts`、`cr06-session.test.ts` | `session-replaced` 降为座位级终止，仅 `account-deleted` 清身份 |
| `code/siguo-junqi/server/server.js` | `emitRoom` 为每帧写 `frameIndex`/`moveNumber`；进行中复盘投影保留这两个字段 |
| `code/siguo-junqi/bots/engine/replay-analysis.js` | 旧棋谱缺 `frameIndex` 且含非走子帧时产生明确告警 |
| `code/mygo-desktop/src/u08-replay-model.ts`、`adapters/node.ts`、`replay-view.ts`、`cr08-analysis.test.ts` | 新增 `normalizeReplay`；评分按 ply 优先对齐；高亮/跳转按 ply；旧棋谱告警转 `partial` |
| `code/mygo-desktop/internal/launcher/adapter.cjs`、`internal/launcher/cr11_frontend_test.go` | 短路响应复制服务端五项安全头并加断言 |
| `code/mygo-desktop/internal/launcher/launcher.go`、`launcher_test.go` | `finishReady` 拒绝 stopping/stopped 下的迟到成功与失败 |
| `code/mygo-desktop/src/capabilities.ts`、`u05-model.ts`、`cr07-game-ui.test.ts` | `saveLayout`/`loadLayout`/`deleteLayout` 拆分；求和要求满员；翻转排除两种随机模式 |
| `code/mygo-desktop/src/u07-chat-model.ts`、`cr09-chat.test.ts`、`u07-chat.test.ts` | 提及大小写无关且不再误报全体提及 |

### 2.2 验证结果（同一工作区候选）

| 命令 | 结果 |
|---|---|
| `bun run typecheck` | 通过；日志 `results/derived/mygo-review-final-typecheck.log` |
| `bun test src` | **74 通过 / 0 失败 / 416 断言**（原 70/395，新增 4 项）；日志 `results/derived/mygo-review-final-buntest.log` |
| `go test ./...` | 三组包全部通过；日志 `results/derived/mygo-review-final-gotest.log` |
| 服务端定向 `node --test`（replay-analysis / replay-correctness / analysis-permission / analysis / multiplayer / room-restart） | **16/16 通过**；日志 `results/derived/mygo-review-final-targeted.log` |
| `npm test`（全量） | **134 tests / 130 pass / 4 fail**，失败名仍为冻结的四项；日志 `results/derived/mygo-review-final-npmtest.log`（新增 1 项旧棋谱告警测试） |
| `bun run generate` | binding 未变化，仍为 `2d15226e…` |
| `bun run build:web` + `bun run build -skip-installer` | 通过；日志 `results/derived/mygo-review-final-buildweb.log`、`mygo-review-final-mygo-build.log`；新 EXE sha256 `cc49f1f8453795e0e06ef6d0a640477f9fd61213ad97371df184ccb7671726f7` |

旧 EXE `d37b5b45…`、`5586ac81…` 均为阶段快照；当前最终候选为 `cc49f1f8…`。CR-02～CR-11 文档中的历史哈希仅代表各阶段快照。

## 3. 未验证与待授权事项

### 3.1 真机未验证（不得写成通过）

- GUI-03 二人局、GUI-04 四人 BOT 联盟局的完整点击链（登录→建房→落座→布阵→走棋→观战→终局→复盘导出）。
- 390×844 与 125%/150% DPI 截图、浅色主题与英文长标签样张。
- U01 视觉样张（四方向棋盘、布阵、观战、结算、复盘）仍未补齐；`research/mygo-u01-result.md` 明确“暂不签收，未授权不得回写完成”。
- 新 EXE 的安全头尚未在真机 HTTP 响应上复验（Go 集成测试已覆盖）。

### 3.2 需要用户决定

- **提交**：已获用户授权并在本地按逻辑阶段提交（见第 5 节）；未 push。
- **CR-12 具名负责人**：`research/mygo-review-cr12-followup.md` 目前只有角色占位，需用户指派 Go 协议、存档迁移、BOT 运行时、Go 推理、安装签名五个模块的具名责任人。
- **上线授权**：预览版目前只完成部分验证，不等于签收，更不等于上线；Go 正式版 U09–U11 未完成。

## 4. 放行判定

按 v1.1 任务书“阻止放行的条件”逐项核对：

| 条件 | 当前判定 |
|---|---|
| 暗棋或私有数据越权 | 未发现新增越权；服务端投影与报告白名单保持 |
| 基线无法复现 | 可复现：HEAD `9573310` + 工作区候选 + 冻结失败名集合 |
| 错误实例被判就绪 | 已修迟到状态覆盖；身份令牌/pid/port 校验保持 |
| 核心会话无法恢复或清理 | 已修 `session-replaced` 误登出；真机路径未验证 |
| 正常退出后数据丢失 | CR-03 集成测试覆盖账号 flush；真机关窗重启未在本轮重跑 |
| 生产 EXE 核心路径失败 | 大厅首屏与关窗有历史证据；完整对局路径**未验证** |
| 候选新增回归 | `npm test` 失败名不变；bun/go 全绿 |
| 复盘评分对应错误着法 | 已修端到端帧元数据与旧格式兼容 |

**结论**：代码层面的阻断项已关闭，但“完整 GUI 核心路径未验证”仍使完整签收条件不成立。当前只能签“部分验证”：首屏、连接、关窗、自动化回归通过；二人/四人联盟对局、小屏/DPI、U01 样张为未验证。若要转为正式签收，须补第 3.1 节真机证据，并按第 5 节的候选 commit 与 EXE 映射执行干净目录重建复核。

## 5. 提交与构建映射

| 提交 | 内容 |
|---|---|
| `6bae8c9` | 研究基线、U01～U08 与 CR-01～CR-10 文档 |
| `20c2d63` | Go 启动器、同源前端嵌入、构建配置与安全头修复 |
| `edfa13f` | 桌面前端与会话、复盘、能力、提及回归 |
| `0e57f1a` | 服务端复盘帧元数据与告警 |

- **候选代码 commit：`0e57f1a`**（EXE 构建时的 HEAD；后续只追加文档，未改代码）。
- **候选 EXE**：`code/mygo-desktop/build/windows-amd64/siguo-junqi-desktop.exe`，sha256 `cc49f1f8453795e0e06ef6d0a640477f9fd61213ad97371df184ccb7671726f7`，构建命令 `bun run build:web && bun run build -skip-installer`，日志 `results/derived/mygo-review-final-buildweb.log`、`mygo-review-final-mygo-build.log`。
- 构建产物与运行数据被忽略，不进入提交；干净 checkout 需按锁文件重新安装依赖后构建。
- 尚未 push，也未进行干净目录重建比哈希；该项仍属未验证。
