# CR-08 执行结果：复盘评分对齐（P1）

- 任务编号：CR-08（P1）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr07-result.md`
- 状态：**已修正并验证，可进入 CR-09**。未提交、未推送、未切换线上服务。

## 1. 审查发现与修正

| 编号 | 问题 | 修正 |
|---|---|---|
| CR-08-F1 | 服务端分析报告的 `moves` 只有 `ply`，没有 `frameIndex`；桌面 DTO 按 `frameIndex` 对齐，遇到非走子帧无法精确定位 | `code/siguo-junqi/bots/engine/replay-analysis.js` 在三类 move 记录、`curve` 与 `blunders` 中补写 `frameIndex`（沿用已有的 `log.frameIndex` 优先、顺序回退逻辑） |
| CR-08-F2 | 服务端报告形状是 `{analysis:{actual,best,scoreLoss,errorClass,...}, truth, perspective}`，桌面 UI 期望扁平 `{score,bestScore,loss,status,move}`；`NodeAdapter.requestAnalysis` 直接透传，导致评分/曲线/失误面板读不到字段 | `src/u08-replay-model.ts` 新增 `normalizeAnalysisReport`；`src/adapters/node.ts:requestAnalysis` 统一归一化后再交给视图 |
| CR-08-F3 | `summary.analyzedMoves` 在服务端不存在，UI 汇总会缺失 | 归一化时按 `errorClass !== "unanalyzed"` 计算 `analyzedMoves`，并保留 `totalMoves` |

归一化保持暗棋边界：只读取分析字段，不把 `truth` 中的真实兵种带入桌面 DTO；报告状态按 `warnings` 中“预算耗尽”标为 `partial`，其余按是否有着法标为 `ready/missing`。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `code/siguo-junqi/bots/engine/replay-analysis.js` | `7865c71c72be5b20dd00b19bc83b7680d8d1d9bdcab720f468f36da77be2d6b9` |
| `src/u08-replay-model.ts` | `3f18adb954ef4d57aad7778b218bd96eb0c6ac861e68e4f27381ee679340e220` |
| `src/adapters/node.ts` | `ff750c326ee1d736f3e55cdb394bba61fa26ffb27ee3569f8931c1cd1fb10203` |
| `src/cr08-analysis.test.ts`（新增） | `a5eaf144d9e8e8a73360c176d2f001fc3319ae5334aa82e5faba817f7c73548b` |

服务端 diff 仅 5 行新增字段（`git diff --numstat` 5/5），未改断言、未改评分算法。

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `node results/derived/cr08-frameindex-probe.mjs` | 报告 `moves[0].frameIndex=0`、`curve[0].frameIndex=0` | `mygo-review-cr08-frameindex-probe.log` `122838dd802cd3bad2481428904b0c37335e6a8a20c646541d76c9e43bef8f93` |
| `node --test --test-concurrency=1 test/replay-analysis.test.js test/replay-correctness.test.js` | 8/8 通过 | `mygo-review-cr08-targeted.log` `39873c9bcaee7976ed35a79ea58d597d4481bbaf5badef520f99f03dfb40b75d` |
| `bun test src` | 59 通过 / 0 失败，351 断言（原 56 + CR-08 3） | `mygo-review-cr08-buntest.log` `ea5dff168324e1c15c6040208739721735a35c3e094a612e825b4e687bff995d` |
| `bun run typecheck` | 通过 | `mygo-review-cr08-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `cd code/siguo-junqi && npm test` | 133 / 129 / 4，失败名仍为冻结的四个 | `mygo-review-cr08-npm-test.log` `5f8af78c1014cf2a4da8e36066214900ec378de97a0e60dd9da400a755146af2` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr08-mygo-build.log` `dcde8e3958365079e7a804f24dc57b60b0d3b3a4b13c53cc4261e87b0a0da71e` |

新增 Bun 测试覆盖：服务端形状 → DTO 映射、非走子帧按 `frameIndex` 对齐（不取 `index-1`）、曲线空洞、Node 适配器实际读取真实报告形状。

**候选 EXE 已更新**：sha256 `ca525f2f053fbe1985dbc5cbce083d02fb0b02d2351b11d833bbfca3f496ae7a`。后续 CR-09～CR-11 以此哈希为准。

`git diff --check` 无错误（仅提示该 JS 文件工作区为 LF、Git 下次写入会转 CRLF）；`git diff -- results/` 为空。

## 4. 剩余风险

- 真实棋谱逐手点击、关键失误跳转与曲线悬停仍需真机证据，留 CR-11。
- 旧版棋谱无 `log.frameIndex` 时仍回退到顺序映射 `i`，与既有服务端行为一致；本轮未改变该回退语义。
- 分析报告中 `truth` 字段仍含终局明棋事实；桌面归一化不读取它，但服务端报告文件本身未做脱敏，非本任务范围。
- 未提交、未推送。

## 5. 结论

CR-08 的评分字段形状与 `frameIndex` 对齐问题已修正，既有业务测试基线未新增失败，**可进入 CR-09（聊天图片通知）**。

## 5. 复核补正（2026-11-28）

复核发现原修正只在报告字段一侧生效：服务端 `replay.frames` 仍只产出 `{time,state}`，桌面 DTO 要求的 `frameIndex`/`moveNumber` 恒为 `undefined`，真实棋谱上分差不显示、分析行不高亮、关键失误跳转恒为 -1；旧棋谱的顺序回退还会在插帧时静默错分且显示 `ready`。

已修正：`server/server.js` 的 `emitRoom` 与进行中复盘投影写入 `frameIndex`/`moveNumber`；`replay-analysis.js` 对旧棋谱告警；桌面新增 `normalizeReplay` 兼容旧格式，按 ply 优先对齐评分、高亮与跳转，旧棋谱告警转 `partial`。`cr08-analysis.test.ts` 新增 2 项真实形状测试；服务端新增帧元数据与告警断言，`npm test` 失败名不变。最终复核数字见 `research/mygo-review-final-recheck.md`。
