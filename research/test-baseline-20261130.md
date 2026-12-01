# 当前树测试基线（2026-11-30）

- 范围：工作根目录 `D:/4-player-junqi` 的当前树。开头数字与表格保留修复前的登记原貌；
  本文后半部分的“修复后复核”小节记录解除冻结后的实际复跑与代码变更。
- 数字来源：本轮审查计划给出的 2026-11-30 当前树基线 `140 tests / 136 pass / 4 fail`；
  F-docs-python-ci 组受并行 agent 端口冲突约束，未重跑会启动固定端口服务器的全量 `npm test`，
  因此此处按已登记基线抄录，不声称本组独立复现。
- 历史对照：`results/derived/mygo-review-cr11-npmtest-final.log` 为 133/129/4，
  `results/derived/mygo-review-final-npmtest.log` 为 134/130/4；增长来自新增用例，
  冻结失败名集合未变。根因详见 `research/mygo-review-test-failure-triage.md`。

## 修复后复核（2026-11-30，本节取代上文的“当前树”口径）

- 实际复跑命令：`cd code/siguo-junqi && npm test` → **148 tests / 148 pass / 0 fail**（退出码 0）。
- 四项冻结失败已按 `research/mygo-review-test-failure-triage.md:59` 起的新登记逐项修复：
  - `admin-chat2512`：测试 DOM 桩补 `dataset`，点击目标改为包装节点内的 button。
  - `auto-draw`：修正 `stop()` 对 SIGTERM 退出码的判断、按目标 ply 等待 room-state、
    等待防抖存档反映最新状态后再关停；服务端 `emitRoom` 恢复落盘排程，`debouncedWriter.flush`
    用 generation 等待写入中的新修订；`resetRoomsOnce` 对已有合法房间存档只写 marker 不清空。
  - `features-233`：交战造成伤亡后 `canUndo` 应为 false，测试改为断言 undo 被拒。
  - `features-245`：`rating=-100` 应按 0～8000 校验返回 400，测试改为断言 400。
- 另修复启动归一化早于变更检测导致 `ratingHistory` 不落盘的问题（`server/server.js`）。

## 原冻结的四个失败名（历史记录）

| 失败名 | 修复前表现 | 处理 |
|---|---|---|
| `test/admin-chat2512.test.js:30` | DOM 桩缺 `dataset`，`renderMutedUsers` 抛 TypeError | 冻结，不刷绿 |
| `test/auto-draw.test.js:26` | `room-state` 等待超时（首因订正见下） | 冻结，不刷绿 |
| `test/features-233.test.js:20` | 交战后断言 `canUndo=true`，实际 false | 冻结，不刷绿 |
| `test/features-245.test.js:10` | `rating=-100` 期望回填，服务端 400 返回 undefined | 冻结，不刷绿 |

`auto-draw` 首因订正：`server/server.js` 在模块初始化时同步调用 `resetRoomsOnce`，
会把测试夹具刚写入的 `rooms.json` 用空存档覆盖；因此超时首因不是走子/和棋判定，
而是夹具写入时机与一次性清理冲突（详见 `research/mygo-review-test-failure-triage.md:13`）。

## CI 口径

`.github/workflows/verify.yml` 的三个 job 分别运行：

1. `code/mygo-desktop`：`bun install --frozen-lockfile` + `bun run typecheck` + `bun test src`
   （历史证据 `results/derived/mygo-review-final-buntest.log`：74 pass / 0 fail）。
2. `code/mygo-desktop`：`go test ./...` + `gofmt -l .` 非空即失败
   （历史证据 `results/derived/mygo-review-final-gotest.log`：全绿）。
3. `code/siguo-junqi`：`npm ci` + `npm test`。修复前该 job 按冻结失败应为红色；
   修复后应全绿（148/148/0），不得用 `continue-on-error` 或 `|| true` 掩盖真实失败。
