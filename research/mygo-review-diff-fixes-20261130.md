# 当前 diff 高深度审查修复登记（2026-11-30）

- 范围：工作树中 `code/siguo-junqi`、`code/mygo-desktop`、`tools/` 的全部未提交改动。
- 方式：高强度 diff 审查 → 逐条验证失败场景 → 对确认可修项直接落补丁 → 全量复跑。
- 复跑结果：服务端 `npm test` 148/148/0；桌面前端 `bun run typecheck` 通过、`bun test src` 88/88；`go test ./...` 全绿、`gofmt -l .` 无输出；改动的 Python 文件语法检查通过。

## 已修复（12 项）

| 文件 | 问题 | 修复 |
|---|---|---|
| `code/siguo-junqi/server/ddz.js:21` | 损坏 DDZ 存档隔离失败时仍以空数据启动，首次写入会覆盖原档 | 隔离重命名失败即中止启动 |
| `code/siguo-junqi/server/server.js:146` | 审核数据两阶段提交中途失败时，已替换文件不回滚，客户端收到 500 却部分落盘 | 逐文件记录原文，失败时按逆序恢复或删除 |
| `code/siguo-junqi/server/server.js:75` | 30 分钟清理移除房间后不清 socket 成员、不广播大厅，客户端卡在死房间 | 清理时通知并清除相关 socket，广播大厅 |
| `code/mygo-desktop/src/chat-view.ts:172` | 撤回消息按 `id + recalled` 作键，导致同一消息重复显示且原文残留 | 按稳定 `id` 对账并替换既有行 |
| `code/mygo-desktop/internal/launcher/launcher.go:591` | 迟到的取消标记污染下一次启动 | `Start` 的延迟清理同时清除 `startCanceled` |
| `code/mygo-desktop/internal/launcher/launcher.go:529` | 身份探测失败即缩短优雅退出等待，可能在落盘前 SIGKILL 子进程 | 保留完整 5 秒宽限期 |
| `code/mygo-desktop/main.go:99` | `safeError` 把相对 `ServerDir` 的路径片段全部替换，错误页不可读 | 只脱敏绝对路径 |
| `code/mygo-desktop/src/capabilities.ts:63` | 抢地主进行中仍可再次点击“开始对局”，导致重复发牌 | 抢地主期间禁用开始按钮 |
| `code/mygo-desktop/src/adapters/node.ts:428` | 断线后 `lastRoom` 被清空，任何陈旧 `room-state` 都被当成走子/认输确认 | 跨断线保留权威快照，要求真实增量 |
| `code/mygo-desktop/src/u08-replay-model.ts:96` | 未比较步 `scoreLoss=0` 被计入已分析，显示 6/6 覆盖率 | 优先采用 `coverage.analyzedMoves`，只统计 `status=analyzed` |
| `code/siguo-junqi/bots/engine/analysis.js:119` | 固定样本模式的 `deadline=Infinity` 在 `samplePosition` 恒返回 null 时死循环 | 限制连续空采样次数 |
| `tools/audit_replays.py:255` | 旗标通道探针返回 `None` 时仍迭代 `flag_events`，审计直接崩溃 | 迭代 `flag_events or []` |

## 未修改（3 项，附理由）

| 文件 | 问题 | 不修改的理由 |
|---|---|---|
| `code/mygo-desktop/src/adapters/node.ts:111` | `publish()` 在所有 `game-error` 上拒绝全部等待者，可能把聊天禁言错误误报为走子失败 | 服务端 `game-error` 只有纯文本，无 operation id / room code 可关联；`cr12-socket-ack.test.ts` 明确固化“拒绝全部等待者”。需先扩展协议再改，属独立任务 |
| `code/mygo-desktop/internal/launcher/config.go:142` | 旧安装中的短 shutdown token 会被新最小长度校验拒绝 | 该拒绝是本次安全加固的明确目标，且 `config_test.go` 有对应断言；要兼容需设计迁移路径，不能静默放宽 |
| `code/mygo-desktop/internal/launcher/launcher.go:473` | 就绪失败后的异步回收可能把状态从 `StateFailed` 覆盖为 `StateStopped`，并丢失原始错误文案 | `WaitReady` 已先拿到原始错误；`launcher_test.go:319` 明确期望有活子进程时回收后进入 `StateStopped`。属于状态呈现口径，需单独决定是否改测试与 UI |

这三项不作为当前回归，留作后续独立任务；不把它们写成“已修复”。
