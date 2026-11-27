# 融合预注册：soup_400_600（2026-11-27）

状态：**运行前冻结**。本文件只冻结配方与判据，不报告结果；未取得执行授权前不构建、不评测。依据 `research/acceptance-criteria.md`、`research/p1-01-result.md`、`research/p1-04-result.md`。

## 1. 目标与交付形态

把 post-fix 同轨迹的两个 checkpoint 融合为**单一 raw state_dict**，仍走现有 `eval_tournament.py` 的单模型加载链路。融合结果不是默认最终模型；只有按下述判据显著优于 `iter400` 时才可提升为最终模型，否则维持 `iter400`。

## 2. 冻结配方

- run_id：`fusion-20261127-001`
- 锚点 / champion：`D:\4-player-junqi\workspace\train-p1-02\junqi_iter400.pt`，sha256 `0cf0b9bd1be35a422f1759b25ef3ae3c57e152c9a601c72e42cc11d9741b0a19`
- 同轨迹输入：`D:\4-player-junqi\workspace\train-p1-02b\junqi_iter600.pt`，sha256 `fdfdffa558497b60e02d9c3df80cfe5c6c5e810b074608fcd5f0394c111bedaa`
- 系数：按命令行顺序 **0.5 / 0.5**，float32 逐键累加；系数在看新数据前冻结，不做贪心汤、不做事后调权。
- 键数断言：154 键（97 可训练 + 57 BN buffer）；任一输入键集合不一致即 fail closed。
- BN 模式：`replay`。平均可训练张量；丢弃源 BN buffer；用锚点模型在固定 seed 下生成 obs，train 模式前向重校准 `running_mean/running_var`，`num_batches_tracked` 写实际批次数。
- BN 参数：`bn_seed=91000`、`bn_batches=20`、`bn_batch_size=32`、设备 CPU；obs 生成器为本脚本自身，源码 sha 写入 manifest。
- 输出：`results/derived/soup_400_600_fusion-20261127-001.pt`（ignored，不入库）；manifest 同目录。

硬拒绝名单（构建脚本内置 `--deny-sha256`，命中即终止且不产出权重）：

- `iter800`：`d09bff62f06330432a974310be0dee732b4301efb2589682a9d995bab620ca14`（P1-01/P1-04 两次均显著弱于 iter400）
- 三份 pre-fix：`d2d37c1b…`、`7d330eb3…`、`260d3cd1…`（跨 GAE/PPO 修复边界，禁止用于修复效果评价）

## 3. 评测设计（运行前冻结）

- 臂：`soup_400_600` vs `iter400`，同一 run、同一 seed 集；只有 1 个两两比较，Holm 校正不改变阈值。
- 每臂 300 局，`seed_base=90000`、逐局 `seed=90000+g`、`max_steps=240`、argmax、`HeuristicBotWrapper`、偶数局模型 team0 / 奇数局 team1、`--replay`。
- 统计：配对 bootstrap B=10000、rng=0、Wilson 95% CI、精确二项双侧 McNemar；主口径 `W/N`，辅报 `W/(W+L)`（同时写 W+L 与 N）、终局分布、座位拆分。
- 产物全部写 `results/derived/`，不覆盖 `results/tournament.jsonl`、`results/derived/tournament_300.jsonl`、`collapse_scan.jsonl`；`git diff -- results/` 必须为空。
- 回放审计：分层抽样、trace 复现与免责声明照旧；审计失败不得宣布结论。

## 4. 判据

- “融合优于 iter400”须**同时**满足：配对 bootstrap 95% CI 下界 >0 且 McNemar 双侧 p 经 Holm 后 <0.05。否则只能写“并列/功效不足”；CI 半宽 >5pp 不得写“等同”。
- 65% 达标单独判定，只看 `W/N >= 0.65`；CI 上界低于 0.65 记未达标。
- 决策映射：相对优势成立且 65% 成立 → 可由用户授权提升为最终模型；相对优势成立但 65% 未达 → “相对最优但未达验收线”，是否切换由用户确认；相对优势不成立 → 维持 `iter400`；显著更差 → 维持 `iter400` 且不再扩大平均集合。
- 不得写：融合已有效、iter800 更优、collapse 因果、92.6% 达标、trace_match 证明无作弊、GAE/PPO 修复单独导致提升。

## 5. 授权与边界

本次授权范围：新建 `tools/make_soup.py` 与本文档；CPU 构建/BN 校准；GPU 评测 600 局；产物只写 `results/derived/`。任何提交、push、复制到发布路径、ONNX 导出、线上切换、后续训练均需单独授权。权限被拦截即停止并报告，不绕过。
