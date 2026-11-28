# U07 执行结果：复用聊天、图片、通知和个人设置

- 任务编号：U07（依赖 U03、U04）
- 执行日期：2026-11-28
- 基线 commit：`957331079648693e574c00401a8ded8cb7927b81`
- 候选 commit：**无提交**；改动仍在未跟踪的 `code/mygo-desktop/`
- 当前判定：**模型与组件层完成，暂不签收**；WebView 内富文本、图片上传与通知权限证据待补

## 交付内容

| 文件 | 作用 | SHA256 |
|---|---|---|
| `src/u07-chat-model.ts` | 图片与文本限制、安全降级、通知键与去重、提醒判断、最近表情、聊天权限 | `ed483d7ad606b3f5b2fcae313dda38608b4be5af2123c244325405035fba913f` |
| `src/chat-view.ts` | 按 scope 装配聊天面板；动态复用 `chat-common.js`、`chat-images.js`、`emoji-picker.js` | `32dc124b1289bd5a40256bedd2bf236124299b7d2a523fbb8f09f40c8c5cb320` |
| `src/u07-chat.test.ts` | 7 组聊天与偏好测试 | `afa863ce3e78926f0dd06c9c5e3cc2efb32aa5ef0604bd77682d888fe9e2c880` |
| `src/app.ts` | 大厅/房间聊天装配、通知去重与清理、设置页、偏好落盘 | `99f92f0c4ffa6a53f839db7ecc051662ab266e954b90539dec260a02608dad3c` |
| `src/app-state.ts` | 增加聊天头像偏好、`moderation-state` 与只写当前键的 `savePreferences` | `8b13fe589957dc2b78d3890e79cee6783f384597a6b2945ec7dc37634ab1125f` |
| `src/style.css` | 聊天消息、图片草稿、设置页样式 | `c401f7a090707f679c3ef390455ed1579908a1398af786b0fbbc9f5d01f037c8` |
| `src/adapters/api.ts` / `node.ts` / `snapshot.ts` | 新增 `uploadImage` 契约与实现 | `328a0830d46b623e1b01c38e87f9101f001e53b7c79b1e92453e6d00bc08d18f` / `b6f095da820221fd6e38c88c19bf0fd63b8e05d3dc1081a212c2b8c955e1d08b` / `3d27b1d5b2233a5f4953a22eced795903c5feba362d041049fa1dc8abd11320a` |

## 命令与结果

| 命令 | 结果 |
|---|---|
| `bun run typecheck` | 通过 |
| `bun test src` | **36 通过 / 0 失败**，231 个断言（U03 12 + U04 6 + U05 6 + U06 5 + U07 7） |
| `bun run build:web` | 通过，产物 52.18 kB JS / 6.81 kB CSS |
| `git diff -- results/` | 空 |

## 已实现的聊天与设置语义

- 大厅与房间分别按 scope 装配聊天面板；服务端 `chat`/`lobby-chat`/`moderation-state` 是权威来源，发送后不乐观插入消息。
- 动态复用原 `renderRichChatBody`、`copySourceButton`、`displayImage` 与 `openEmojiPicker`；外部图片受限为同源 UUID 图片路径或 lazy 加载的 http(s) 链接，降级路径只写纯文本。
- 图片支持选择/预览/移除/发送时上传，沿用最多 4 张、单张 8 MiB、文字与图片引用合计 8000 字符；Blob URL 在移除、发送和组件销毁时释放。
- 权限由连接状态、登录状态、BOT 类型、禁言/全站禁言与观战状态推导；失败时草稿保留。
- 通知按 `scope|viewerSeat|ply|messageId` 去重，包含当前房间、席位与步数；断开、换房、换账号与终止事件关闭并清空旧通知。
- 设置页覆盖主题、语言、头像显示、聊天头像、棋子标记、走棋提醒、@ 提醒、棋盘透明度与最近表情；偏好只写当前键，令牌和座位令牌不进入偏好存储。
- 新增 `/settings.html` 路由，旧 URL 仍可通过导航进入。

## 证据与缺口

- 模型测试覆盖图片限制、文本长度、安全降级、通知键、提醒偏好、最近表情、聊天权限与偏好键迁移。
- **未签收原因**：任务书要求真实上传图片发到大厅和房间、接收方显示、未授权账号不可读、富文本/复制原文/撤回/禁言回归、WebView2 通知允许/拒绝/系统禁用、断线与跨房间清理。本轮未取得这些真机证据。
- 富文本仍依赖原页面是否加载 `marked`、`DOMPurify` 与 KaTeX；当前降级为安全纯文本，不自行内嵌第三方库。
- 消息撤回、禁言/解禁与表情回应按钮尚未接入业务操作；服务端权限字段已接收，但具体按钮留待后续打磨。
- 通知权限只走 WebView2 标准 Notification API，未调用 Go 原生系统通知能力。
- 复制 Markdown 与 Blob 导出的 Windows 实际表现未验证；棋谱下载入口仍留 U08。

## 仓库状态

- 未提交、未推送、未改 `results/` 与权重；未启动训练或占用 GPU；未切换线上服务。
