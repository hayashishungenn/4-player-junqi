# CR-03 执行结果：关窗、写盘与重启

- 任务编号：CR-03（P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr02-result.md`；候选 EXE 仍为 CR-02 构建的 `cf7de5b9…`，本轮只新增测试，不改生产代码
- 状态：**验证通过，可进入 CR-04**；预览版仍受 CR-04～CR-06、CR-11 阻塞。未提交、未推送、未切换线上服务。

## 1. 验证对象

- `main.go` 的 `OnWillQuit → Desktop.requestQuit → Launcher.Stop` 与 `Retry → Restart` 路径。
- `internal/launcher/launcher.go:384` 的 `Stop()`：先通过带令牌的 shutdown 端点请求服务自身 SIGINT，等待**本生命周期的子进程**退出；5 秒超时才 `Kill()`，并记为 `timeout-killed`。
- `code/siguo-junqi/server/server.js:2198-2206`：SIGINT/SIGTERM 时 `Promise.allSettled([saveRooms.flush(), saveAccounts.flush(), saveLobbyModeration.flush(), hosted?.flushSave?.()])`，成功后 `exit(0)`，失败 `exit(1)`。本轮只读引用，未修改。

## 2. 新增测试与结果

新增 `internal/launcher/cr03_integration_test.go`，并在 `launcher_test.go` 追加强制停止用例。

| 用例 | 覆盖点 | 结果 |
|---|---|---|
| `TestCR03GracefulFlushAndRestart` | 真实隔离 Node 服务 + 真实 `server/server.js`；新建加密通道注册账号 → 正常 Stop → 账号文件保留且无 `.tmp` → 端口释放 → Restart → 账号仍在且重复注册返回 409 → 再次 Stop | 通过 |
| `TestStopRecordsTimeoutKillSeparately` | 子进程忽略 SIGINT；Stop 走 5 秒超时后 kill；状态为 `timeout-killed` 且记录子进程退出，不冒充 graceful；二次 Stop 幂等 | 通过 |
| 既有 `TestStopIsIdempotent` | 已停止后重复 Stop 不改变 `stopResult` | 通过 |
| 既有 `TestRestartStopsPreviousChild` | 重试先停旧 PID 再启新 PID，旧进程有签名退出标记 | 通过 |

`TestCR03GracefulFlushAndRestart` 使用与 `public/secure.js` 相同的 RSA-OAEP 3072 → AES-256-GCM 信封和 AAD（`client-v1`/`server-v1`），因此走的是服务端真实注册接口，而非绕过加密层的测试后门。所有端口为临时回环端口，数据目录为 `t.TempDir()`，账号名 `cr03probe` 仅存在于临时目录，未写入线上或跟踪目录。

## 3. 命令与证据

| 命令 | 结果 | 证据 |
|---|---|---|
| `gofmt -w internal/launcher/*.go && go test ./...` | `internal/launcher` 通过（含 CR-03 新增用例），耗时约 9.3s | `results/derived/mygo-review-cr03-gotest.log` `fb2e48eafbb4b24acb5e32111dc16ce9980fd3595faf65d92b9a4ba9dbfd49b4` |

文件哈希：

| 文件 | SHA256 |
|---|---|
| `code/mygo-desktop/internal/launcher/cr03_integration_test.go` | `548c43b49703898fb934e433c090d5499959e4f65d2efc6a8f18486a78281d9e` |
| `code/mygo-desktop/internal/launcher/launcher_test.go`（CR-03 后） | `d0c3320a8785cd6a4ad5095b77b5e21385056fb3c9569aa7557c14cc376fcb3b` |

测试后 3000/3107/3108/5173 无监听；`git diff -- results/` 与 `git diff --check` 均为空。候选 EXE 未重建，因此 CR-02 记录的 EXE 哈希仍是当前候选。

## 4. 剩余风险

- 本轮未启动真实 MyGo 窗口；`OnWillQuit` 到 `Stop()` 的绑定调用链通过代码审查确认，但真机“点关闭按钮”证据留 CR-11。
- 强制停止用例验证 launcher 记录与进程退出，不验证业务数据在 kill 场景下的完整性；设计上该场景明确不称为 graceful。
- 服务器 flush 的四个 writer 中 `hosted?.flushSave?.()` 依赖运行时是否初始化；本轮注册账号只覆盖 `saveAccounts.flush()`，其余 writer 的持久化语义不在本任务断言范围。
- 未提交、未推送。

## 5. 结论

CR-03 的正常关窗落盘、重启数据保留、超时强杀独立标记与停止幂等均有可复验证据，**可进入 CR-04（暗棋、观战与报告权限）**。

## 5. 复核补正（2026-11-28）

原第 1 节声称 `Stop` 结果稳定为 `StateStopped`，但 `launcher.go` 的 `finishReady` 错误分支缺少 stopping/stopped 守卫，迟到的就绪失败可覆盖停止状态（详见 CR-02 补正）。该竞态已在 `launcher.go` 修复并补测；CR-03 的 flush 与超时 kill 结论不变。
