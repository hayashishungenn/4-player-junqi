# U03 执行结果：把 UI 状态与通信分开

- 任务编号：U03（依赖 U01 的基线与 U02 的桌面入口）
- 执行日期：2026-11-27
- 基线 commit：`957331079648693e574c00401a8ded8cb7927b81`（外层与开发副本一致）
- 候选 commit：**无提交**；全部改动留在未跟踪的 `code/mygo-desktop/`
- 当前判定：**契约层可签收**；真实 GUI、真实加密 transport 与 Go 服务端纵切仍留待 U04–U11 / C01

## 交付内容

| 文件 | 作用 | SHA256 |
|---|---|---|
| `src/dto.ts` | 版本化 DTO（`DTO_VERSION=1`），账号、连接、房间、席位、棋子、棋盘、聊天、棋谱、分析与会话 | `3a78de87062ce7866201a581a386d325e3fc7cd822fbfd1b2e3fe84ffd282c30` |
| `src/errors.ts` | 统一错误归一：未登录、无权限、重连、未确认、房间关闭、服务不可用、分析失败、无效输入 | `996eeeb76b7e3aa75d1c141630c7bd4e9ed3e08794277030d0d3fc2464e3e51b` |
| `src/app-state.ts` | 服务权威快照 / 客户端短期状态 / 持久偏好分离；纯 reducer；旧房间聊天与图片随会话清理；偏好键迁移含最近表情 | `e98602630e97facc2238b2f095a4bbf31d8e0e01e58881e9806982a8c903005d` |
| `src/capabilities.ts` | 23 项操作能力由服务端字段与连接状态推导，不在前端自行裁决权限 | `8d3822124f803c4d92c31e3a99d43e82c69bb941436ce04b7da61908a772162f` |
| `src/adapters/api.ts` | `ApplicationApi` 统一契约，`kind` 限定 `node`/`snapshot`/`go` | `0c623df4bd56bf30860143f5f975e50cdac9947d560c5ac2273e44da58814ad7` |
| `src/adapters/node.ts` | Node 过渡适配器；仅 `/api/*`、可注入 transport/socket、模块顺序校验、连接与会话失效处理、监听器撤销 | `2eafb399aefbfc1a3dd0add2da4a9cd366c0addf9fb74073ba9998567e96d7d9` |
| `src/adapters/snapshot.ts` | 测试专用快照适配器；无网络，按同一 `ApplicationApi` 发出权威事件 | `86acdc03559dab9bfe05ee4ef167a1eba6ff5cef52afa53c93b51e0767764fe1` |
| `src/session-scope.ts` | 请求世代号、图片 URL 回收、旧响应丢弃 | `a2777c9efcc253db8d985b35dd84360a3f679c390863a1c1dfeb72650f96b9c8` |
| `src/storage.ts` | 登录令牌（localStorage）与座位令牌（sessionStorage）分离；删号/踢出/换会话统一清理；偏好 origin 清单 | `b1e2f7e4b49b1b874bc7ca32c65d4637e6dca91e38b7577b241037adf2e64a2e` |
| `src/fixtures/go-contract.ts` | 合成 Go 合约样本：暗子 `type=null`、空座、已淘汰玩家、复盘非走子帧、分析未知/未分析状态 | `de468abea860a779b862ea0ed538f8d460e936c6e3447b9302349a04184bec9f` |
| `src/u03-contract.test.ts` | 双适配器同一组视图测试，12 项 | `66d9cf8b48770fa4054bcd182072007ab444dfdd56b66e555bf1bd7795777493` |
| `src/bun-test.d.ts` | 最小 `bun:test` 类型声明，避免为契约测试新增依赖 | `bae4bfe5dd1b4e1449079a82af237e293746f38214f009182a1476d7619fb008` |

## 命令与结果

在 `code/mygo-desktop/` 执行：

| 命令 | 结果 |
|---|---|
| `bun run typecheck` | 通过 |
| `bun test src` | **12 通过 / 0 失败**，91 个断言 |
| `bun run build:web` | 通过，`dist/` 产物被 `.gitignore` 忽略 |
| `go test ./...` | `mygo-desktop/internal/launcher` 通过；主模块无 Go 测试文件 |
| `git diff -- results/` | 空；未改跟踪的评测结果 |

## 验收项对应证据

1. **两个适配器运行同一组视图测试**：`u03-contract.test.ts` 以 `["snapshot","node"]` 参数化四组用例；两种适配器都从同一 Go 合约样本得到房码、4 枚棋子、暗子 `type=null`、空座、淘汰状态、棋盘 4 节点，并推导出相同能力集。
2. **替换适配器可渲染 Go 合约样本**：`fixtures/go-contract.ts` 提供合成会话；`snapshot` 与 `node` 分别以事件注入和 fake socket 注入同一份样本，不依赖真实账号或棋谱。
3. **断线重连后一次动作一次 UI 反馈**：断线清空客户端选择；重连后 `move` 只产生一次 `room-state`，`game-error` 增量为 0。
4. **过期响应清理**：换房 `session` 后房间快照、房间聊天、图片 URL 与选择均清空；旧 `connectionId` 的迟到 `room-state` 被 reducer 拒绝，状态对象保持不变。
5. **监听器与计时器无增长**：10 次断连/重连循环后应用监听器数、socket 监听器数稳定；Node 待确认任务数为 0；退订并断开后均为 0。`ScopeRegistry` 世代号递增并撤销旧 Blob URL。
6. **错误与身份边界**：HTTP 401 刷新身份返回 `null`，403 映射为无权限；偏好迁移只搬主题、语言、通知、头像、透明度、棋子标记、最近表情；登录令牌与座位令牌分别落在正确存储，删号清理两侧。

## 剩余风险

- Node 适配器使用可注入的 fake transport/socket 验证契约；尚未在真实 WebView 中验证 `secure.js` 的 RSA/AES 握手与 `secureSocket()` 的私有 `emitEvent` 分发（留 U10）。
- Go 合约样本是合成数据，不代表 C01 的真实协议；`go` 适配器尚未实现，等 C01 冻结协议后再接。
- `account-deleted` 分支的 localStorage/sessionStorage 差异已在新存储层修正；旧 `public/app.js` 尚未替换，原页面仍保留旧逻辑（留 U04、U07）。
- 旧棋谱、真实图片上传、复盘索引与系统通知不在 U03 范围（留 U07、U08）。
- U01 记录的视觉样张缺口仍未补齐；本任务不宣称视觉验收完成。

## 仓库状态

- 未提交、未推送、未切换线上服务；端口 3107 未被本任务占用。
- `code/mygo-desktop/` 仍为未跟踪目录，构建产物与依赖由该目录 `.gitignore` 排除；`results/derived/` 与权重未被本任务改动。
