# CR-07 执行结果：对局 UI 与棋盘（P1）

- 任务编号：CR-07（P1）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr06-result.md`
- 状态：**审查完成并修正可确认缺陷，可进入 CR-08**。未提交、未推送、未切换线上服务。

## 1. 审查发现与修正

| 编号 | 问题 | 修正 |
|---|---|---|
| CR-07-F1 | `deriveCapabilities.saveLayout` 在 3 个阵型槽位写满后变为 false，但 UI 同时把按钮标成“覆盖阵型”，导致覆盖功能不可达 | `src/capabilities.ts` 改为 `saveLayout: fixedSetup`；槽位存在性由 `load`/`delete` 按钮各自判断，不越界显示第 4 个槽位 |
| CR-07-F2 | 观战者或已淘汰玩家可能看到“同意和棋”按钮；服务端会拒绝，但前端不应误导 | `voteDraw` 增加 `me`、非观战、未淘汰条件 |
| CR-07-F3 | 观战者点“落座”固定请求 north 座，即使 north 已有人 | `src/app.ts` 改为取第一个 `empty` 席位，无空位时不发起 |

棋盘投影本身未发现兵种泄漏：`src/u06-board-model.ts` 对 `type=null` 统一显示“暗棋”，`ariaLabel` 不暴露真实兵种，标记只作为本地猜测；`src/board-view.ts` 不渲染隐藏棋子的兵种文字。四方向坐标旋转与箭头实例 ID 隔离沿用 U06。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `src/capabilities.ts` | `beb6ca6ef960a546b252e237c8e8cf3fb018652975f04ee6a9540d6e704ecc89` |
| `src/app.ts` | `c74f6378361b5de9c22ac4e201bc78419b43a76dd99b95e718aecf3fe5e6655d` |
| `src/cr07-game-ui.test.ts`（新增） | `ab93284fa56f9f9fe5bd166d6b805265d4090786d5c1e92cde70951afd0833d0` |

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `bun test src` | 56 通过 / 0 失败，330 断言（原 52 + CR-07 4） | `mygo-review-cr07-buntest.log` `7c7f7204525e023401a9e8b1fe35c56816f2ff1712bcae62bc02e86eb74d467d` |
| `bun run typecheck` | 通过 | `mygo-review-cr07-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr07-mygo-build.log` `2859a40bb7c7a8e3dfd9f2fec1575b2b5a620a7be7e7889cba3148b59976ce15` |

新增测试覆盖：满槽位覆盖/加载、第 4 槽位不出现；观战/淘汰用户的和棋与走棋能力；回合权限与暗棋棋盘投影；成员卡标签。

**候选 EXE 已更新**：sha256 `5dcc92b9b0a11e357a3bf1e219188c4605a264ca3ed1a65138fe10ff29f5d4ce`。后续 CR-08～CR-11 以此哈希为准。

`git diff --check` 与 `git diff -- results/` 均为空。

## 4. 剩余风险

- “房间设置”“踢出成员”“添加 BOT”仍显示占位提示，未接入成员卡选择表单；这是 U05 遗留功能缺口，本轮 P1 审查只记录，不扩张实现范围。
- 工兵铁路转弯等规则样式仍未补齐；四方向真机对照留 CR-11。
- 未做真机点击轨迹；所有棋盘断言为模型/视图层测试。
- 未提交、未推送。

## 5. 结论

CR-07 的可确认缺陷已修正，其余功能缺口按 P1 风险登记；**可进入 CR-08（复盘评分对齐）**。

## 5. 复核补正（2026-11-28）

复核确认原 CR-07-F1/F2 的修正不完整或错误：

- 服务端 `layout-save` 在已有 3 个阵型时直接拒绝，根本不支持覆盖；原“满槽位仍可覆盖”会把用户引向必然失败的操作。
- `draw` 未校验 `players.length === capacity`，有空座时求和必被拒。
- `mirrorSetup` 未排除 `machine_random`；`delete-layout` 被错误绑到房主能力。

已修正：`capabilities.ts` 拆分 `saveLayout`/`loadLayout`/`deleteLayout`，求和要求满员，翻转排除两种随机模式；`u05-model.ts` 不再生成“覆盖阵型”按钮，并让非房主也能删除本人阵型。`cr07-game-ui.test.ts` 新增 3 项回归，`bun test src` 74/0 通过。详见 `research/mygo-review-final-recheck.md`。
