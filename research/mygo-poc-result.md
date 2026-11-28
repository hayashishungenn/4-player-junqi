# 阶段 A MyGo 隔离 POC 结果（2026-11-27）

## 判定：GO —— 阶段 A 五项验收全部通过

本 POC 只在 `workspace/mygo-poc/` 内进行；该目录由 `.gitignore:18` 忽略。主工程代码、测试、`results/`、权重与账号数据均未改动。此处的 GO 只表示**允许进入阶段 B 的立项讨论**，不表示已经证明 Node 服务端可被“重新编译”、Socket.IO/QuickJS 已兼容，或模型可上线。

## 验收逐项结果

| 项 | 判据 | 实测 | 结论 |
|---|---|---|---|
| ① dev 模式加载外部本地 URL | `mygo dev` 打开 `http://127.0.0.1:4173/`，不是内嵌 `mygo://localhost` | dev 日志：`Dev server ready at http://127.0.0.1:4173`、`[POC] loading external URL=http://127.0.0.1:4173/`；页面回报 `href`/`origin` 均为该地址 | 通过 |
| ② 生产 exe 加载绝对 URL | `mygo build` 产物启动后仍加载同一绝对地址 | 最终生产日志首行同上；`href=http://127.0.0.1:4173/` | 通过 |
| ③ JS↔Go binding 往返 | 外部 origin 经 `PageOptions.TrustedOrigins` 后可调用 Go 方法 | `Greeter.greet("WebView2")` 返回 `Hello, WebView2! This message comes from Go.`；`Greeter.info()` 返回 `windows/amd64/go1.27.4`；`Probe.report()` 把自检 JSON 写回 Go 日志 | 通过 |
| ④ `mygo build` 产物可启动 | 构建成功且 exe 实际运行并回报自检 | `✓ Built poc-app 0.1.0`，产物 `build/windows-amd64/poc-app.exe` 9.9 MB；两次启动均产生 `[POC-BROWSER]` 日志 | 通过 |
| ⑤ WebView2 中 `crypto.subtle` 与 WebSocket | 安全上下文、SubtleCrypto 可用、WebSocket 回显成功 | `secureContext:true`、`cryptoSubtle:true`、SHA-256 前 8 字节 `18889a721a537ee1`、`websocketEcho:"poc-echo"` | 通过 |

`PageOptions.TrustedOrigins` 设置为从目标 URL 解析出的 `http://127.0.0.1:4173`。dev 构建本身也会自动信任 loopback dev server，但生产 exe 的外部 origin 必须由 `TrustedOrigins` 授权；生产日志证明这条路径有效。

## 环境与实现

- 工具链：`mygo 0.10.0`（npm CLI）、`go1.27.4 windows/amd64`、`bun 1.4.5`、WebView2 Runtime `158.0.4370.33`、Node 26.13.1。
- 外部页由 `workspace/mygo-poc/tools/poc_server.py` 提供：仅绑定 `127.0.0.1:4173`，静态目录为 `poc-app/dist`，同端口 `/ws` 做 RFC6455 文本回显；不接触项目数据。
- `main.go` 通过 `MYGO_POC_URL` 覆盖默认绝对 URL，并从该 URL 推导 `TrustedOrigins`；`index.html`/`src/main.ts` 增加自检面板与 `Probe.report`，`src/mygo.ts` 由 `mygo generate` 生成。
- 生产构建使用 `-skip-installer`，未下载/生成 NSIS 安装包；签名与安装包不在本 POC 范围。

## 证据与哈希

证据均位于被忽略的 `workspace/mygo-poc/evidence/`：

| 文件 | sha256 |
|---|---|
| `dev_20261127.log` | `731e25611b531e112b05da8e4a05c8ecbaf0edac391813b4ca8471cff42ae7c6` |
| `prod_20261127_final.log` | `dc27d8962913217d32047442830a61f31ee2c762966b5d3567f09a1f8d53dd60` |
| `server_20261127.log` | `5d60d17c8fb2f3eb5c2461de631a99fdadd13c9d23f6a558992824458f5d806a` |
| `build_20261127.log` | `8da4e5544d256b9f1aeb0aea47dd8e18aefb214e8b8ab6d207e450494cfc9563` |
| `build/windows-amd64/poc-app.exe` | `efbf879629d942006d6a14108bbd0bb30a46d3824ab5f4b73dcd66fe82609f55` |

关键源码哈希：

| 文件（相对 `workspace/mygo-poc/`） | sha256 |
|---|---|
| `poc-app/main.go` | `7cfbc684669e5cb646f680f9ac54e37ad97f5cba6f39e1ef7f7d8ddd1c81251a` |
| `poc-app/mygo.config.ts` | `5e1cb76a76f14e16673ede8adeefdf93f4634f9304483909d5173ec0f8761049` |
| `poc-app/src/main.ts` | `328adb7a83efdf6c9f2539623428a26f655cbb66ee9bad4e5f5b00a78ce8ae8f` |
| `poc-app/src/mygo.ts`（generated） | `861c71204f31c5442d2d43028b691b5cfae4d8c0b60c02373896cb526f2accab` |
| `poc-app/index.html` | `6a2235b06babe7c4f1e8e772188c0df8239c4d26a0046d0bdb9419fc5e4f964f` |
| `tools/poc_server.py` | `2be5a93645381708b6c22d6266988f4121b1cf6225e46ade6d5f755cd93a7975` |

## 过程记录与限制

- 第一次归档 `build_20261127.log` 时，生产 exe 仍在运行，Windows 文件锁导致 `rename ... The process cannot access the file`；关闭窗口后重跑，最终日志为成功构建。此失败已如实保留在过程描述中，最终采用成功日志作为证据。
- dev/prod 窗口与本地服务器进程已在采集日志后停止；没有修改主工程测试或断言，`npm test` 114/110/4 与 Python 56 项基线未被本 POC 触碰，需在阶段 B 验收时重新跑确认。
- 本 POC **未验证**：Socket.IO v4 / Engine.IO ack、加密握手 `/api/secure`、QuickJS BOT 沙箱、登录态与持久化、Node 服务进程生命周期、模型推理或暗棋信息边界。它只证明 MyGo 壳加载外部 loopback 页面与绑定/浏览器基础能力可用。
- 文档 `research/mygo-feasibility-plan.md` 仍为未提交草案；本结果文件也未提交。后续提交需用户另行授权。

## 下一步（需另行授权）

1. **阶段 B 立项**：在 `research/` 写预注册，明确 Node 服务启动/停止方式、端口、`ALLOWED_ORIGINS`、登录态与九项端到端验收线；不得把 B 当成 Go 化终点。
2. **阶段 C/D 不自动启动**：用户已选择“必须 Go 化”与“一并 Go 化”，但它们仍需双尖刀 Spike、预注册与单独签字；本 POC 不构成对 C/D 技术风险的解除。
