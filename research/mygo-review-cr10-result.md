# CR-10 执行结果：旧路由与桌面布局（P1）

- 任务编号：CR-10（P1）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr09-result.md`
- 状态：**已修正并验证，可进入 CR-11**。未提交、未推送、未切换线上服务。

## 1. 审查发现与修正

| 编号 | 问题 | 修正 |
|---|---|---|
| CR-10-F1 | `/contests.html` 在桌面壳里只显示占位页，还有一个会回到同一 SPA 的“打开赛事页”按钮；旧站点服务端 `server.js:481` 本就把该路由映射到大厅 | `src/app.ts` 的 `renderContests()` 复用 `renderHome("比赛", ...)`，使用同一份房间列表与聊天面板 |
| CR-10-F2 | `refreshLobby()` 只在 `home` 路由拉取房间列表，赛事路由会看到空数据 | 条件改为 `["home", "contests"]` |
| CR-10-F3 | 390×844 与高 DPI 下缺少 480px 以下断点，棋盘/曲线/操作按钮可能拥挤 | `src/style.css` 增加 `max-width: 480px` 断点：缩小内边距、按钮最小高度 36px、棋盘与曲线宽度 100% |

`safeNext` 仍拒绝协议相对地址、反斜杠与控制字符；`/room/:code` 与旧静态页入口保持原语义。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `src/app.ts` | `d4af32121c6e07f3a6a4989e8e61faed46421d61b5a2f6ade7d77d5b208035b8` |
| `src/style.css` | `1e0e5f8f7e460dd812acefecd12ca7b451bc78f31397645cd3d318c748711e88` |
| `src/cr10-routes.test.ts`（新增） | `cec0cd50e79d446e520e5eea05c20979689f5e7e3075bcab38e811e1dc4f25f7` |

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `bun test src` | 68 通过 / 0 失败，390 断言（原 64 + CR-10 4） | `mygo-review-cr10-buntest.log` `07cfdf0fb630612da32d76bd7091ca71be0f7351c9f4f272ad7e7309de5cfd70` |
| `bun run typecheck` | 通过 | `mygo-review-cr10-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr10-mygo-build.log` `12140b26393eb0cdf0970b8c00ebd7b73d73f2d3889581e15c061fced7c0799d` |

**当时的阶段快照 EXE**：sha256 `a37573ad0c8fd331a3b5c3aec3a6ba4645c76a1b491eaebbbdc505a68515ad8b`。后续 CR-11 与复核补正重建了 EXE，最终候选哈希见 `research/mygo-review-cr11-result.md` 第 2 节。

`git diff --check` 无错误；`git diff -- results/` 为空。

## 4. 剩余风险

- 390×844 与 125%/150% DPI 的真机截图未采集，留 CR-11。
- `/rules.html`、`/register.html`、`/bot-studio.html` 等旧静态页仍通过 `location.assign` 跳转，由服务端静态目录提供；桌面壳内不再有这些页面的原生布局，属既有边界。
- 未提交、未推送。

## 5. 结论

CR-10 的旧路由复用与小屏布局已修正并有回归测试，**可进入 CR-11（候选构建与预览版验收）**；最终签收结论以补正后的 `research/mygo-review-cr11-result.md` 第 7 节为准。
