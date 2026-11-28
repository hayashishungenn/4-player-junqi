# 本项目 Go + MyGo 可行性与分阶段计划（2026-11-27）

状态：**分析/计划草案；阶段 A POC 已执行并通过（2026-11-27）；阶段 B 已执行且 9 项工程验收通过（2026-11-27，待用户最终签字）**。本文件只做可行性判断与阶段规划；不改 `code/siguo-junqi`、不提交、不切换线上服务。依据为当前工程快照、`research/` 下的验收与融合文档，以及 2026-11-27 实际抓取核验的 GitHub/npm 页面。阶段 A 的实测证据见 `research/mygo-poc-result.md`，阶段 B 的逐项证据见 `research/mygo-stage-b-result.md`。

## 0. 用户决策（2026-11-27）与计划调整

| 决策项 | 用户选择 | 对计划的影响 |
|---|---|---|
| Node 后端是否长期共存 | **必须 Go 化** | 阶段 C 立项；阶段 B 只能作为过渡验证，不是终点。最终形态是不依赖 Node 的 Go/MyGo 单二进制。 |
| 桌面端是否必须离线 | 允许在线 | 可优先使用同源 HTTPS 域名，降低本地服务与 WebView 运行时负担；阶段 A 仍须完成 `crypto.subtle` 与 WebSocket 冒烟。 |
| Socket.IO 协议是否必须兼容（前端零改动） | **可改前端协议** | 阶段 C 可不自研完整 Engine.IO v4 + 服务端 ack；改为设计 Go 后端协议并同步修改 `public/secure.js`、`app.js`。安全边界须重新评估，并做加密互操作/回放回归，不能因改协议跳过测试。 |
| 模型推理是否一并 Go 化 | **一并 Go 化** | 新增阶段 D：模型导出/投影适配 + Go 推理运行时 + 严格暗棋信息边界回归。该任务与 A/B/C 解耦，须单独预注册与验收，不得直接把融合权重当可上线模型。 |

调整后的执行顺序：**A（POC）→ B（过渡桌面壳，可选但建议）→ C（服务端 Go 化，立项）→ D（模型推理 Go 化，立项）**。其中 C/D 为大型重写，任何阶段都不得用“重新编译”描述。

## 1. 结论与口径

| 路径 | 内容 | 可行性 | 结论 |
|---|---|---|---|
| A | 独立目录的 MyGo 隔离 POC | 高 | 先做，约 1–2 人日；本机 Go 1.27.4、Bun 1.4.5、Node 26.13.1、Win11 WebView2 齐备 |
| B | MyGo 壳 + 系统 WebView 加载现有同源 Node 服务 | 高，推荐主路径 | A 通过后做，约 4–8 人日；前端业务零改动，复用全部协议/状态机/沙箱 |
| C | Node 服务端 Go 化后再用 MyGo 构建单二进制 | 技术可行但成本最高 | 仅在 B 无法满足硬约束（必须无 Node、必须单二进制、必须深度原生集成）时立项；双尖刀 Spike 5–10 人日，全量约 74–111 人日，核心裁剪版仍 45–60 人日 |

**推荐顺序：A → B →（仅硬需求触发）C。** 成本不在桌面壳，而在服务端已成型的 Socket.IO v4 + 加密通道（`secure.js`）、房间状态机、QuickJS BOT 沙箱与 Python 训练耦合；B 全部复用，C 要逐项重建并用测试重新证明行为等价。

不能叫“重新编译”的事项：

1. `mygo build` 不是把现有 Node/JS 服务端编译成 Go 二进制：它只编译 Go 代码，并把预构建前端 `frontendDist` 嵌入 exe；产物不含 Node 运行时。
2. Web 模板的 `bun run build` / Vite 只是前端资产构建；native 模板走 `go tool mygo dev/build`，两套模板不能默认串用。
3. 没有“把 `server.js` / Express 应用交给 MyGo 一键编译”的可核验案例；未找到零改造指向任意 Node 前端/服务并打包完整 Node 运行时的项目。
4. 模型权重不是“重新编译”成 Go：`.pt → ONNX` 只是格式导出（`export_junqi_onnx.py`，opset 17、`dynamo=False`）。按 `research/fusion-result.md`，当前维持 `junqi_iter400.pt`，融合权重仅 ignored 实验产物，不导出、不上线。
5. 只有路径 C 才叫**移植/重写（port/rewrite）**：逐模块人工实现 + 差分测试对齐，不是编译动作。

## 2. 已核验的 GitHub/npm 项目对照

核验口径：GitHub、raw.githubusercontent.com、api.github.com、registry.npmjs.org 访问成功；已剔除 404 的 `go-astilectron/astilectron`；403 的 npmjs 页面改用 registry API，wails.io 改用 GitHub 文档源码。

| 项目 | 定位与关键能力 | URL | 适用性 |
|---|---|---|---|
| `egoist/mygo` | “Desktop apps in Go, with native UI or a web frontend”；单 Go 二进制、Pure Go no cgo；系统 WebView（WKWebView/WebKitGTK/WebView2）；可加载外部 URL 或嵌入 `frontendDist`；`mygo.Bind` 生成 TS client；`TrustedOrigins`；签名/公证/增量更新；v0.10.0、Go 1.27.3+ | https://github.com/egoist/mygo ; https://raw.githubusercontent.com/egoist/mygo/main/README.md ; https://raw.githubusercontent.com/egoist/mygo/main/docs/frontend.md ; https://registry.npmjs.org/mygo-cli/latest | A/B 主选。但极年轻（2026-09 创建、56 开放 issue），README 的 Go 1.27 与 go.mod 的 1.27.3 不一致，必须锁版本 |
| `wailsapp/wails` | “wrap both Go code and a web frontend into a single binary”，v3.0.0 Stable；系统 WebView、自动 TS 定义、可加载外部 URL；37.2k stars | https://github.com/wailsapp/wails ; https://raw.githubusercontent.com/wailsapp/wails/master/README.md | B 的备选，更成熟；不解决 C 的协议/沙箱问题 |
| `zserge/lorca` | 用已安装 Chrome 作 UI，不打包 Chromium；可加载本地 Web 服务；Go 函数暴露给 JS；最后推送 2024-08 | https://github.com/zserge/lorca | 最轻 URL 包装参照，偏旧，不推荐新用 |
| `webview/webview` | C/C++ 微小跨平台 WebView 底层库，Go binding 已迁出 | https://github.com/webview/webview | 只在自研壳时参考 |
| `tauri-apps/tauri` | Rust 后端 + WRY 系统 WebView，内置打包与自更新 | https://github.com/tauri-apps/tauri | 非 Go 参照，需 Rust，不适合本项目 Go 路线 |
| `he-music/HE-Music` | 真实 MyGo 迁移案例：Vue 3 + Go/mygo + 系统 WebView；首版不携带 Node 运行时，复用现有后端与登录方式 | https://github.com/he-music/HE-Music ; https://raw.githubusercontent.com/he-music/HE-Music/main/docs/plans/mygo-migration-log.md | 最接近 B 的模板；日志注明真实登录/音频/Windows 验收未完成，不能当完整验收 |
| `bitxeno/atvloadly` | 现有 Go 服务 + Vue 3，MyGo 只做菜单栏壳；把 Go 1.25 根模块与需 Go 1.27+ 的 desktop 模块隔离 | https://github.com/bitxeno/atvloadly ; https://raw.githubusercontent.com/bitxeno/atvloadly/master/desktop/README.md | 支撑“独立 module 隔离”策略；但它用默认浏览器打开 URL，不是 WebView 主界面 |
| `nexmoe/DayBee` | Electron → MyGo 迁移案例；以未改动的 Electron 源码 commit 为基线，52 个可见页面比对通过，但人工验收未完成 | https://github.com/nexmoe/DayBee ; https://raw.githubusercontent.com/nexmoe/DayBee/main/docs/migration-verification.md | 支撑“冻结基线、逐页比对、分阶段验收”方法论 |
| `socketio/socket.io` v4 协议 + Go 生态库 | `googollee/go-socket.io` 仅 v1.4 且 archived；`karagenc/socket.io-go` 支持 v3/4 但缺服务端 ack；`jimbertools/gosf-socketio` 无 ACK | https://github.com/socketio/socket.io/blob/main/docs/socket.io-protocol/v4.md ; https://github.com/karagenc/socket.io-go | C 的最大技术风险：现成库不完整，可能需自研 Engine.IO v4 或改前端 socket 层 |
| `quickjs-go/quickjs-go` 等 | QuickJS 沙箱候选，但 MyGo 默认 `CGO_ENABLED=0`，cgo 方案破坏无 cgo 交叉编译 | https://github.com/quickjs-go/quickjs-go | C 的第二大风险：BOT 沙箱无零成本等价物，建议保留 Node sidecar 或放弃托管 BOT 工作台 |

反面结论：未找到零改造指向任意既有 Node.js 前端/服务、MyGo 一键打包且保留完整 Node 运行时的可核验案例。上游 `examples/embed-webview` 只是加载示例 URL。

## 3. 阶段 A：隔离 MyGo POC

- **目标**：证明“能开窗 → 加载本地 HTTP 页面 → JS↔Go binding 往返 → 构建可启动的 Windows exe”，并提前暴露 `crypto.subtle` 与 WebSocket 两项不确定性。
- **范围**：只在 `D:\4-player-junqi\workspace\mygo-poc` 新建独立目录，不碰 `code/siguo-junqi`，不引入账号/权重/房间数据。
- **命令链（来自已核验 README）**：
  - Web 模板：`npx mygo-cli init my-app` 或 `bunx mygo-cli init my-app` → `bun run dev` → `bun run build`。
  - Native UI 模板（独立跑，不与上面串用）：`go run github.com/egoist/mygo/cmd/mygo@latest init -template native my-app` → `go tool mygo dev` → `go tool mygo build`。
  - `mygo doctor`；记录 Go / mygo-cli / Bun / WebView2 版本；`mygo.Bind` + `mygo generate` 做一次往返；用 `devUrl` 指向已存在的本地 HTTP 地址；生产构建用绝对 URL。
- **验收线**：① dev 模式加载外部本地 URL；② 生产 exe 加载绝对 URL；③ binding 往返成功；④ `mygo build` 产物可启动；⑤ WebView2 中 `crypto.subtle` 可用且 WebSocket 连通。任一不过，B/C 不得启动。
- **授权点**：新建 workspace 目录、锁定 Go/mygo 版本、允许安装 CLI。不涉及主工程改动。

## 4. 阶段 B：MyGo 桌面壳加载现有同源 Web 应用

- **目标**：壳只负责“拉起/停止 Node 服务 + 开窗指向同源 URL”；前端业务零改动，复用全部协议与数据语义。
- **范围**：
  - MyGo 侧：窗口打开 `http://localhost:3000`（或现有 HTTPS 域名）；Go binding 只做进程生命周期与状态查询；处理端口冲突/崩溃重启；退出时优雅停服并 flush。
  - 配置侧：保持 `SIGUO_DATA_DIR`、`SIGUO_HISTORY_DIR`、`SIGUO_ROOMS_FILE`、`SIGUO_PICTURES_DIR`、`ACCOUNTS_FILE`、`ADMIN_KEY` 等环境变量语义；`ALLOWED_ORIGINS` 与 Origin/Host 校验匹配 WebView URL。
  - 前端侧：零业务改动；确认 `crypto.subtle`（`http://localhost` 是安全上下文，局域网 IP 不是）、WebSocket 两 transport、通知/剪贴板/下载行为一致。
  - 登录：推荐壳内登录一次；token 存 `localStorage['junqi-auth']`、7 天、服务端内存 session 重启失效。dev 与生产 origin 不同，登录态不互通。
- **验收线（不可缩水）**：
  1. 加密握手与 `/api/secure` 往返通过；
  2. Socket.IO `sealed` 事件 + 带 timeout ack 正常，两 transport 均可连；
  3. 完整链路：登录 → 大厅聊天 → 一场 2/4 人军棋（布阵 + 走子 + 撤回/和棋路径之一）→ 一个 BOT 座位 → 聊天图片上传；
  4. 暗棋信息过滤正确（`serializeRoom` 的 `type` 下发逻辑）；
  5. 退出落盘后重启数据不丢；
  6. `npm test` 仍为 114 项 / 110 通过 / 4 失败，失败名固定为 `test/admin-chat2512.test.js:30`、`test/auto-draw.test.js:26`、`test/features-233.test.js:20`、`test/features-245.test.js:10`。
- **需拍板**：是否接受 Node 后端长期共存；壳内登录 vs token 注入（推荐前者）；端口固定 vs 动态；是否做代码签名/安装包；是否允许随包分发 Node 运行时。

## 5. 阶段 C：服务端 Go 化（仅硬约束触发）

- **双尖刀 Spike（5–10 人日）**：
  1. Go 侧 Engine.IO v4 + Socket.IO v4 服务器协议（websocket/polling、房间/广播、服务端 ack）与现有前端逐事件互操作；
  2. QuickJS 沙箱替代（cgo quickjs / wazero+quickjs-wasm / Node sidecar）与每座位隔离、堆限制、中断语义。
  - Spike 不过即停止，不为迁就 Go 去改前端 socket 层。
- **模块排期（合计约 74–111 人日）**：HTTP/路由 4–6、鉴权/会话/限流 4–6、加密通道 4–6、Socket.IO 40+ 事件 12–20、规则引擎 8–12（保留 `game.js` 作黄金参考）、房间状态机 10–16、持久化/图床 5–8、BOT 10–18、分析 Worker 4–6、前端兼容与端到端 10–16、Python 训练链适配 3–5。砍掉斗地主/德州扑克/复盘/托管 BOT 工作台后仍约 45–60 人日。
- **验收线**：① 加密逐字节互操作；② Socket.IO 事件/ack 全量兼容；③ `game.js` vs Go 规则差分测试全绿；④ 老账号/房间/图床数据可读；⑤ 43 个 JS 测试 + 2 个 Python 测试的行为等价证明。任一不过不可交付。
- **需拍板**：功能冻结范围、是否接受阶段性功能回退、是否允许改前端协议层、模型推理是否一并 Go 化（建议不绑定本阶段）。

## 6. 阶段 D：模型推理 Go 化（用户决策新增，需单独预注册）

- **目标**：让 Go 桌面端具备本地/远程模型推理能力，同时不破坏严格暗棋信息边界。当前最终模型仍是 `workspace/train-p1-02/junqi_iter400.pt`，融合权重仅为 ignored 实验产物。
- **范围**：
  1. 从 raw state_dict 导出可部署格式（现有 `export_junqi_onnx.py` 为 opset 17、`dynamo=False`，但其硬编码 `junqi_rtx5070ti_latest.pt`，需改为显式输入路径并单独登记导出 manifest）；不得把导出称作“重新编译”。
  2. 输入投影适配：`train_junqi_5070ti.py` 的 `obs[16:28]` 暴露盟友真兵种，与 `BOT_API.md:171` 冲突。Go 推理前必须做严格暗棋投影，并在 `neural-bot/test_info_boundary.py` 新增 `test_ally_type_hidden` 回归。
  3. Go 推理运行时：ONNX Runtime Go binding 或纯 Go 实现的可行性 Spike；需记录延迟、显存/内存、batch=1 下的确定性与数值容差。
  4. schema 适配：外层 raw state_dict（154 键）与 `neural_bot.py:220-235` 期望的 `{nodes, model, optimizer, trained_games}` 不兼容；需明确 Go 端直接消费 ONNX 还是先做格式转换。
- **验收线**：① 同一批 obs 在 Python 与 Go 推理下 top-1 动作一致或数值差在预注册容差内；② 严格暗棋投影回归通过，盟友暗子 `type=null`；③ `npm test` 仍为 114/110/4 且失败名集合不变；④ 不把未达 65% 的模型接入生产默认走子，是否接入由 P2-01 单独决策。
- **授权点**：导出文件落地路径、是否允许 ONNX/权重复制到发布目录、Go 推理依赖选型、是否允许改 `test_info_boundary.py` 与 `export_junqi_onnx.py`。任何上线切换需另行签字。

## 7. 风险与不做清单

**主要风险**

- MyGo v0.10.0 极年轻、版本密集、文档 Go 版本不一致 → 锁 Go 与 mygo-cli 版本，保留 Wails 退路。
- WebView 限制：Windows 10 需 WebView2 Runtime；Linux 需 WebKitGTK 4.1；不用自定义 scheme 承载业务，统一 loopback HTTP/同源 HTTPS；`mygo.WebViewAvailable()` 探测。
- 信任边界：外部页面不能默认调 Go 方法，需 `TrustedOrigins`；dev/生产 origin 不同导致本地存储不互通。
- 会话语义：内存 session 7 天且重启失效，桌面壳重启后重新登录是预期行为。
- 跨平台：签名与安装包需对应平台工具；iOS/Android 不适用 `CGO_ENABLED=0` 规则。
- C 的协议/沙箱缺口与训练链断点：`self_play_env.mjs` 直接 import `server/game.js`，Go 化不得删除 JS 规则实现。

**不做（红线）**

1. 不改测试断言、不为刷绿改 4 个已知失败用例；基线固定 114/110/4。
2. 不提交权重/derived 产物；融合权重不导出、不上线；最终模型仍是 `junqi_iter400.pt`。
3. 不提前切换线上服务；A/B/C 全验收并经用户签字前不改服务指向、不停旧进程。
4. 不把 MyGo 当通用编译器；不声称 Node 服务端被“重新编译”；不用已归档的 `go-astilectron`。
5. 不使用 404/403 未核验来源作为决策依据。

## 8. 待用户拍板的四项（已确认，记录备查）

1. **是否接受 Node 后端长期共存？** 接受则 B 为终点，C 不立项；不接受才进入 C。
2. **是否要求 Socket.IO 协议兼容（前端零改动）？** 要求则 C 需自研/补齐 Engine.IO v4 与服务端 ack；不要求则需改前端协议层并重新评估安全边界。
3. **是否要求桌面端离线？** 要求则必须本地 Node 服务 + 本地 WebView 运行时 + 本地数据目录；不要求则同源 HTTPS 域名更省事。
4. **是否要求 Go 模型推理替换 Python？** 建议桌面化与模型 Go 化解耦；若要求需单独立项，不得并入 A/B。
