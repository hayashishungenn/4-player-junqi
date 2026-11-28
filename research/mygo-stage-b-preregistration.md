# 阶段 B 预注册：MyGo 桌面壳加载现有同源 Web 应用（2026-11-27）

状态：**已执行，9 项验收均有证据支撑，工程验收通过；最终上线签字仍属用户**。壳实现与逐项证据见 `research/mygo-stage-b-result.md`。第 3 项由 Windows UIA 驱动真实 WebView 完成（CDP 方案因权限拦截未使用）；第 4 项在双账号 `room-state` 上完成字段断言；第 6 项在历史快照 worktree 复现 `114/110/4`。执行与提交仍需按文末约束处理。

## 1. 目标与边界

- 目标：证明 MyGo 壳可以在**不改前端业务代码**的前提下，拉起并加载隔离的现有 Node Web 服务，完成登录 → 大厅 → 一局军棋 → BOT 座位 → 图片上传的关键链路。
- 范围：只在 `workspace/mygo-desktop/`（壳代码）与 `workspace/mygo-desktop-data/`（隔离数据）实施；`code/siguo-junqi/` 只读引用，不改测试、不改断言、不改服务器默认行为。
- 端口：壳启动的 Node 服务使用独立端口 `3107`，不得使用线上默认端口；只监听 loopback，若服务实际绑定到 `0.0.0.0` 且无法改为 loopback，阶段 B 判为 NO-GO 并停止。
- 数据：账号、房间、历史、图片等全部落在 `workspace/mygo-desktop-data/`；启动时若发现该目录外的数据文件被写入，立即停止并报告。
- 线上：不停旧进程、不改服务指向、不复用线上 `ADMIN_KEY` 或任何真实凭据；演示账号仅由隔离目录中的临时数据生成。

## 2. 壳的最小功能

1. 启动前检查端口 `3107` 是否空闲；若已被占用，**不杀进程、不抢占**，显示错误并退出。
2. 以固定工作目录和隔离环境变量启动 Node 服务；子进程 stdout/stderr 写入 `workspace/mygo-desktop-data/launcher.log`。
3. 轮询 `http://127.0.0.1:3107/` 直到返回 200 或超时（建议 30s）；失败时展示错误页，不打开空白窗口。
4. MyGo 窗口加载绝对 URL `http://127.0.0.1:3107/`，并设置 `PageOptions.TrustedOrigins` 为该 origin。
5. 绑定 `Desktop.Status()` 返回服务 PID、URL、ready、数据目录和最近错误，供页面/日志核对。
6. 应用退出时通过服务自身的优雅停止路径关闭子进程并 flush；若服务没有可核验的优雅停止路径，停止条件记为“未满足”，不得写“优雅退出”。

## 3. 验收线（不可缩水，全部需有日志或截图证据）

1. 加密握手与 `/api/secure` 往返通过。
2. Socket.IO `sealed` 事件与带 timeout 的 ack 正常；polling 与 websocket 两个 transport 均可连。
3. 完整链路：登录 → 大厅聊天 → 一场 2/4 人军棋（布阵 + 走子 + 撤回/和棋路径之一）→ 一个 BOT 座位 → 聊天图片上传。
4. 暗棋信息过滤正确：`serializeRoom` 的 `type` 下发逻辑未被壳或前端协议改动绕过；未公开的棋子对对手仍不可见。
5. 退出落盘后重启数据不丢：同一隔离目录下重复启动，账号/房间/聊天图片仍可读。
6. `npm test` 按测试名判定仍为 114 项 / 110 通过 / 4 失败，失败名固定为 `test/admin-chat2512.test.js:30`、`test/auto-draw.test.js:26`、`test/features-233.test.js:20`、`test/features-245.test.js:10`；Python `unittest discover` 56 项通过；不改断言、不新增失败。
7. 壳构建产物 `mygo build` 可启动，并加载隔离 URL；生产 exe 的 `TrustedOrigins` 生效。
8. 主工程 git 状态中除既有未跟踪 `research/*.md` 外无新增改动；`git diff -- results/` 为空；`workspace/`、`results/derived/` 与任何权重/账号数据仍被忽略。
9. 阶段 A 的 WebView2 基础能力复验：`crypto.subtle` 可用、WebSocket 连通、binding 往返成功。

任一验收项失败即写 NO-GO；不得用“前端看起来能用”替代逐项证据，不得为刷绿修改测试断言。

## 4. 证据规范

- 每次运行写 manifest：日期、git HEAD/dirty、完整 cmdline、Node/MyGo/Go/WebView2 版本、端口、隔离数据目录、服务器与壳源码 sha256、关键日志/截图 sha256。
- 产物放 `workspace/mygo-desktop-data/evidence/`（ignored），不入库。
- 结论文档放 `research/mygo-stage-b-result.md`（未授权不提交），字段：每项判据、实测、证据路径 + sha256、判定 GO/NO-GO、未验证项。

## 5. 明确不做

- 不把阶段 B 当成 Go 化终点；用户已选择“必须 Go 化”，阶段 C 仍需独立立项。
- 不实现/声称兼容 Socket.IO v4 协议、QuickJS BOT 沙箱、模型推理 Go 化；那是 C/D 的范围。
- 不改 `max_steps`、训练配置、模型权重或线上默认走子。
- 不提交权重、derived、账号/房间/棋谱/图片或任何含真实用户数据的文件。
- 不在用户签字前切换线上服务或停止线上进程。
