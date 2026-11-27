# 融合结果：soup_400_600（fusion-20261127-001）

状态：**已完成；未通过预注册判据，不提升为最终模型**。预注册见 `research/fusion-preregistration.md`，判据来自 `research/acceptance-criteria.md`。本文件不改写历史 `results/*.json(l)`，不提交任何权重。

## 1. 证据与哈希

- `results/derived/manifest_fusion-20261127-001.json` = `1397c958fdb4aa344be280106f5b10d709bd37dd75c675d72086068bf8507e13`
- 融合权重 `results/derived/soup_400_600_fusion-20261127-001.pt` = `6f713536fae8a4fb6337af2b94d80e34570fe5e3bdfc4befde0abbd4319eedfe`（154 键，仅存于 ignored 的 `results/derived/`）
- `results/derived/tournament_fusion-20261127-001.jsonl` = `2902d1d55e2f82351033059ffbe8b30158e8803d70b737247179229b33f95e23`（601 行 = 1 meta + 2×300 局）
- `results/derived/summary_fusion-20261127-001.json` = `a88bb4da5ed34684a8620de278f696186d55839d7ab3d5c6d117c54eaeef8737`
- `results/derived/audit_fusion-20261127-001.json` = `2750dc3cc0c3dc13e082d657acc327ab4d9491d51887bfc7a56684ad7c4a3af9`
- git HEAD `26c6fb5`（构建脚本与预注册已提交），`git diff -- results/` 为空。

配方：iter400 + iter600，系数 0.5/0.5；可训练张量平均；BN 用固定 seed 91000 的锚点 argmax 回放重校准（20 批 ×32，CPU）；输出仍是 154 键 raw state_dict，现有 `load_model()` 可直接加载。构建时 `--deny-sha256` 拒绝 iter800 与三份 pre-fix，未产出被拒权重的融合文件。

## 2. 配对结果（每臂 300 局）

| 候选 | W/N（主口径） | Wilson 95% CI | W/(W+L)（W+L, N） | decisive | step_limit_draw | no_capture_draw |
|---|---|---|---|---|---|---|
| `soup_400_600` | 99/300 = **33.0%** | [27.9%, 38.5%] | 99/116（116, 300） | 116 | 181 | 3 |
| `iter400`（锚点） | 118/300 = **39.3%** | [34.0%, 45.0%] | 118/132（132, 300） | 132 | 166 | 2 |

两两比较（soup − iter400）：观测 **−6.33pp**，配对 bootstrap 95% CI **[−13.33, +0.33]**，半宽 6.83pp；McNemar b/c = 46/65，未校正 p = 0.0871，Holm 后 p = 0.0871（仅 1 组比较）。

## 3. 预注册判据判定

“融合优于 iter400”须同时满足 CI 下界 >0 且 Holm 后 p<0.05。实测 **CI 下界 −13.33（含 0）**、**p=0.0871>0.05**，两条均不满足。

**判定：并列/功效不足；不得写“融合有效”。** 因 CI 半宽 6.83pp>5pp，也不得写“两者等同”。观测方向为 soup 低 6.33pp，但统计证据不足以写“融合显著更差”。65% 主口径：两臂均未达标，soup 的 Wilson 上界 38.5%。

回放审计 21 局：trace 21/21、编码不一致 0、旗通道事件 49、非亮旗精确命中 764 次（未逐点归因，不定性为信息泄漏）。免责声明照旧：`trace_match` 只证明可复现，不证明无作弊。

## 4. 最终模型决策

**维持 `D:\4-player-junqi\workspace\train-p1-02\junqi_iter400.pt` 为当前最终模型**（W/N=39.3%，P1-01 中显著优于其余四候选）。融合权重仅作为 ignored 的实验产物保留，不复制到发布路径、不替换任何 `latest.pt`、不导出 ONNX、不上线。

后续若仍想提升棋力，应作为新实验：先做训练稳定性单变量对照（新日志基线已提交 `3c7e0cf`），不得从 `iter800` 续训；任何新训练或扩样都需单独授权与预注册。不得写 GAE/PPO 修复单独导致提升、collapse 因果或 92.6% 达标。
