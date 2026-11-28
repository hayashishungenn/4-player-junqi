# U01 执行结果：冻结基线、场景和视觉样张（2026-11-27）

## 状态：基线冻结与测试口径已完成；视觉样张部分完成，U01 暂不签收

两处代码、版本、路径差异、路由入口、脱敏场景和当前测试口径已落证据。登录、已登录大厅、比赛页与阶段 B 对局截图已采集；四方向、布阵、观战、结算、复盘、浏览器小屏、DPI/浅色/英文对照仍待 U05/U08/U09/U11 的真实场景补齐。因此不声称 U01 完成签收，后续任务按任务书依赖顺序推进时保留这些缺口。

## 1. 基线与版本

| 项 | 外层仓库 | 开发副本 |
|---|---|---|
| 路径 | `D:\4-player-junqi` | `D:\4-player-junqi\workspace\siguo-junqi` |
| HEAD | `957331079648693e574c00401a8ded8cb7927b81` | `d39c429985ff0f6a2d8cd1f089dee91c834c6a02` |
| 分支 | `master` | `master` |
| 工作区 | 4 个未跟踪 `research/*.md`，无已跟踪修改 | 干净 |
| 用途 | 命令、数据、路由、回放、权限及测试发布基线 | 视觉提交 `a9eade9`、`173c37a` 的设计来源，开发增量不整树拷贝 |

工具版本：Windows Node `v26.13.1`、npm `11.20.0`、Go `go1.27.4 windows/amd64`、Bun `1.4.5`、Git `2.56.1.windows.1`；WSL Ubuntu 26.04.1 的 Node `v22.22.1`、npm `9.2.0`。

基线 manifest：`workspace/mygo-desktop-data/evidence/u01/baseline-manifest.json`，sha256 `3789b207e2fa95197b336f391af2e3c6a45c6ef2da8dbb27d15d39c059a4ceff`。Git 核对使用命令级口径，未改 `core.autocrlf` 或文件换行。

## 2. 路径差异

| 子树 | 快照文件数 | 开发副本文件数 | 差异数 |
|---|---:|---:|---:|
| `public/` | 统计见 manifest | 统计见 manifest | 19 |
| `server/` | 统计见 manifest | 统计见 manifest | 1（`game.js`） |
| `scripts/` | 统计见 manifest | 统计见 manifest | 4 |
| `bots/engine/` | 统计见 manifest | 统计见 manifest | 4 |

`public/` 差异集中在 HTML 静态页与开发副本独有的 `design-system.css`；`app.js`、`secure.js`、`secure-events.js` 等核心脚本字节一致。`server/` 仅 `game.js` 有差异。开发副本独有脚本：`collect-expert-data.js`、`eval-dark-search.js`、`inject-design-system.mjs`、`bots/engine/dark-search.js`。视觉提交 `a9eade9` 引入设计令牌与全站链接覆盖，`173c37a` 增加对局页样式；两者都不改 SVG 棋子逻辑。

结论：从开发副本只提取设计令牌、样式覆盖与页面生成增量；命令、路由、规则、会话与测试基线继续取外层快照。

## 3. 路由入口矩阵（业务快照）

- 静态与页面：`/`、`/room/:code`、`/contests.html`、`/profile/:username`、`/BOT_API.md`、`/downloads/*`、`/ddz/*`、`/holdem*`、`/vendor/*`。
- 身份：`/api/login`、`/api/bot/login`、`/api/me`、`/api/logout`、`/api/register`、`/api/password`、`/api/profiles`、`/api/ratings`。
- 房间与公告：`/api/rooms`、`/api/rooms/:code/replay`、`/api/rooms/:code/analysis`（GET/POST）、`/api/rooms/:code/hint`、`/api/announcements`、`/api/presence`、`/api/analysis/status`。
- 管理：`/api/admin/*`（accounts、registrations、groups、rooms、chat、online 等），经 `requireAdmin`。
- 群组与聊天：`/api/groups`、`/api/groups/:id/chat`、`/api/groups/:id/chat/action`。
- 加密通道：`POST /api/crypto`、`/api/secure` 中间件；Socket.IO `sealed` 事件走同源 `/socket.io/`。
- 健康与兜底：`/health`、`/api` 404、统一错误中间件。
- 次级页面需逐一导航回归：排名、资料、设置、规则、BOT 工作台、文章、分组、管理、斗地主、德州扑克。

桌面过渡版应发布在 `/desktop/` 前缀，复用上述同源 API、静态依赖与图片路径；外发邀请仍使用 `/room/:code`。

## 4. 测试口径

| 环境 | 命令 | 结果 | 失败名 |
|---|---|---|---|
| 快照，Windows Node 26.13.1 | `npm test` | `133/129/4` | `admin-chat2512.test.js:30`、`auto-draw.test.js:26`、`features-233.test.js:20`、`features-245.test.js:10` |
| 开发副本，Windows Node 26.13.1 | `npm test` | `138/134/4` | 同上四个 |
| 快照，WSL Node 22.22.1 | 任务书 9 文件选验 | `35/35/0` | 无 |
| 历史快照 `e3d23a2` | `npm ci && npm test` | `114/110/4` | 同上四个（阶段 B 已复现） |

当前快照此前出现过一次 `133/128/5`，额外失败为 `replay-correctness` 的 `EADDRINUSE:32190` 端口竞争；本次复跑未复现，按测试名判定仍为四个固定失败。Python `unittest discover` 56 项在阶段 B 已通过，本任务继续沿用。

证据：`u01/npm_test_snapshot.log`、`u01/npm_test_dev.log`、`u01/npm_selected_wsl.log`。

## 5. 脱敏场景与截图

场景定义见 `u01/scenarios.json`：游客、房主、另一玩家、观战、试验管理员、外部 BOT、纯 BOT 房，以及 8 组操作路径。只记录合成标识，不含密码、令牌、真实聊天或棋谱。

已采集：`gui-01-login.png`、`gui-01-lobby.png`、`gui-01-contests-1920.png`、`gui-01-contests-1024.png`、`gui-01-contests-800.png`，另引用阶段 B 的 `stage_b_playing_printwindow.png`、`stage_b_room_with_bots.png`。1024 与 800 的 `MoveWindow` 请求在当前 DPI 下均被系统限制为 `1200x900` 物理像素，两张截图哈希相同，不能当作真实 800×600 逻辑小窗证据。

待补：四个棋盘方向、布阵、观战、结算、复盘、浏览器 390×844、125%/150% DPI、浅色与英文长标签。这些缺口进入 U05/U08/U09/U11 的验收清单，不在 U01 阶段假称已完成。

## 6. 证据哈希

| 文件 | sha256 |
|---|---|
| `u01/baseline-manifest.json` | `3789b207e2fa95197b336f391af2e3c6a45c6ef2da8dbb27d15d39c059a4ceff` |
| `u01/npm_test_snapshot.log` | `a4132512eefec743d93a90784ebb9b05741987f80fcd868d88f68d08f9ca7c02` |
| `u01/npm_test_dev.log` | `d0bf765e0e9bccf7362a74aad45c9cc91b6556b35c31a39578857121e77e9404` |
| `u01/npm_selected_wsl.log` | `a1329fce8e92092db0928fae07e91b7cce98ce52bd2afaf7cb31a914445cc7dc` |
| `u01/gui-01-login.png` | `1f970315eb620519185811d50e91c68567362940463a51ed36ef3c3e60fca438` |
| `u01/gui-01-lobby.png` | `086b1434bc640be465adf953568935123a98798c6dc5297f886499e77de313bd` |
| `u01/gui-01-contests-1920.png` | `4881c465d7bfda0889f2765cd95086ee7847ac600a9ac26fa8e955293cce5e6a` |
| `u01/gui-01-contests-1024.png` | `f998f5060edc1faba738d52919404f6ed6df122e3be3c96ba571aca6f256e1f5` |
| `u01/gui-01-contests-800.png` | `f998f5060edc1faba738d52919404f6ed6df122e3be3c96ba571aca6f256e1f5` |

## 7. 结论与下一步

U01 的基线、路径差异、路由矩阵、场景定义和当前测试口径已经冻结，可以作为 U02 的输入。视觉样张缺口已明确，不允许在后续任务中回写为“已完成”。

下一步从 U02 开始：在 `code/mygo-desktop/` 建立可跟踪的 Go 模块与前端入口，收窄启动器/适配器/配置，补 Go 测试与可重复的开发入口。未授权不提交，不切换线上服务。
