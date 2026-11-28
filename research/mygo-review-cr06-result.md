# CR-06 执行结果：座位会话与终止路径

- 任务编号：CR-06（P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr05-result.md`
- 状态：**已修正并验证，可进入 CR-07**；预览版仍受 CR-11 阻塞。未提交、未推送、未切换线上服务。

## 1. 审查发现与修正

| 编号 | 问题 | 修正 |
|---|---|---|
| CR-06-F1 | `storage.applyTerminalToStorage` 把 `kicked` 与 `account-deleted` 同等处理，会误清登录令牌；而 `kicked`/`room-closed` 在服务端只是座位级终止 | `src/storage.ts` 新增 `clearSeatSession`；最终口径仅 `account-deleted` 清 identity，其余只清座位令牌（见第 6 节补正） |
| CR-06-F2 | `applyEvent` 的 `terminal` 分支不区分终止级别，踢出房间后仍保留账号，账号删除后又保留账号 | `src/app-state.ts` 按 `kind` 决定是否清空 `server.account`；所有终止都清 room/session/chat scope 与 client 本地选择 |
| CR-06-F3 | `writeSeatSession` 从未被调用，“继续对局”按钮在读不到座位令牌时不可用 | `src/app.ts` 订阅 `session` 事件：`token` 存在时写 sessionStorage，`token=null` 时撤销 |
| CR-06-F4 | `applyTerminalToStorage` 只在测试中出现，真实终止事件没有落盘清理 | `src/app.ts` 在 `terminal` 事件上调用它；账号级终止同时 `setAccount(null)`，避免 NodeAdapter 继续携带旧令牌 |

服务端事实（经复核补正）：`server.js:979,1033` 的 `account-deleted` 是账号级；`1231,1430` 的 `session-replaced` 只是座位/观众连接被替换，不删除登录会话；`1858` 的 `kicked`、`756,767,1879,1904` 的 `room-closed` 是座位/房间级。本轮只引用服务端，未修改。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `src/app.ts` | `93af909d813342e6f74783da08184ac211049b8e4a41b8e56e3aa461d58a9e09` |
| `src/app-state.ts` | `db102671e306693192be2cedbe81da48c896e5fee1ece638635aa763bde3e2d0` |
| `src/storage.ts` | `dd8c5bb83401c19ae5efaaafd09c85ec05eb37cf0206f129f2699cc6e6d90a64` |
| `src/cr06-session.test.ts`（新增） | `cb4bfe7bb5a87d9c654350e352db82ff6a20adacd1156e4d49e7a527ea8b1bcf` |

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `bun test src` | 52 通过 / 0 失败，307 断言（原 49 + CR-06 3） | `mygo-review-cr06-buntest.log` `c209b6330c77738c88912cdd23f5489d86905316d454e3095556aa5b0bb61686` |
| `bun run typecheck` | 通过 | `mygo-review-cr06-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `go test ./...` | 通过（缓存） | `mygo-review-cr06-gotest.log` `dcbad7e57494f172dd2f647fa460b2ba96a004723c11281b4e6cf6b298550ed3` |
| `bun run build:web` | 通过，58.88 kB JS / 7.70 kB CSS | `mygo-review-cr06-buildweb.log` `c87d666ecc02d25732d64cb732fabbbd1b85ed1c6d8e7183e56af71a77aed2d1` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr06-mygo-build.log` `f7e85e6b8f03dc04220ef1781ac294533a5832c0564d0f83b66e351f103c1de0` |

**候选 EXE 已更新**：`code/mygo-desktop/build/windows-amd64/siguo-junqi-desktop.exe` sha256 `e54de18e89b34bed2a980babb0904e315fb7cf14b319215ee9c045725c765903`。CR-02～CR-05 文档中的 `cf7de5b9…` 是各阶段当时的冻结值；本轮因生产前端代码修正而重建，后续 CR-07～CR-11 以此哈希为准。

`git diff --check` 与 `git diff -- results/` 均为空。

## 4. 剩余风险

- 本轮只做逻辑与静态装配验证；真实 WebView 中“被踢后继续对局按钮消失/重载后不复用旧座位令牌”留 CR-11。
- `session` 事件来自服务端权威快照；若服务端把 `token=null` 发给已入座玩家，前端会撤销本地座位令牌，这是保守行为，需真机确认服务端事件时序。
- 未提交、未推送。

## 5. 结论

CR-06 的账号级/座位级终止分流、座位令牌持久化与前端清理已修正并有测试证据，**可进入 CR-07（对局 UI 与棋盘，P1）**。P0 项已全部有结论，但预览版仍需 CR-11 的最终候选构建与签收。

## 6. 复核补正（2026-11-28）

独立复核发现第 1 节对 `session-replaced` 的定性错误：`server.js:1229-1234`、`1425-1434` 只是把旧 socket 替换为新连接，不删除登录会话；`test/multiplayer.test.js` 的“重复进入/重复观战”也只期待该提示。按原结论清除 `junqi-auth` 会让旧标签在正常重连时被误登出。

已修正：`storage.applyTerminalToStorage`、`app-state.applyEvent` 与 `app.ts` 均只对 `account-deleted` 清身份；`session-replaced` 只清座位令牌与房间状态。`cr06-session.test.ts` 已更新并新增断言，`bun test src` 74/0 通过。详见 `research/mygo-review-final-recheck.md`。
