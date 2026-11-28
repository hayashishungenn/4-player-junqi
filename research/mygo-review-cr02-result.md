# CR-02 执行结果：修正启动、就绪和配置判断

- 任务编号：CR-02（P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr01-baseline.md`，外层 HEAD `957331079648693e574c00401a8ded8cb7927b81`
- 候选：**无提交**；改动在未跟踪的 `code/mygo-desktop/`
- 状态：**代码与自动化验证完成，可进入 CR-03**；预览版仍受 CR-03～CR-06、CR-11 阻塞。未提交、未推送、未切换线上服务。

## 1. 审查发现

以 `workspace/mygo-desktop/main.go` 为对照，以下问题在阶段 B 实验壳中存在；本轮在可跟踪候选 `code/mygo-desktop/` 中修正，实验壳按 CR-01 结论只作视觉参考，不修改、不作为构建输入。

| 编号 | 问题 | 候选中的修正 |
|---|---|---|
| CR-02-F1 | `pollReady` 只检查 HTTP 应答；端口预探测后可能被别的进程占用并作答，错误实例也会被判 ready | `launcher.go:56` 的 `checkIdentity` 带停止端口令牌校验 `pid`、`servicePort`、`serviceBound`；`launcher.go:283` 必须身份与 `/health` 同时通过才 `finishReady(nil)` |
| CR-02-F2 | 迟到的健康应答可在子进程退出后把状态改回 ready | `launcher.go:329` 只在 `StateStarting` 接受成功；状态已变则保留新状态并让 `WaitReady` 返回“忽略迟到”错误 |
| CR-02-F3 | 子进程退出后 `Status.Ready` 仍可能为真 | `launcher.go:273-274` 的等待协程在 `Starting/Ready` 且非停止中立即置 `StateFailed`；新增 `TestUnexpectedExitAfterReadyResetsStatus` |
| CR-02-F4 | `Start` 可被重复调用，旧子进程失去引用 | `launcher.go:168` 在 `Starting/Ready/Stopping` 拒绝重复 `Start`；`Restart` 仍是唯一重试入口 |
| CR-02-F5 | 适配器不能证明服务端口由本子进程绑定 | `adapter.cjs:14,26,38,51,56` 在 `net.Server.listen` 的 `listening` 事件置 `serviceBound`，并通过带令牌的 `/identity` 暴露 `pid/servicePort/serviceBound` |
| CR-02-F6 | Dev 端口、代理目标、窗口地址分散硬编码，且 `SIGUO_DESKTOP_URL` 可在正式模式覆盖窗口地址并导致 binding 源不被信任 | `vite.config.ts` 从 `SIGUO_DESKTOP_PORT`/`SIGUO_DESKTOP_DEV_PORT` 推导代理与监听端口；`mygo.config.ts` 从 `SIGUO_DESKTOP_DEV_PORT`/`SIGUO_DESKTOP_DEV_URL` 推导 `devUrl`；`config.go:90` 仅允许 `SIGUO_DESKTOP_SKIP_SERVICE=1` 时使用 URL 覆盖，并把窗口 origin 加入 `TrustedOrigins`；`main.go` 使用该列表 |

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `code/mygo-desktop/main.go` | `8b8d545ba5d436c30cb3366f08c264c6afa210fbaa4cdbd9d527b6cc8883ab5a` |
| `code/mygo-desktop/internal/launcher/launcher.go` | `29f56d48a1b7a2e81e4a102e67a4a8d23aba1ba5330a07a096d5acb7d063c2e1` |
| `code/mygo-desktop/internal/launcher/config.go` | `e928af79aa7b2b32ce17717c50ca05c9382fde88d91da81a7c48b2a81519e767` |
| `code/mygo-desktop/internal/launcher/adapter.cjs` | `7da4db7d17a20c53cfb2d1c17e7edf12046e0ce1cb9bc89b1508a938333fa1a1` |
| `code/mygo-desktop/internal/launcher/launcher_test.go` | `39007ddd46a338e4386c9c3258521ca068236fcda99d8f45a24f4e6515519c54`（CR-02 冻结值；CR-03 追加用例后当前值见 `mygo-review-cr03-result.md`） |
| `code/mygo-desktop/internal/launcher/config_test.go` | `a9e5522bf9e910392e58fcf80c7de9122aba8b34cd0441e5d53ff6b54bb6bee6` |
| `code/mygo-desktop/vite.config.ts` | `28f5cbad5272ae7acd8b15fa44c821006423ca60673cd9bc6eefdba57cc8a900` |
| `code/mygo-desktop/mygo.config.ts` | `e94563309e7626bd3380f89f8607bb300849eeed9302dd9a0ab02eb4d823855d` |

`src/mygo.ts` 在 `bun run generate` 前后哈希均为 `2d15226eef7af26063e691756785faf864ac636695aeb4bd09462284078678e2`，binding 未变化。

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `gofmt -w internal/launcher/*.go main.go && go test ./...` | `internal/launcher` 通过；主模块无测试文件 | `mygo-review-cr02-gotest.log` `3aee6293baf8b2d44688fd24f4a83c18d4f9dfe9576a1c14b8af6b0c151bfde1` |
| `bun run generate` | 通过，binding 未变化 | `mygo-review-cr02-generate.log` `2c93a703db57d2dd0535c1cd282d771898d6a25a9c5818c1712af10fc922eb6f` |
| `bun run typecheck` | 通过 | `mygo-review-cr02-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `bun test src` | 41 通过 / 0 失败，251 断言 | `mygo-review-cr02-buntest.log` `feeba9d00d751ce62cc6721c49f3df815079a2dd0a234a9635cd1c74c0e4240b` |
| `bun run build:web` | 通过，58.45 kB JS / 7.70 kB CSS | `mygo-review-cr02-buildweb.log` `4c3dbbba35b76caf8742fd97bcda4040fecffd77475f58c4820e0fdf2d0ce871` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr02-mygo-build.log` `a3968c192ec906e132cdf41f5a2980a90837ffa2a0474e58c6a903cff183917e` |
| `cd code/siguo-junqi && npm test` | 133 项 / 129 通过 / 4 失败，失败名与 CR-01 冻结口径一致 | `mygo-review-cr02-npm-test.log` `d8a23e5b6791fb8078541d5215140405d9475a3f293c494932a7a814b03ea797` |

业务全量失败的测试名仍为 `test/admin-chat2512.test.js:30`、`test/auto-draw.test.js:26`、`test/features-233.test.js:20`、`test/features-245.test.js:10`；本轮未改断言、未新增失败。

候选 EXE：`code/mygo-desktop/build/windows-amd64/siguo-junqi-desktop.exe`，sha256 `cf7de5b939370e349a0eeed5f9b7ea0627857abde3daa3ba20ce427690ba5fa0`，大小约 11.5 MB；相对 CR-01 的 `3aeeb48d…` 已变化，原因仅为本轮 Go 启动逻辑与配置改动。

## 4. 自动化覆盖

新增/更新的 Go 测试覆盖：

- 端口占用：不启动子进程，错误含“已被占用”。
- `/identity` 校验：拒绝错误令牌、外来 PID、外来端口、`serviceBound=false`。
- 启动后提前退出：`WaitReady` 报错，`Status` 为 `failed`，`ChildExit` 与退出码 7 被记录。
- 服务超时：身份通过但 `/health` 持续 503，按 `ReadyTimeout` 超时并置 `failed`。
- 正常就绪：真实内嵌适配器 + fixture 子进程下身份、健康、PID 一致才置 ready。
- 重试：`Restart` 停掉旧 PID（签名退出标记可查）后启动新 PID，状态回到 ready 且 `stopResult` 不残留。
- ready 后被杀：状态立即回到 `failed`，`Ready=false`。
- 迟到成功：停止/重试后迟到的就绪结果不改变状态。
- 配置：任意工作目录下从 cwd/execDir 解析 `server/server.js`；Dev URL 覆盖仅在 `SKIP_SERVICE=1` 生效，且 trusted origins 包含 Vite origin。

服务超时测试使用 `Config.ReadyTimeout`（默认 30s，测试置 400ms），不依赖真实 30s 等待。所有测试子进程在 `t.Cleanup` 或显式 `Stop` 中退出。

## 5. 剩余风险

- 本轮未启动真实 MyGo WebView；`/identity` 由内嵌适配器在真实 Node 子进程中回答，但未采集真机窗口证据，留 CR-11。
- `serviceBound` 只证明本子进程收到了 `listening` 事件，不等价于对端口归属做 OS 级 PID 校验；端口预探测 + 令牌身份 + 进程 PID 三者共同降低误判，但不宣称消除所有竞态。
- `workspace/mygo-desktop/` 实验壳的同类缺陷未修；它不是候选构建输入，不应被当作正式版证据。
- `npm test` 的 4 项失败与历史启动超时问题仍未修复；本轮只确认没有新增失败。
- 未提交、未推送；CR-03 起继续以同一候选源码与 EXE 为审查对象。

## 6. 结论

CR-02 的启动、就绪与配置判断已在可跟踪候选中修正并有自动化证据支持，**可进入 CR-03（关窗、写盘与重启）**。P0 项未全部关闭前不放行预览版。

## 7. 复核补正（2026-11-28）

`pollReady` 的三条失败路径都会调用 `finishReady`，但原错误分支没有 stopping/stopped 守卫：启动页关窗时 `Stop` 完成后，迟到的轮询错误可把 `StateStopped` 改回 `StateFailed`，并写入“服务进程提前退出”。现有测试均在 `WaitReady` 之后才 `Stop`，未覆盖该交错。

已修正：`finishReady` 对 `l.stopping || StateStopping || StateStopped` 一律拒绝迟到结果并仍关闭 `readyDone`；新增 `TestFinishReadyRejectsLateFailureAfterStop`。`go test ./...` 通过。详见 `research/mygo-review-final-recheck.md`。
