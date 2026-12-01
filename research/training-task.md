# 四国军棋 AI 训练任务书

日期：2026-12-01。基于 `research/training-report.md`、`research/model-review-report.md` 与 Code Review 修复（commit 59ba2cd）制定。

## 1. 目标

- **主目标**：阶段三验收线——checkpoint 对 `HeuristicBotWrapper` 胜率 ≥65%（当前稳定峰值 20–25%）。
- **次目标**：训练过程可复现、checkpoint 可追溯；不覆盖历史权重。
- **非目标**：本任务不追求阶段四 80%（需 ≥5×10⁷ 帧，单会话不可及）；不重构网络架构（PPO-LSTM 留作后续）。

## 2. 方法（基于 GitHub/HF/Kaggle 经验 + 现有代码）

### 2.1 保留（已验证有效）

- PPO clipped objective + GAE（γ=0.995，λ=0.95）
- 24 并行环境共享内存采样（`SharedMemVecEnv`）
- action masking
- 熵奖励 0.02→0.005 + cosine LR
- AMP (bf16/fp16) + TF32
- GAE 末端 bootstrap（Code Review 修复，已合并 master）

### 2.2 新增（来自经验）

1. **奖励塑形改为 PBRS**：`_resolve_combat` 的 `val_map` ×10 从 naive dense bonus 改为 potential-based（material + flag proximity + mobility），保留最优策略，避免 reward hacking。
2. **启用 opponent pool**：`opponent_pool_enabled=True`，pool_max_size=20，逐步加入历史快照，避免 cycling。
3. **best-checkpoint gating**：评估当前策略 vs 历史最佳，若旧对手胜当前 agent，不应用更新。
4. **advantage filtering**：只对 |advantage| 超阈值的 move 训练，降低 wall-clock（Ataraxos 经验）。

### 2.3 暂不改动

- 网络架构（纯 CNN，无 LSTM）——留作后续
- 对手类型（启发式 Bot）——先验证奖励塑形效果

## 3. 执行计划

### 阶段 A：单变量实验（奖励塑形）

- 固定种子/布阵/座位/基线/240 步上限与 `junqi_iter688.pt` 结构不变
- 只改 `_resolve_combat` 的 `val_map`（PBRS 形式）
- 跑 50 iter，产出 `junqi_iter_pbrs_050.pt`
- 用 `eval_tournament.py` 做改前/改后配对复评（≥100 局/候选）

### 阶段 B：opponent pool + gating

- 启用 `opponent_pool_enabled=True`
- 跑 100 iter，产出 `junqi_iter_pool_100.pt`
- 配对复评 vs 阶段 A 结果

### 阶段 C：长训（条件：阶段 A/B 有改善）

- 4 env × 64 steps × batch 128 × 200 iter（桌面 VRAM 约束下的最大配置）
- 目标：胜率 >25%（当前峰值），decisive 局数上升

## 4. 验收标准

| 条目 | 标准 | 证据 |
|---|---|---|
| 阶段 A | decisive 局数 >27/100（iter688 基线） | `results/tournament_pbrs.jsonl` |
| 阶段 B | 配对差异 CI 不含 0，或胜率 >25% | `results/tournament_pool.jsonl` |
| 阶段 C | 胜率 ≥30%（渐进目标） | `results/tournament_long.jsonl` |
| 阶段三 65% | 未在本任务范围（需 ≥10⁷ 帧） | — |

## 5. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 训练覆盖历史权重 | 先备份 `D:\4-player-junqi\*.pt` 到 `D:\4-player-junqi\backup\`；worktree 跑不覆盖 D:\ |
| 探索塌陷（argmax 偏好平局） | PBRS 奖励塑形 + 熵奖励 + opponent pool |
| VRAM OOM | 桌面占用 8-9 GB，用 4 env × 64 steps × batch 128 |
| 训练非单调 | 每 10 iter 保存 checkpoint，best-checkpoint gating |
| WinError 1455（页面文件不足） | 训练前关闭占用内存的进程，或增加页面文件 |

## 6. 执行顺序

1. 备份权重（用户确认）
2. 阶段 A：修改 `_resolve_combat` → 跑 50 iter → 配对复评
3. 阶段 B：启用 opponent pool → 跑 100 iter → 配对复评
4. 阶段 C：长训（条件：阶段 A/B 有改善）

## 7. 参考来源

- GitHub：[PRXOR/MCDL](https://github.com/PRXOR/MCDL)（NFSP 两人军棋）、[AXeonV/JunQi](https://github.com/AXeonV/JunQi)（DeepNash）
- Devpost Junqi：DRQL + R-PPO，建议 recurrent policy
- PBRS：Potential-Based Reward Shaping theorem
- Ataraxos (Nature 2026)：advantage filtering，~2.5× 加速
- Big 2 study：moderate entropy，current-policy self-play
- 本项目：`research/training-report.md`、`research/model-review-report.md`、Code Review 修复 commit 59ba2cd