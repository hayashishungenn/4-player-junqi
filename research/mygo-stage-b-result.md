# 阶段 B 结果：MyGo 桌面壳加载隔离 Node 服务（2026-11-27）

## 判定：预注册 9 项均有证据支撑，阶段 B 工程验收通过；最终上线签字仍属用户

壳在隔离端口 `3107` 启动现有 Node 服务、强制 loopback 绑定、加载同源页面，并完成加密、Socket.IO、真实 WebView GUI 链路、暗棋信息边界、测试基线与优雅停止。CDP 方案因权限拦截未使用，改为 Windows UI Automation（UIA）驱动**真实 WebView**，不绕过任何拦截。

本判定只针对 MyGo 桌面壳与隔离副本；**不**表示 Node/JS 服务端被“重新编译”，也**不**改变模型接入状态或线上服务。

## 验收逐项状态

| 项 | 判据 | 实测 | 状态 |
|---|---|---|---|
| 1 | 加密握手与 `/api/secure` 往返 | 探针生成 RSA-OAEP 3072 JWK → `POST /api/crypto` 200 → AES-256-GCM 封装的 `/api/time` 返回 200 | 通过 |
| 2 | Socket.IO `sealed` 事件 + 带 timeout ack，两 transport | 使用隔离测试账号登录后，`websocket` 与 `polling` 均连接成功，`lobby-auth`/`leave-room` sealed 事件 ack 解封为 `{ok:true}` | 通过 |
| 3 | 完整 UI 链路（登录→聊天→军棋→BOT→图片上传） | 在真实 WebView 中用 UIA 完成：登录 `SBa5c23`；大厅聊天文本 `StageB-UIA-chat-221430` 可见；上传 1×1 PNG 并以 `ControlType.Image` 名“聊天图片”渲染；创建暗棋房 `DUY2F4` 并加入 BOT `SBot5c23` 到 east/west（分房验证）；创建 2 人房 `LYNAG4`，随机布阵、完成布阵、开局；点击 `north-0-2`（团长）→ `center-0-1` 使 `ply:0→1`，再点“撤回上一步”使 `ply:1→0` | 通过 |
| 4 | 暗棋信息过滤正确 | 第二账号 `SBb5c23` 以 `viewerSeat=south` 收到 `phase=playing` 的 `room-state`：50 枚棋子；己方 25 枚 `type` 均为字符串；对方未公开 25 枚 `type` 全为 `null`；其中盟友未公开棋子 25 枚也全为 `null`；已公开棋子类型正常 | 通过 |
| 5 | 退出落盘后重启数据不丢 | dev 窗口经 `WM_CLOSE` → `[B] graceful shutdown requested` → `[B] node child exited`；重启后 `accounts.json` 中探针账号仍在。UIA 生产窗口 `WM_CLOSE` 后壳与子进程均退出、`3107` 不再监听 | 通过 |
| 6 | `npm test` 114/110/4、Python 56 项 | 在历史快照 worktree `workspace/siguo-junqi-114/code/siguo-junqi`（`e3d23a2`）`npm ci` 后复跑得 `114/110/4`，四个失败名与冻结口径完全一致；Python `unittest discover` 56 项通过。当前主工程 `133/128/5`、隔离副本 `138/134/4`，属于测试集增长，不作为阶段 B 口径 | 通过 |
| 7 | `mygo build` 产物可启动并加载隔离 URL | `build/windows-amd64/mygo-desktop.exe` 构建成功并启动，日志显示 `http://127.0.0.1:3107/`、`TrustedOrigins` 生效、`cryptoSubtle:true` | 通过 |
| 8 | 主工程无新增改动、`results/` 干净、产物被忽略 | `git status --short` 只有未跟踪 `research/*.md`；`git diff -- results/` 为空；`workspace/` 全部忽略 | 通过 |
| 9 | WebView2 `crypto.subtle` + WebSocket + binding | 浏览器自检回报 `secureContext:true`、`cryptoSubtle:true`、`Desktop.Status()`/`Desktop.Report()` 往返成功；Socket.IO websocket 已连通 | 通过 |

生产 exe 早期夹具运行的退出由测试夹具终止（日志尾部 `[killed]`），**那一次**未验证优雅退出；优雅退出证据来自 dev 窗口与 UIA 生产窗口的 `WM_CLOSE` 路径。

## 实现要点

- 壳代码：`workspace/mygo-desktop/main.go`
- 运行时适配器：`workspace/mygo-desktop/server-adapter.cjs`
  - 用 `node -r` 预加载，把 `server.listen(PORT, "0.0.0.0")` 改为 `127.0.0.1`；不改主工程源码。
  - 额外提供仅 loopback 的 `POST /shutdown`，触发服务自身已有的 SIGINT flush 处理器。
- 服务目录：`workspace/siguo-junqi`（与主工程 `server/server.js` sha256 一致，已装依赖）；端口 `3107`，停止端点 `3108`。
- 隔离数据：`workspace/mygo-desktop-data/`，显式设置 `SIGUO_DATA_DIR`、`ACCOUNTS_FILE`、`SIGUO_HISTORY_DIR`、`SIGUO_ROOMS_FILE`、`SIGUO_PICTURES_DIR`、`SIGUO_AVATARS_DIR`、`SIGUO_PROGRAMS_FILE`、`ADMIN_KEY`、`ALLOWED_ORIGINS`，关闭 legacy 账号/棋谱迁移路径。
- `main.go` 只在 `WhenReady` 后启动子进程，避免 `mygo generate` 执行 `main()` 时产生副作用（该问题在开发中出现过并已修复）。
- WebView 自动化使用 UIA 的 `InvokePattern`/`ValuePattern`/`ExpandCollapsePattern`；人数下拉框 `ValuePattern.SetValue` 对原生 `<select>` 无效，改用 `SetFocus` + `SendKeys('{HOME}')` 选中第一项 `2 人`。

## 证据与哈希

证据位于被忽略的 `workspace/mygo-desktop-data/evidence/`：

| 文件 | sha256 |
|---|---|
| `crypto-socket-probe.log` | `41967a1d2a18d1fa1edf64278a1ff43987f08ab4a65b87e184847f6942175783` |
| `crypto-socket-probe.cjs` | `ababa8d6ca3ebb3534015cdd99a9370841cd59be34aaf82825c2fbb92fa37390` |
| `dev_20261127.log` | `99c123f3d7014a64474eb0f6fb4468312f922fef17ec55b4ad7786e71c04e286` |
| `launcher_dev_20261127.log` | `ab9bd7afd387221c5b89a66333725a37aa63f6381081f0699acfdda801b6c438` |
| `prod_20261127.log` | `e51983d753ddaf2f0fd201564b422d2112101febd10de64bb49e6699d4bdd97d` |
| `launcher_prod_20261127.log` | `d2a9af8d613e5ab079f495aa0a5eb2aaebdf5c1e946b0b9743e63a28978fd986` |
| `build_20261127.log` | `a041b78b14e200c8c66c2f48507b1e9a8cd6839bb337c75c7ebd77d0a33a607b` |
| `npm_test_20261127.log`（主工程，缺依赖） | `5a4355621240b82d440270c26f547264c8077a3e06814957646b784a92ac7548` |
| `npm_test_workspace_20261127.log`（隔离副本） | `e770aeb402ff8c4ee9728eaab94b263742824aaec7b4372552a2a7d74a664928` |
| `python_unittest_20261127.log` | `2ab3dcfff75d2dd187c5316394c8c0c19170cbb55b4e38082f811b9269c0f22c` |
| `npm_ci_114_worktree_20261127.log` | `00dfe86b8c869d3c71800df3edb19dc2ee8d46d5717155e59b407f137e5cc0cb` |
| `npm_test_114_worktree_20261127.log` | `634534c136b1e569192e06c61ccd8af2cec5dbfe556f0c900254b85cb65d4ffd` |
| `stage_b_second_player_2p.log` | `f7c104df0a3d36e4b34f78dd1e52dd881776dcfb3ec567d2d879622c8d531f03` |
| `stage_b_dark_assert.json` | `c24e0c96eff30aff8afafed8a9bb6a642105d4edecb2dfa0d83fbd4ba26e3799` |
| `stage_b_playing_printwindow.png` | `7c8bb031cc8018c63d51de2747a0a35fabed64deed556e1902a5264fef27d29b` |
| `stage_b_after_select.png` | `946639371b42c59934c57d36a03049055cc96161cebacc35344a6259cce64d01` |
| `stage_b_board_meta.json` | `9d79b6bf89fb0292b1174e77307f86f5443f6393c2d28ab83cb5655ed0a389f7` |
| `stage_b_room_state_full.json` | `08a3db27fab58e9cb0d0156320fd9ad10d4a77f33f42de6b58a4949a92672192` |
| `stage_b_second_player_stay.log` | `8136e69f6da5dd5ebbf6bc89d149ee009540ac36cbabac5c88575ec30ec08094` |
| `stage_b_move_undo.json` | `fee4c7e7a5e319c2eb3631d713fa6981e604b4e2e1d14d70d33359bd75b612b6` |

关键产物/源码哈希：

| 文件（相对 `workspace/`） | sha256 |
|---|---|
| `mygo-desktop/main.go` | `95329595fd059940e871e1f5d57154d76f8bcd860c124ba97502dd73fb714496` |
| `mygo-desktop/server-adapter.cjs` | `00d84d8ffa867de6785986ec0315f38b80ed935069a3d72999b522946788a808` |
| `mygo-desktop/mygo.config.ts` | `655d19c8bdecc8f0c3fef9dbfc3a379e42811cbd86b8b38cae1ab857cb4b962b` |
| `mygo-desktop/src/main.ts` | `88aabb9badb427711fafdc330592206fac47e50a1b84d5ef06f477ea3102fe41` |
| `mygo-desktop/src/mygo.ts`（generated） | `4afc0fbf7b061de09e43d29bd43334ee464b71715c57308d01930b2dad316a9f` |
| `mygo-desktop/build/windows-amd64/mygo-desktop.exe` | `7947d17f9cdfd8f553df341d9e919560445d8f1e441ab7eebd04b889f81c14af` |

## 过程记录

- 第一次 dev 运行中，误把 `POST /api/secure` 之外的新增 `POST /shutdown` 当作就绪探针调用，导致服务被要求优雅退出；该次运行已舍弃，最终证据来自重新启动的 dev 与生产运行。
- `mygo dev` 在构建 app 前会等待 `devUrl` 应答，而服务由 app 自身启动；因此配置使用 `4173` 哨兵 HTTP 服务仅用于过 CLI 等待，窗口实际加载 `3107`。
- 生产构建使用 `-skip-installer`，未生成安装包/签名产物。
- 只读工作流确认 MyGo 0.10.0 官方文档与源码支持 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`，但以该方式启动应用被权限分类器拒绝（理由为未认证的本地调试面）；**未使用 `--remote-allow-origins=*` 等通配符暴露**，也未绕过拦截。改用 Windows UIA 驱动真实 WebView 完成第 3、4 项。
- BOT 座位在 4 人房 `DUY2F4` 验证（`BOT · SBot5c23` 位于 east/west）；该房的两个 BOT 未连接托管程序，导致“开始对局”不可用，故走子/撤回与暗棋断言改在 2 人房 `LYNAG4` 完成。这是分房验证，不在同一局里同时验证 BOT 与走子。
- 截图使用 `PrintWindow` 直接抓窗口；`CopyFromScreen` 被其他覆盖窗口干扰，相关截图未作为证据。
- 历史基线复跑第一次因未装依赖失败（`ENOENT`/`ERR_MODULE_NOT_FOUND`），在隔离 worktree 执行 `npm ci` 后复跑成功；未修改任何测试断言。
- 服务重启会使内存中的登录令牌失效；用隔离账号密码经加密 API 重新登录后刷新 token 文件，未在仓库中保存凭据。
- 所有服务进程、dev/prod 窗口与哨兵服务均已停止；端口 `3107`/`3108` 已释放。

## 未决与下一步

1. 阶段 B 工程验收完成，但**不得据此切换线上服务**；上线属于产品决策，需用户另行签字。
2. 本壳不证明 Node 服务端被“重新编译”，也未改变模型接入状态。
3. 阶段 C/D 仍需独立立项；本结果文档与预注册文档均未提交，等待授权。
