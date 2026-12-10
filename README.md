# 四国军棋 AI 陪练与复盘系统

日期：2026-11-19。主工程固定为 MIT 许可的 `BitByBitG/siguo-junqi`（v2.12.2），在其现有架构上做最小必要修改。本仓库同时包含研究档案与可运行代码：`code/siguo-junqi/` 为随本仓库交付的主工程快照（保留 MIT 许可与署名，已排除依赖目录、模型权重与账号数据）；本地开发目录为 `workspace/siguo-junqi`（独立 git）。运行方式见 `code/siguo-junqi/README.md`。

## 实现内容

| 阶段 | 内容 | 状态 |
|---|---|---|
| 环境 / P0 基线 | 定位 Just Xiangqi（AppID 2248180），克隆四仓库，跑通主工程测试与启动 | 完成 |
| 逆向 P0-R | Just Xiangqi 包结构、AI 三路、难度、棋谱、复盘、UI 动态验证（12 场景中 11 项实机） | 完成 |
| 阶段二 | 四仓库逐行源码审查（含许可证与法律边界）、技术整合方案 | 完成 |
| P1 四国暗棋 | 暗棋 / 对家结盟 / 自动与手动布阵 / 四方轮流 / 胜负判定 | 已具备 + 端到端验证 |
| P2 AI 增强 | 暗棋采样、弧一致性推断、联盟搜索、工兵/军旗战术 + 5 档难度 | 完成增强 |
| P3 逐手评分 | 统一暗棋视角与采样条件的最佳着法、候选评分、分差、错误等级、深度、采样数、风险解释 | 新增完成 |
| P4 完整复盘 | 评分曲线、关键失误、各档统计、整局报告、明棋/暗棋视角分离；新增自动播放、分析持久化 | 新增完成 |
| P5 自我对弈 | GNN 自我对弈 CLI + 联盟模式；CPU 实跑 6 局联盟对局、训练记录/棋力统计 | 已执行（CPU） |
| P6 界面/API | 分析 API、复盘 UI、AI 提示、训练记录、当前步评分 | 新增完成 |

## 关键文件

逆向与档案：
- `reverse-engineering/README.md`、`reverse-engineering/DELIVERABLES.md`、`reverse-engineering/game-01/report/`（12 份）、`reverse-engineering/comparison/recommendations.md`
- `research/repo-analysis/`：四份源码分析报告 + `integration-plan.md`
- `research/ai-algorithm.md`：AI 算法说明；`research/evaluation-report.md`：测试与棋力评测；`research/training-report.md`：自我对弈训练执行报告
- `research/next-phase-task-book.md`：下一阶段任务书（验收契约与证据目录，草案）
- `research/p0-baseline.md`：基线与既有失败测试
- `research/test-baseline-20261130.md`：2026-11-30 测试基线与修复后复核
- `research/mygo-review-test-failure-triage.md`：四项冻结失败的根因与解除冻结记录
- `research/mygo-review-diff-fixes-20261130.md`：当前 diff 高深度审查的修复与未修项登记

主工程新增/修改（仓库内 `code/siguo-junqi/`，本地开发目录 `workspace/siguo-junqi`）：
- `bots/engine/analysis.js`：逐手评分引擎（P3）
- `bots/engine/replay-analysis.js`：复盘分析器（P4）
- `bots/engine/difficulty.js`：多档难度（P2）
- `scripts/analyze-replay.js`：复盘分析 CLI
- `server/server.js`：新增 `GET/POST /api/rooms/:code/analysis`、`POST /api/rooms/:code/hint`（P6）
- `public/app.js`：复盘弹窗分析 UI + 自动播放、AI 提示按钮（P6）
- `neural-bot/self_play.py`：`--record` 训练记录（P5/P6）
- `test/analysis.test.js`、`test/replay-analysis.test.js`、`test/difficulty.test.js`、`test/alliance-e2e.test.js`（1 真人 + 3 AI 端到端）；`test/features-240.test.js` 追加集成断言

## 验证结果

- 主工程测试：`npm test` → **148 项 / 148 通过 / 0 失败**（历史基线为 114/110/4，4 项既有失败已按真实契约修复，详见 `research/test-baseline-20261130.md` 与 `research/mygo-review-test-failure-triage.md`）。
- 桌面端验证：`code/mygo-desktop` 的 `bun run typecheck` 与 `bun test src` 通过（88 pass / 0 fail），`go test ./...` 与 `gofmt -l .` 均通过。
- 新模块测试：逐手评分 4 项、复盘 5 项、难度 3 项、加密通道 API 集成断言 1 项、1 真人 + 3 AI 联盟端到端 1 项，全部通过。
- 服务器启动：`PORT=3199 node server/server.js` → HTTP 200（47,340 bytes）；新 API 经加密客户端验证返回 200 与正确结构。
- 自我对弈：CPU 实跑 6 局联盟对局（全和棋，平均 loss -0.769343），训练记录与汇总产出，权重未入库。
- 棋力 smoke：两批共 16 局（已决 10 局 B 6:4 A），**仅为早期小样、非当前基线**；当前基线为 5 候选 × 300 局/候选配对复评（W/N=19.7%–39.3%，当前最终 iter400=118/300=39.3%），见 `results/derived/tournament_300.jsonl` 与 `results/derived/summary_300.json`；20–25% 仅为 100 局历史快照。
- 复盘 CLI 端到端：`node scripts/analyze-replay.js <replay.json> --budget-ms 400 --mode ffa` 成功输出报告与整局摘要。
- 1 真人 + 3 AI 联盟端到端：`seatsSeen=[north,east,south,west]`，12 步，15 帧 / 30 条棋谱日志（见评测报告）。
- 本地自我对弈环境：`self_play_env.mjs` 的 `reset(mode=alliance)` / `state` / `board` 正常。

## Commit Hash

外层档案仓库：
- `160bfca` 阶段二：四仓库深度源码分析报告与技术整合方案
- `863cc2f` 修订 P0 基线：UnityPlayer 分析重试被中断
- `b01e9d4` 最终交付：AI 算法说明、测试与棋力评测报告、交付总览
- `e2df825` 补充 UnityPlayer.dll 的 REA/Ghidra 超时证据
- （本轮文档更新随本阶段提交）

主工程仓库 `workspace/siguo-junqi`：
- `5ac3e23` P3 逐手评分引擎
- `72ca8c5` P4 复盘分析器
- `933cad6` P2 多档难度
- `e7952cb` P6 分析 API 与复盘 UI
- `6db230a` P4 自动播放 + 分析持久化、P6 AI 提示、`alliance-e2e` 端到端测试
- `62d7ab9` P5 训练记录（每局 JSONL + 棋力统计汇总）

## 未完成事项

1. P5 已在 CPU 跑通 6 局联盟自我对弈，但未做 CUDA 训练、1000+ 局大规模训练、历史最佳模型对抗棋力曲线。
2. 原 4 个基线既有测试失败已全部修复（详见 `research/mygo-review-test-failure-triage.md:59`）；仍待真机 GUI/DPI 与 U01 证据、上线授权。
3. 棋力评测已完成 5 候选 × 300 局/候选配对复评并入库（`results/derived/tournament_300.jsonl`、`results/derived/summary_300.json`）：含和局主口径 W/N=19.7%–39.3%（当前最终 iter400 为 118/300=39.3%），20–25% 是 100 局历史快照，低于 65% 线；两两比较中仅其余 4 个候选之间未检出差异（CI 含 0、McNemar 校正后 p>0.05，不等同于等价），iter400 相对其余候选的 CI 不含 0 且校正后 p<0.05，不能写成“两两均未检出差异”；正式达标判定见 `research/next-phase-task-book.md` 的 P0-01 产物。
4. 逆向阶段 `UnityPlayer.dll` 深度分析重试被中断，未完成；提示箭头显示等少量场景未实机复现。
5. 下一阶段评测/训练/接入任务与验收线见 `research/next-phase-task-book.md`（含 65% 口径冻结、评测脚本加固、分层回放审计、单变量消融与产品接入门禁）。

## 风险

- 两个参考仓库（4nationwar、DL-Military-chess-AI）无 LICENSE，仅参考思路未复制代码；MIT 的 open_junqi 同样只吸收思路。
- 所有引擎分均为**未校准启发式分**，不是胜率、不换算百分比；错误等级阈值为经验值，需棋力数据校准。
- 分析时严格使用暗棋视角；真实隐藏兵种只出现在赛后明棋 `truth` 字段，不进入 `analysis` 字段。新分析 API 为同步计算，已限制预算与步数。
- 棋谱与账号数据仅存本地临时目录用于验证，未提交；未推送远程、未切换分支、未重写历史。

---

## English

Four-player military chess (四国军棋) AI sparring and replay-analysis system. The main project is a minimally modified snapshot of the MIT-licensed `BitByBitG/siguo-junqi` v2.12.2; research reports and the runnable snapshot live in the same repository.

Delivered phases:

- P0 / P0-R: baseline setup and reverse engineering of Just Xiangqi (12 scenarios, 11 verified on device).
- P1: dark chess, alliance play, automatic/manual deployment, four-seat turn order and win/loss rules.
- P2: dark-chess sampling, arc-consistency inference, alliance search, engineer/flag tactics and 5 difficulty levels.
- P3: per-move scoring with candidate scores, error grades, depth, sample count and risk explanation.
- P4: full replay analysis with score curves, key mistakes and automatic playback.
- P5: GNN self-play CLI (6 CPU alliance games executed).
- P6: analysis/hint APIs and replay UI.

Validation: `npm test` 148/148 passed. Engine scores are uncalibrated heuristics, not win rates. The snapshot excludes dependency directories, model weights and account data.
