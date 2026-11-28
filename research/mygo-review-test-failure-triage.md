# 冻结的全量失败根因登记（CR-01 补充）

- 日期：2026-11-28
- 范围：`code/siguo-junqi` 全量 `npm test` 的 4 项冻结失败
- 口径：沿用 `research/acceptance-criteria.md:62` 与 CR-01 冻结的失败名集合；本轮只登记根因与覆盖缺口，**不改断言、不改产品代码、不重定基线**。
- 证据：`results/derived/mygo-review-cr11-npmtest-final.log`（133 tests / 129 pass / 4 fail，退出码 1）

## 1. 四项根因

| 失败名 | 根因（具体到语句） | 性质 | 放行门槛 |
|---|---|---|---|
| `test/admin-chat2512.test.js:30` | 测试自带极简 DOM 桩 `Element` 只有 `attributes={}`，无 `dataset`。第 34 行调用 `renderMutedUsers` 时，`public/chat-controls.js:15` 的 `link.dataset.username = username` 抛 `TypeError`。此外第 34 行点击的是 `span.muted-user` 包装节点，而 `onclick` 绑在其内部 button 上，补 `dataset` 后还会暴露第二处错配。 | 测试桩与生产 DOM 契约不一致；同仓 `test/emoji-picker.test.js:3` 的桩含 `dataset={}` | 不阻断 |
| `test/auto-draw.test.js:26` | 测试在 `:27` 新建临时目录、`:40` 先写 `rooms.json` 夹具、`:41` 才启动服务；但 `server/server.js:183` 在模块初始化时同步调用 `resetRoomsOnce`，`server/room-archive.js:12-20` 因新目录无 `rooms.json.reset-2.5.11` 标记而把主备存档覆盖为空。房间不存在时 join-room 只回 `game-error`，测试等待的 `room-state` 5 秒超时。 | 测试夹具写入时机与一次性清理冲突；属确定性搭建缺陷 | 不阻断 |
| `test/features-233.test.js:20` | 测试 `:67-74` 特意选择一次会造成伤亡的攻击走子，却在 `:75` 断言 `canUndo=true`。`server/server.js:1588` 在 `emitRoom` 前清空 `room.undo`，`canUndo` 随即返回 false。该行为与 `README.md:172`、`RULES.md:81` 一致，`test/undo2510.test.js` 也断言伤亡后不可撤回。 | 测试期望与产品规则冲突；服务端行为正确 | 不阻断 |
| `test/features-245.test.js:10` | 测试 `:25` 以 `rating=-100` PATCH 并期待回填 `-100`；`server/server.js:924-928` 对负值唯一返回 400 `{error:...}`，无 `rating` 字段，故实际为 `undefined`。`normalizeAccount` 与管理页输入框均以 0 为下界，同测试 `:26` 也断言 8001 返回 400。 | 测试断言与评分下界契约不一致 | 不阻断 |

## 2. 复核结论

每项根因均经“怀疑论审查员”与“发布负责人”两个独立视角复核，判定一致：均不触及暗棋越权、会话恢复/清理、正常退出写盘、同源通信、复盘评分对齐与核心对局路径，不是候选版本引入的回归。四项失败不是产品缺陷，不应通过改服务端代码“刷绿”。

## 3. 覆盖缺口（必须如实保留）

- `admin-chat2512`：复制原文断言在失败点之前已通过；禁言控件的自动化回归缺失。
- `auto-draw`：真实走子边界、胜负优先和棋、撤回与重启计数（用例 `:51-65`）未执行。
- `features-233`：交战后撤回与恢复断言（`:76-77`）未执行。
- `features-245`：封禁/禁言、离房 ack、BOT 16 步无吃子和棋（`:27-55`）未执行；BOT 自动和棋不能仅凭该用例宣称已验证。

这些能力需由其他定向测试或真机证据覆盖，不能把本轮 `npm test` 当作它们的通过证明。

## 4. 后续修复建议（需另行解除冻结后执行）

| 失败名 | 最小修改 | 注意 |
|---|---|---|
| `admin-chat2512` | 测试桩补 `this.dataset={}`；点击目标改为包装节点内的 button | 仅改测试文件；修好后失败名集合变化须显式登记 |
| `auto-draw` | 夹具写入前补写 `rooms.json.reset-2.5.11` 内容为 `done` | 不要改 `resetRoomsOnce` 语义 |
| `features-233` | 断言改为伤亡后 `canUndo=false` 且 undo-move 被拒 | 不得删除 `server.js:1588` |
| `features-245` | 循环值 `-100` 改为合法下界 `0`，可追加负值返回 400 的断言 | 不改服务端评分口径 |

任一修复都应单独成笔、可独立回滚，并在修复后重跑全量、按新失败名集合重新登记基线。

## 5. 偶发第五失败（测试债，非本轮阻断）

复核期间一次三轮连续的 `npm test` 中，前两轮各多出一项失败：`analysis-calibration.test.js:45`（同种子重复分析不完全一致）与 `eval-harness.test.js:72`。独立复跑这两个文件均通过，本轮补正后的两次全量运行也均为冻结的 4 项，未能稳定复现。

疑似根因：`bots/engine/analysis.js` 用 `Date.now()` 墙钟预算限制采样，而 `test/analysis-calibration.test.js:45-50` 在剥离 `elapsedMs` 后断言逐字段相等；机器负载变化可能改变采样数。处理建议：单独登记为测试稳定性问题，改用确定性预算/样本数注入，不在本轮修改断言或重定基线。
