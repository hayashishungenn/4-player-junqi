# CR-11 执行结果：候选构建与预览版签收

- 任务编号：CR-11（最终验证 / P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr10-result.md`；候选 EXE 起点 sha256 `a37573ad0c8fd331a3b5c3aec3a6ba4645c76a1b491eaebbbdc505a68515ad8b`
- 状态：**复核后撤回“可签收”，改为部分验证**；未提交、未推送、未切换线上服务，Go 正式版里程碑尚未签收。

## 1. 真机验证发现的 P0 与修正

| 编号 | 现象与根因 | 修正 |
|---|---|---|
| CR-11-F1（P0） | 第一次真机截图显示旧站点 UI（旧标题“军 四国军棋”、旧导航、旧“大厅聊天”），而不是新桌面 UI。`main.go` 的 `WindowOptions.URL` 是隔离 Node 服务的绝对地址 `http://127.0.0.1:<port>/`，因此 MyGo build 没有走嵌入的 `frontendDist`，WebView2 加载了服务端 `public/index.html`。 | 不把页面切到 `mygo://` scheme（那会破坏同源加密通道）。改为把 Vite 构建产物嵌入 Go 可执行文件，启动时写入私有数据目录 `frontend/`；`adapter.cjs` 只拦截文档路由与 `/assets/*`，让 `/api`、`/api/crypto`、`/api/secure`、`/secure.js`、`/socket.io`、`/health` 继续由原服务提供。页面 origin 仍是服务 origin。 |
| CR-11-F2（P0） | 修正 F1 后页面显示“正在重连…”。桌面 `transport.ts` 直接用裸 `window.io()`，而服务端 `server/secure.js:65-71` 要求 Socket.IO 握手携带加密 proof，裸连接以 `需要加密连接` 被拒。 | `createLiveAdapter()` 改为调用 `secure.js` 导出的 `secureSocket()`，握手与事件均走 sealed 通道；保留 `secureFetch` 必须先接管的断言。 |
| CR-11-F3（P1） | F2 修正后截图出现红色横幅“会话已变更，旧响应已丢弃”。`secureSocket()` 自行连接，`connect()` 返回后首个 `connect` 事件仍会 `scope.invalidate()`，令启动期间的 `/api/rooms` 响应被当作旧会话丢弃。 | `NodeAdapter.connect()` 在 `autoConnect` 下等待首个 `connect`/`connect_error`（上限 8s）再返回；断连时释放等待者。启动 HTTP 读取因此位于失效之后。 |

最终截图 `results/derived/cr11-desktop-window-final.png` 显示新桌面 UI、“服务器已连接”且无错误横幅；此前三张截图记录了 F1→F2→F3 的修复过程，不作为最终签收证据。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `code/mygo-desktop/internal/desktopfrontend/frontend.go`（新增） | `44857583a045d696235d1e6abb54b3604556dae1d1ec60927c32021b9054fac0` |
| `code/mygo-desktop/internal/desktopfrontend/embedded/.gitignore`（新增） | 见工作区文件；仅此文件被跟踪，构建产物被忽略 |
| `code/mygo-desktop/internal/desktopfrontend/frontend_test.go`（新增） | `f2c3faacc3ec1ca63f95e9030cf3d9375bab53784deaa8824267face0035d542` |
| `code/mygo-desktop/scripts/sync-frontend.mjs`（新增） | `f1a4ad799249f682d4c8e5823e873e88434f72cf0499290ecb345de4060c2225` |
| `code/mygo-desktop/internal/launcher/config.go` | `7280b20060da03c2065c4004b162ab43b18730441b8cfc27fba6a1f1d98c3941` |
| `code/mygo-desktop/internal/launcher/launcher.go` | `ea554caa3e736d4b522ecc93e452cc321395febd60107312c40cd6215b51daa9` |
| `code/mygo-desktop/internal/launcher/adapter.cjs` | `54b8e481b6fecfe97462992a3a2626e2073d1faa8d80439b9cded7099c0cf818` |
| `code/mygo-desktop/internal/launcher/cr11_frontend_test.go`（新增） | `8615ac535955aede1baff50e8bd16951b54f47ff283d15bd0fa6cb46a9d81b9a` |
| `code/mygo-desktop/src/adapters/node.ts` | `86c468295c48c8acee16a93478236f6ff8c5f8c308fa44c5434a089912fc70fb` |
| `code/mygo-desktop/src/transport.ts` | `a0108b6743e34aa834b1c5ed7273b58981d090f9d8351b633e24a843021433a5` |
| `code/mygo-desktop/src/cr05-binding.test.ts` | `01360e5602f42f3184ac6c580ec4bb6608ca42f2fde77ae72bd6c22423cb36da` |
| `code/mygo-desktop/src/cr11-connect.test.ts`（新增） | `e989510d228512ee695b16e9eb2c4cf9aa6558d3520c7e0b4ed79bed35318a0a` |
| `code/mygo-desktop/package.json` | `build:web` 追加 `node scripts/sync-frontend.mjs`

`main.go` 未改动：窗口仍加载隔离服务 origin，这是 F1 修正中有意保留的同源边界。生成绑定 `src/mygo.ts` 哈希保持 `2d15226eef7af26063e691756785faf864ac636695aeb4bd09462284078678e2`。

## 3. 命令与结果

| 命令 | 结果 | 证据（均在 `results/derived/`，已忽略） |
|---|---|---|
| `bun run generate` | `src/mygo.ts is up to date` | `mygo-review-cr11-generate-final.log` `aa2125be…` |
| `bun run typecheck` | 通过 | `mygo-review-cr11-typecheck-fix3.log` |
| `bun test src` | **70 通过 / 0 失败 / 395 断言**（CR-10 为 68/390；新增 CR-05 socket 断言与 CR-11 竞态测试） | `mygo-review-cr11-buntest-fix3.log` `e8860e0f…` |
| `go test ./...` | 三组包全部 ok，含真实服务前端注入集成测试 | `mygo-review-cr11-gotest-final.log` `60dcbfec…` |
| `go test -v ./internal/launcher -run TestCR11EmbeddedFrontendServedFromServiceOrigin` | PASS（非 skip）：新页面 `/`、JS 资源、`/secure.js`、`/health` 同时可用，目录穿越被拒 | `mygo-review-cr11-frontend-test.log` |
| `npm test`（`code/siguo-junqi`） | **133 tests / 129 pass / 4 fail**，失败名仍为冻结的四个：`test/admin-chat2512.test.js:30`、`test/auto-draw.test.js:26`、`test/features-233.test.js:20`、`test/features-245.test.js:10` | `mygo-review-cr11-npmtest-final.log` `8a0eb079…` |
| Python 3.12.12 `unittest discover -s workspace/siguo-junqi/junqi_env -p 'test_*.py'`（临时 `site-deps-cr11`） | 56 tests / OK | `mygo-review-cr11-python-final.log` `17778c8e…` |
| `bun run build -skip-installer` | 通过；产出 `build/windows-amd64/siguo-junqi-desktop.exe` | `mygo-review-cr11-mygo-build-fix3.log` `dbc0a139…` |

**最终候选 EXE sha256：`cc49f1f8453795e0e06ef6d0a640477f9fd61213ad97371df184ccb7671726f7`。**
`d37b5b45…`、`5586ac81…` 为阶段快照；本次复核修复了安全头、会话分级、复盘逐帧对齐、能力矩阵、竞态与断言强度后重建，旧哈希不再代表当前候选。

真机流程（`results/derived/cr11-preview-check.ps1`，sha `ee89f9fa…`）：

- 端口 `34117`（服务）/ `34118`（停止），数据目录 `results/derived/cr11-runtime-6`，均为隔离目录，未触碰线上 3000。
- `/health` ready=true；GET `/` 含“四国军棋 · 桌面客户端”、不含“大厅聊天”；`PrintWindow` 截图成功，尺寸 1920×1200。
- 截图 `results/derived/cr11-desktop-window-final.png` sha `0ce176be7b61a591aa66b227d88aa550d2af2d308b41b4003f97bc12fd9be90e`：新桌面 UI、绿色“服务器已连接”、无错误横幅。
- `CloseMainWindow()=true`，进程 exit 0，端口 34117 释放；停止端口在关闭后不可达（Identity 为空）。

## 4. 仓库与边界

- `git diff --check` 无错误（仅 CRLF 提示）；`git diff -- results/` 为空，被跟踪的 `results/*.json(l)` 未改动。
- 工作区仅有一个被跟踪修改：`code/siguo-junqi/bots/engine/replay-analysis.js`（CR-08 的 5/5 frameIndex）；`code/mygo-desktop/` 与 `research/mygo-review-*.md` 仍未跟踪。
- `git check-ignore -v` 确认 EXE、嵌入前端生成物、截图、运行数据均被忽略；未提交权重、棋谱、账号数据或凭据。
- 未 commit、未 push、未切换线上服务，未杀/抢占占用端口的现有进程。

## 5. 剩余风险

- U01 视觉样张尚未补齐：四方向棋盘、布阵、观战、结算、复盘、浏览器 390×844、125%/150% DPI、浅色与英文长标签。
- 本轮真机只验证大厅首屏、连接状态与关窗；完整建房/对局/复盘 GUI 点击链路未真机走通。
- 390×844 与高 DPI 截图未采集；CR-10 的小屏断点仅有源码测试。
- 为保持同源加密，窗口没有切到 MyGo `mygo://` scheme；MyGo CLI 仍会嵌入 `dist`，但页面实际由隔离服务提供。该取舍已写入代码注释与测试。
- `adapter.cjs` 的静态拦截只接受 GET 与白名单文档路由及 `/assets/*`；其他旧静态页仍由服务端原样提供。
- Go 正式版里程碑（U09–U11）未完成；预览版签收不等于可上线，也未授权上线。

## 6. 结论

CR-11 的 F1～F3 修正可追溯到当时的 EXE，但完整核心路径与本轮补正后的新 EXE 尚未完成真机验收，**不能据此签收预览版**。逐项判定见第 7 节与 `research/mygo-review-final-recheck.md`。

## 7. 复核补正与逐项判定（2026-11-28）

### 7.1 本轮补正

- F1 的嵌入前端短路发生在 Express 安全头中间件之前，导致 CSP 等五项响应头丢失；已在 `adapter.cjs` 复制并在 Go 集成测试中断言。
- F2/F3 的握手与启动竞态修正保留；`session-replaced` 误登出、复盘帧元数据缺失、能力矩阵、提及对齐与 Stop 竞态见 `research/mygo-review-final-recheck.md`。
- 本轮验证：`bun test src` 74/0/416、`go test ./...` 全通过、服务端定向 16/16、`npm test` 134/130/4（失败名不变）、新 EXE `cc49f1f8…`；日志均见 `results/derived/mygo-review-final-*.log`。

### 7.2 逐项判定

| 验收项 | 判定 | 依据 |
|---|---|---|
| 大厅首屏加载新桌面 UI、连接成功、正常关窗 | 通过（历史真机） | `cr11-desktop-window-final.png`、`cr11-preview-check.ps1` |
| 加密 HTTP、websocket/polling、binding 最小面、同源 origin | 通过（静态与定向测试） | CR-04/CR-05 测试与 CR-11 真机连接状态 |
| 暗棋投影、报告权限、会话分级、退出写盘 | 通过（自动化）/ 未验证（真机） | 双路复核与 bun/go/node 测试；无完整角色矩阵真机截图 |
| 复盘逐手评分、关键失误跳转 | 通过（自动化）/ 未验证（真机） | 新增真实帧形状测试；未做逐帧点击 |
| 二人局与四人 BOT 联盟局完整点击链（GUI-03/GUI-04） | **未验证** | 无执行日志与截图 |
| 390×844、125%/150% DPI、浅色与英文长标签、U01 视觉样张 | **未验证** | 现有截图均为 1920×1200；U01 明确暂不签收 |
| 新 EXE 安全头真机 HTTP 响应 | 未验证（Go 集成测试已覆盖） | 需真机 GET `/` 与 `/assets/*` 记录响应头 |
| 同一候选 commit 映射与干净 checkout 重建 | 部分完成 | 候选 commit `0e57f1a` 与 EXE `cc49f1f8…` 已映射（见最终复核第 5 节）；干净目录重建比哈希未执行 |

### 7.3 放行条件

只有在补齐 7.2 中三项“未验证”并完成候选提交与 EXE 映射后，才能把结论改回“可签收”。本轮不申请放行上线。
