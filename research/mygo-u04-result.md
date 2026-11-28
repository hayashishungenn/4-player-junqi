# U04 执行结果：重构导航、身份和大厅

- 任务编号：U04（依赖 U03）
- 执行日期：2026-11-27
- 基线 commit：`957331079648693e574c00401a8ded8cb7927b81`
- 候选 commit：**无提交**；改动仍在未跟踪的 `code/mygo-desktop/`
- 当前判定：**代码与模型层完成，暂不签收**；真实 WebView 的 GUI-02 证据待补

## 交付内容

| 文件 | 作用 | SHA256 |
|---|---|---|
| `src/u04-model.ts` | 路由、安全返回地址、房号规范化、身份状态、大厅分组、建房约束与房卡文案 | `e50a37f4dd44280288db3b1426d1e7c937c516fd59453b66c2dc94c943462b4a` |
| `src/app.ts` | 导航、身份、登录/退出、大厅、建房/加入/观战、公告与排名面板 | `e0b2146880d68f8a21bcd68fd347c8e0ee684433be96905fe73c07642135cbc7` |
| `src/transport.ts` | 加载 `secure.js` 与 Socket.IO，校验 `window.fetch` 拦截后构造 Node 适配器 | `63e9b73573c16ba6f40d2b071aeae92231a1b2dc80a2da0255f19dcfb3755ec3` |
| `src/main.ts` | 桌面状态页脚与前端挂载入口 | `ee7636c4ba467f1e6fc75abd0796f996707e5025eb2eb25585ada9fafe854d16` |
| `index.html` | `#app` 与 `#desktop-status` 两个挂载点 | `be5757cf2a5985239eb962a7202f7e745fead7d5f8a9389bf374a043c628eac1` |
| `src/style.css` | 桌面工作区布局、浅色主题变量与窄窗口断点 | `4eb746777ee5315d3e2ada1549d2f2f36b8ba836ac6133243238b1d672b32613` |
| `vite.config.ts` | 开发期把 `/api`、`/secure.js`、`/secure-events.js`、`/socket.io` 代理到 3107 | `746a53ee69b6014df62b6071bb11672a74f4e248a1e8884c82ab1d88ae9af6da` |
| `src/u04-navigation.test.ts` | 6 组纯逻辑测试 | `49c960cd1ff97815985719bc5d63eb585b05fdd89723eaed4efd17390818c1dc` |
| `src/adapters/node.ts` | 新增 `watchRoom`、`fetchRatings`、`fetchAnnouncements`、Bearer 令牌注入与身份恢复 | `898817a6471488fe4246bf2d82dc52b5f84f17a8bf238b67ef551bce5ddacb96` |
| `src/adapters/api.ts` | 扩展可选契约方法，Go 适配器可按需实现 | `d2b6d86d7e32df7a3509e188133e0780a413ddd2e08c2f76cb22a4fcc0191744` |
| `src/adapters/snapshot.ts` | 同步实现新契约，测试快照不产生网络行为 | `abe2d4fd23f2a50d6937703e1ed6ee67b1ec9b3d89f6460bf33a0c388380de62` |
| `src/dto.ts` | 扩展账号状态字段与 `RatingEntryDto` | `eec7106156a96cf9f0dc3d630e04e769b14afca1eb86c1a3fc2d34fd7c55c175` |
| `src/app-state.ts` | 新增 `auth-cleared` 事件，退出/删号清理服务端快照与客户端选择 | `dcd70dc5823a22b9f3351ed9ad7d5e2de5665db38a6292eae9d083ed015bda43` |
| `package.json` | 新增 `bun test src` 脚本 | `8ef60197cee0932f1cb09dd643304b19b98deafdd589cd2af0d85bb9a81eecf1` |

## 命令与结果

| 命令 | 结果 |
|---|---|
| `bun run typecheck` | 通过 |
| `bun test src` | **18 通过 / 0 失败**，130 个断言（U03 12 + U04 6） |
| `bun run build:web` | 通过，产物 24.51 kB JS / 3.45 kB CSS，位于被忽略的 `dist/` |
| `git diff -- results/` | 空；未改跟踪的评测结果 |

## 已实现的交互约定

- 路由：`/`、`/contests.html`、`/login.html?next=...`、`/room/:code`；其他路径显示“页面不存在”并可返回大厅。`next` 只允许同源绝对路径，拒绝 `//`、反斜杠与控制字符。
- 身份：游客、校验中、审批中、受限、过期、BOT、已退出、已登录分别显示；BOT 登录跳 `/bot-studio.html`；注册与规则入口保留旧路由。
- 大厅：布阵中/进行中/已完成三组，房卡显示名称、房码、人数、BOT 数、模式、计分与进入动作；重复房号按首份保留并按创建时间稳定排序；座位令牌存在时显示“继续对局”。
- 建房：2/3/4 人、玩法、可见性与可选房名；结盟/斗地主限 4 人，机房随机强制半明；表单草稿在校验失败、连接中和服务拒绝后保留。
- 加入：六位房号规范化与格式校验；服务端拒绝时显示错误，不把格式合法当作房间有效。
- 连接：连接中/已连接/断开重试三态，断开时可按“重试连接”；房间页可继续对局或观战进入。
- 公告与排名作为次要面板；接口缺失或无数据时显示“暂无公告/榜单，不影响建房”。

## 证据与缺口

- 纯逻辑测试覆盖路由、安全返回地址、房号、身份、分组去重与排序、建房约束、恢复座位判断。
- **未签收原因**：任务书的 GUI-02 要求游客经邀请登录后抵达正确房间、登录失败可修正、2/3/4 人建房与无效组合、重复操作、封禁、关闭房间与断线恢复均落真实证据。本轮只完成代码与模型层，尚未在真实 WebView 跑这些场景。
- 真实加密 transport 仅在 U03 用 fake transport 验证；`transport.ts` 的路径代理与模块顺序尚未在浏览器复验。
- 排名/公告为简易文本面板，富文本与长列表行为留 U09。
- 房间工作区仍为占位页，席位、棋盘与操作区留 U05、U06。

## 仓库状态

- 未提交、未推送、未切换线上服务；未占用 3107 端口；`results/` 与权重未改动。
