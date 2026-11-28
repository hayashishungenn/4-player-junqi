# CR-04 执行结果：暗棋、观战与报告权限

- 任务编号：CR-04（P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr03-result.md`；候选 EXE 仍为 `cf7de5b9…`，本轮只新增 UI 边界测试，不改生产代码
- 状态：**审查与定向验证通过，可进入 CR-05**；预览版仍受 CR-05、CR-06、CR-11 阻塞。未提交、未推送、未切换线上服务。

## 1. 服务端口径（只读审查）

| 位置 | 行为 |
|---|---|
| `code/siguo-junqi/server/server.js:1124-1193` | `serializeRoom` 中 `type = (botDebug || adminReveal || (!spectator && (revealAll || piece.owner === viewer?.seat || piece.revealed))) ? piece.type : null`。普通玩家只看己方与已公开子；盟友未公开棋子无豁免；普通观战者全为 `null`；管理员明牌观战需显式 `revealAll`。终局 `phase === "finished"` 会全部公开，因此暗棋断言只在 `playing` 阶段成立。 |
| `server.js:595-619` | `/api/rooms/:code/replay`：进行中仅允许入场者/观战者读取投影帧，未知兵种一律 `type=null`；终局完整棋谱只对参与者或管理员附带 `chat`。 |
| `server.js:624-654` | `/api/rooms/:code/analysis`：必须登录；房间存在时沿用 `canEnter`，房间关闭后只认报告中持久化的 `access.allowedUsers`；猜房间码不能越权。 |
| `server.js:655-697` | 发起分析要求房间存在、启用棋谱、终局、有权限；写盘时保存参与者白名单。 |
| `server.js:2198-2206` | 退出时 flush 所有存档，与 CR-03 一致。 |

前端对应实现：`src/u06-board-model.ts:77-89` 把 `type=null` 渲染为“暗棋”，`ariaLabel` 不含真实兵种，标记只作为本地猜测；`src/board-view.ts:115-137` 不绘制隐藏棋子的兵种文本；`src/app.ts:116-123` 在会话变更、终局、登出或断连时清空复盘与分析缓存；`src/adapters/node.ts:348-358` 每次请求直接走 `/api`，不本地缓存越权响应。

## 2. 新增桌面测试

新增 `src/cr04-boundary.test.ts`（3 项），覆盖：

1. 联盟房中未公开的盟友棋子：DTO 中 `type=null`，视图标签为“暗棋”，`ariaLabel` 不含真实兵种，本地标记不覆盖真实标签，且允许标记。
2. 观战视角：`viewerSeat=null` 时所有棋子为暗棋，己方归属不构成豁免。
3. 进行中复盘：帧内棋子经同一投影后不携带真实兵种。

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `node --test --test-concurrency=1 test/multiplayer.test.js test/replay-analysis.test.js test/replay-correctness.test.js test/analysis-permission.test.js test/bot-api.test.js` | 11/11 通过；含暗棋隔离、历史视角分离、分析报告权限、BOT 暗棋 | `mygo-review-cr04-targeted.log` `9b1808e3a7e43bb83315d9c08a4c9f756d82d2338bf81c1011e8167fa6042426` |
| `node --test --test-concurrency=1 test/admin.test.js` | 2/2 通过；含管理员明牌观战 | `mygo-review-cr04-admin.log` `31d32a9f1194cb83e546b9c7c038b2c281c2d96eb8c2ce7fcd221c4848c730e3` |
| `bun test src` | 44 通过 / 0 失败，262 断言（原 41 + CR-04 3） | `mygo-review-cr04-buntest.log` `42edcf94fb1ed8d2fdeb3bd827eec291bb5f2703515861287b647a950ea55747` |
| `bun run typecheck` | 通过 | `mygo-review-cr04-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |

新增文件哈希：`src/cr04-boundary.test.ts` = `48eb4ab19afa34e34b2be3cd931d24ccecf34711634ed7d7910e576bc4f3de57`。

`git diff --check` 与 `git diff -- results/` 均为空；未改测试断言，未改生产源码，未重建 EXE。

## 4. 剩余风险

- 本轮未做双账号真机 WebView 截图；服务端双账号断言由 `multiplayer.test.js` 覆盖，桌面端投影由 Bun 测试覆盖，真机证据留 CR-11。
- 终局 `revealAll` 是业务设计，不能用终局截图证明暗棋边界；本轮所有暗棋断言均限定在 `playing` 或投影帧。
- 管理员明牌观战是显式授权动作；未审查 UI 是否对普通用户隐藏该开关以外的服务端入口，留 CR-06 会话终止路径一并复核。
- 未提交、未推送。

## 5. 结论

CR-04 的服务端权限口径、桌面端暗棋投影与分析报告越权保护均有测试证据，**可进入 CR-05（同源通信与 MyGo binding）**。
