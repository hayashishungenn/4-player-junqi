# CR-09 执行结果：聊天、图片与通知（P1）

- 任务编号：CR-09（P1）
- 执行日期：2026-11-28
- 基线：`research/mygo-review-cr08-result.md`
- 状态：**已修正并验证，可进入 CR-10**。未提交、未推送、未切换线上服务。

## 1. 审查发现与修正

| 编号 | 问题 | 修正 |
|---|---|---|
| CR-09-F1 | `isMention` 用 `includes("@username")`，会把 `@northExtra` 误判为 `@north`，与服务端 `server.js:1694,1944` 的词边界解析不一致 | `src/u07-chat-model.ts` 改为带边界的正则：前面是非用户名字符，后面不能继续接字母/数字/下划线/中文；保留 `@所有人`/`@全体` |
| CR-09-F2 | 通知去重键虽包含 scope/seat/ply/消息身份，但缺少针对“同房间同 ply 不同消息”和“换房后相同 ply”的回归断言 | 新增 CR-09 测试逐项覆盖键隔离 |
| CR-09-F3 | 聊天视图重建时旧句柄必须销毁，否则图片 blob URL 与事件可能残留 | 新增静态断言确认 `render()` 中 `chatHandles.splice(0)` 后逐个 `destroy()`；既有 `chat-view.ts:256-259` 已实现 revoke |

图片限制（4 张、8 MiB、类型白名单）、观战者房间内禁言、全站禁言、BOT 禁言与偏好持久化沿用 U07，本轮复核未发现新增缺陷。

## 2. 修改文件与 SHA256

| 文件 | SHA256 |
|---|---|
| `src/u07-chat-model.ts` | `3c4af720c3ca4a1cecfbeef4d0ae2449fe23dc1486b1ab1962ecacb97d9fc78a` |
| `src/cr09-chat.test.ts`（新增） | `77a33b5b5f70b4abcbeb439a0de29a4c60484d12cfd9b4679410d8eeff08f0de` |

## 3. 命令与结果

| 命令 | 结果 | 证据日志 / SHA256 |
|---|---|---|
| `bun test src` | 64 通过 / 0 失败，374 断言（原 59 + CR-09 5） | `mygo-review-cr09-buntest.log` `d6e3cf90d2fafe78c28785b06d7852b28e87eda035d26856208dc11d02251839` |
| `bun run typecheck` | 通过 | `mygo-review-cr09-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr09-mygo-build.log` `79dbbf3b285a42884bd9b10bab0faaf9a2b28625aeadc712e46edf871f409920` |

**候选 EXE 已更新**：sha256 `bde7c6fab6b7c01ccd57acc3ffaea1786b0d3a577da305aa78db14a230daf863`。后续 CR-10～CR-11 以此哈希为准。

`git diff --check` 无错误；`git diff -- results/` 为空。

## 4. 剩余风险

- 通知实际弹出、Windows 焦点切换与图片上传真机路径未验证，留 CR-11。
- 客户端提及解析与服务端规则已对齐，但如果服务端修改正则，前端需同步；本轮未做配置化。
- 未提交、未推送。

## 5. 结论

CR-09 的提及边界与通知隔离已修正并有回归测试，**可进入 CR-10（旧路由与桌面布局）**。

## 5. 复核补正（2026-11-28）

复核确认提及规则未真正与服务端对齐：`isMention` 正则区分大小写（服务端 `canonicalUsername` 大小写无关），且把 `@所有人`/`@全体` 当作提及，而服务端只收集真实用户名并发出 `chat-mention`。

已修正：`u07-chat-model.ts` 使用大小写无关匹配并移除全体提及的正向命中；`cr09-chat.test.ts`、`u07-chat.test.ts` 更新并新增断言。`bun test src` 74/0 通过。详见 `research/mygo-review-final-recheck.md`。
