# CR-05 执行结果：同源通信与 MyGo binding

- 任务编号：CR-05（P0）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr04-result.md`；候选 EXE 仍为 `cf7de5b9…`，本轮只新增测试，不改生产代码
- 状态：**复验通过，可进入 CR-06**；预览版仍受 CR-06、CR-11 阻塞。未提交、未推送、未切换线上服务。

## 1. 审查口径

| 位置 | 行为 |
|---|---|
| `src/transport.ts:26-35` | 生产页面从服务 origin 加载：先同源加载 `/socket.io/socket.io.js`，再动态导入同源 `/secure.js`，断言 `window.fetch === secureFetch` 后才构造 `NodeAdapter`。模块顺序错误直接 fails fast。 |
| `src/adapters/node.ts:87-91,201-208` | `assertSecureFetchInstalled` 验证 secure.js 已接管 fetch；`json` 仅允许 `/api/` 相对路径，所有请求经被接管的 `window.fetch` 加密，不拼接外部 URL。 |
| `src/adapters/node.ts:143-183` | Socket.IO 事件只从 `window.io()`（同源）创建；连接、断开、terminal 事件统一清理监听器、等待者与 chatCache，断线重连以 `connectionId` 世代拒绝旧事件。 |
| `main.go:136-150` | 窗口只设置 CR-02 收敛后的 `TrustedOrigins`；生产为服务 origin，Dev 额外包含显式 Vite origin。 |
| `src/mygo.ts:27-30` | 生成的 binding 只有 `Desktop.Retry` 与 `Desktop.Status`；无 `Greeter`、`Report`、shutdown、token 或服务目录暴露。 |

## 2. 新增测试

新增 `src/cr05-binding.test.ts`（5 项）：

1. `secure.js` 必须先接管 `window.fetch`；错误函数引用被拒绝。
2. 适配器拒绝 `../secret` 与 `https://example.com/api/rooms`，且请求不会进入 fetch。
3. 生成的 binding 只含 `Desktop.Retry` / `Desktop.Status`，不含隐藏入口。
4. `main.go` 使用 `TrustedOrigins: trusted`，没有 AllowAllOrigins；配置层保留 dev origin 与 `SKIP_SERVICE` 约束。
5. Vite 代理目标来自 `SIGUO_DESKTOP_PORT`，WebSocket 代理开启。

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `bun test src` | 49 通过 / 0 失败，280 断言（原 44 + CR-05 5） | `mygo-review-cr05-buntest.log` `bebefb568a263890a7d597bef5391d6931206091e4d053af685c9de830a1c1b6` |
| `bun run typecheck` | 通过 | `mygo-review-cr05-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `node --test --test-concurrency=1 test/secure-events.test.js` | 1/1 通过；断线后 terminal 通知不重放旧房间状态 | `mygo-review-cr05-secure-events.log` `6505d9ba5cf9f6832e6a0c79761d83d691b46a6ebce5d3a04bdefd7bb72332f7` |
| `bun run generate` | 通过，`src/mygo.ts` 哈希仍为 `2d15226e…`，binding 未变化 | `mygo-review-cr05-generate.log` `a376b34cfbf529ceb4889cb4008d27dcca11342de502a82fb4a3ef4672c769d4` |

新增文件哈希：`src/cr05-binding.test.ts` = `56e2951c61bfbf7164a6600e3ae03b218674d11a22c2d0844f3b00bdff9c2c02`。

`git diff --check` 与 `git diff -- results/` 均为空；未改生产源码，未重建 EXE。

## 4. 剩余风险

- 静态断言只能证明源码中没有 AllowAllOrigins 与额外 binding；MyGo 运行时的 origin 判定与 WebView2 的信用上下文需真机验证，留 CR-11。
- 未启动 CDP，也未请求固定端口调试授权；本轮全部为同源相对路径与静态/模拟验证。
- Dev 模式 `SIGUO_DESKTOP_SKIP_SERVICE=1` 下 binding 调用来自 Vite origin，CR-02 已把它加入 trusted origins，但未做真机点击验证。
- 未提交、未推送。

## 5. 结论

CR-05 的同源加载顺序、地址约束、binding 最小面与断线事件清理均有证据，**可进入 CR-06（座位会话与终止路径）**。

## 6. 复核补正（2026-11-28）

第 1 节把“以 `connectionId` 世代拒绝旧事件”归于 `src/adapters/node.ts:143-183` 不准确：服务端 `room-state`/`session` 事件不带 `connectionId`，reducer 的 `staleConnection` 守卫在生产链路上恒为 false；真正阻止旧世代事件的是 `public/secure-events.js:3-5`（socket.id 比较）。该差异不是越权漏洞，属于文档实现位置描述错误；同源加载与 binding 最小面的主体结论不变。详见 `research/mygo-review-final-recheck.md`。
