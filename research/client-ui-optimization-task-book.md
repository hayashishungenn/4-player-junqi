# 四国军棋桌面客户端与 UI 优化任务书（下一阶段）

- 日期：2026-12-01
- 适用范围：`code/mygo-desktop/`（Go + MyGo/WebView2）与 `code/siguo-junqi/` 的过渡 UI
- 前置基线：`research/mygo-ui-refactor-task-book.md`（U01–U11）已落地并通过全量测试
- 目标：在不改变业务契约的前提下，把桌面客户端的启动、内存、渲染、交互与可访问性优化到可发布水准
- 参考来源：Wails v3 Performance Guide、Microsoft WebView2 Performance Best Practices、SVG/Canvas 渲染基准研究、lichess/chessground 的 DOM+SVG 叠加方案

## 1. 优化原则

1. 先测量再优化：每个任务必须带 profiling 证据，不允许无数据的"微优化"。
2. 不阻塞主线程：Go 侧重逻辑/IO，WebView2 侧只做渲染与轻量状态。
3. 最小 DOM：SVG 节点数控制在 1000 以内；超过则切 Canvas 2D 或 WebGL。
4. 单一 WebView2 环境：多窗口共享 `CoreWebView2Environment`，避免重复内存。
5. 保留可访问性：键盘、屏幕阅读器、DPI 缩放与暗/浅主题不受性能改动影响。

## 2. 参考项目与取舍

| 参考 | 取点 | 不取点 |
|---|---|---|
| [Wails v3](https://v3.wails.io/guides/performance/) | Vite 分包/minify、lazy load、Go 侧分页/缓存/防抖、pprof、LRU 缓存 | 不引入 Wails 运行时（保持现有 MyGo 壳） |
| [Microsoft WebView2 Performance](https://learn.microsoft.com/microsoft-edge/webview2/concepts/performance) | GPU 加速、共享环境、`MemoryUsageTargetLevel`、DevTools profiling | 不把 WebView2 用于启动页/简单对话框 |
| [SVG 性能研究](https://salivity.github.io/svg/article/performance-of-rendering-thousands-of-svg-nodes) | >5000 节点降级、路径合并、视口裁剪 | 不在棋盘层做全量重绘 |
| [marcus-skills board rendering](https://github.com/marcus/marcus-skills/blob/main/research/2d-board-game-rendering-2025.md) | 棋类游戏 Canvas 2D 优先、SVG 仅用于 crisp 矢量层 | 不放弃 SVG 的可访问性 |
| [lichess chessground](https://completefrontend.com/system-design/problems/online-chess) | DOM + SVG 叠加（棋子 DOM、箭头 SVG） | 不照搬 Web 特定的渲染器 |

## 3. 任务清单

### P01 启动性能基线与冷启动优化

**依赖** 无。**产物** 冷启动 P50/P95 报告、启动火焰图。

1. 记录 10 次冷启动时间（进程启动→窗口可见→首帧可交互），区分 Go 启动、Node 启动、WebView2 创建、前端首屏。
2. Go 侧：延迟初始化非关键服务；把 `ServerDir` 探测与端口探测并行化；避免同步阻塞主线程。
3. 前端：Vite `manualChunks` 拆分 vendor；`lazy()` 懒加载设置/复盘/聊天面板；`terser` 压缩并 `drop_console`。
4. WebView2：启动页不使用 WebView2；主窗口创建后再加载前端；共享单一 `CoreWebView2Environment`。
5. 验收：冷启动 P95 ≤ 1.5s（当前基线记录后确定硬阈值）；启动火焰图入档。

### P02 内存与资源生命周期

**依赖** P01。**产物** 内存曲线、泄漏报告。

1. WebView2：非活跃窗口设 `MemoryUsageTargetLevel = Low`；离开房间/切换账号时释放 Blob URL 与图片缓存。
2. Go 侧：LRU 缓存包装服务方法，设 TTL；goroutine 必须在窗口销毁时取消；定时器统一注册/撤销。
3. 前端：`ResizeObserver`/`IntersectionObserver` 在路由切换时 disconnect；事件监听器成对注册/移除。
4. 验收：100 步对局后 WebView2 内存增长 ≤ 20%；关窗后进程内存回收到基线 ±10%。

### P03 棋盘渲染层优化

**依赖** U06。**产物** 渲染基准、节点计数报告。

1. SVG 节点审计：统计单局 SVG 节点数（棋盘+棋子+箭头+标记），目标 ≤ 800。
2. 路径合并：静态棋盘格线、道路/铁路合并为单个 `<path>`，减少节点数。
3. 视口裁剪：仅渲染可见区域节点；缩放/拖拽时增量更新，不全量重建。
4. 交互层分离：棋子用 DOM + CSS transform（如 chessground），SVG 仅承载箭头/标记/高亮。
5. 兜底：节点数 > 1000 的场景切 Canvas 2D；保留 SVG 作为可访问性/截图层。
6. 验收：100 步对局中渲染长任务 ≤ 16ms（60fps）；节点数报告入档。

### P04 状态更新与重绘控制

**依赖** U03。**产物** 重绘次数统计。

1. 服务端快照到达时，仅更新变化的席位/棋子/阶段，避免全量 `render()`。
2. 聊天、战况、阵营卡使用细粒度订阅，不随棋盘重绘。
3. 防抖/节流：窗口 resize、scroll、输入建议均设 150–300ms 防抖。
4. 验收：单步走棋触发的 DOM 更新节点数 ≤ 20；重绘次数对比基线下降 ≥ 50%。

### P05 通信与数据契约优化

**依赖** U03、C01。**产物** ack 延迟、消息体积报告。

1. Socket.IO：二进制传输棋盘增量而非全量 JSON；大消息分片；ack 超时统一 5s。
2. Go 绑定：高频状态用 channel/stream，避免每次全量序列化；分页读取历史/棋谱。
3. 加密通道：复用会话密钥，避免每请求重新握手；缓存公钥。
4. 验收：单步走棋 ack P95 ≤ 50ms（局域网）；消息体积下降 ≥ 30%。

### P06 包体与构建产物

**依赖** P01。**产物** 包体报告、构建 manifest。

1. Go：`go build -ldflags="-s -w"`；启用 UPX 可选；剔除未使用依赖。
2. 前端：tree-shaking、移除未用图标/字体；图片走 WebP/AVIF。
3. MyGo：生成 binding 仅包含实际使用的方法；版本锁定在 `mygo.config.ts`。
4. 验收：发布包 ≤ 30MB；安装包 ≤ 15MB（如打包）。

### P07 可访问性与 DPI/主题回归

**依赖** U09、U10。**产物** a11y 审计报告。

1. 键盘：Tab 顺序、焦点可见、Esc 关闭弹窗并归还焦点；方向键移动棋盘焦点。
2. 屏幕阅读器：棋子/节点提供 `aria-label`；状态变化用 `aria-live`。
3. DPI：125%/150% 缩放下棋盘与文字不溢出；字体最小 12px。
4. 主题：暗/浅主题切换无 FOUC；颜色对比度 ≥ 4.5:1。
5. 验收：Lighthouse a11y ≥ 90；键盘-only 完成登录→建房→走棋→聊天流程。

### P08 诊断与可观测性

**依赖** P01–P07。**产物** 诊断面板、日志规范。

1. 前端：轻量性能面板（FPS、内存、节点数、ack 延迟），仅开发模式可见。
2. Go：pprof 端点仅本地；结构化日志含 correlation id；崩溃转储。
3. 用户侧：错误页显示可复制的诊断摘要（脱敏），支持一键导出。
4. 验收：生产构建不包含 pprof 端点；诊断摘要不含令牌/路径/聊天内容。

## 4. 验证矩阵

| 编号 | 命令/方法 | 判定 |
|---|---|---|
| V01 | `bun run typecheck` + `bun test src` | 0 fail |
| V02 | `go test ./...` + `gofmt -l .` | 全绿、无输出 |
| V03 | `npm test`（siguo-junqi） | 148/148/0 |
| V04 | Chrome DevTools Performance / Lighthouse | 各任务阈值 |
| V05 | Windows 1600×1000 / 1280×800 / 1024×768 / 800×600 + 125%/150% DPI | 无溢出、可操作 |
| V06 | `go tool pprof` CPU/heap/trace | 报告入档 |

## 5. 提交顺序

1. P01 启动基线与冷启动优化
2. P02 内存与资源生命周期
3. P03 棋盘渲染层
4. P04 状态更新与重绘控制
5. P05 通信与数据契约
6. P06 包体与构建产物
7. P07 可访问性与 DPI/主题
8. P08 诊断与可观测性

每批提交记录：任务编号、基线 commit、命令、结果、证据路径、剩余风险。不得在未测量的情况下声明"已优化"。

## 6. 风险

- SVG→Canvas 切换可能破坏可访问性与截图导出，需保留 SVG 作为可选层。
- Vite 分包可能改变加载顺序，需回归所有路由。
- Go 侧缓存可能引入陈旧数据，必须带失效策略与测试。
- 性能优化不得改变业务契约（U10 视角/权限矩阵保持）。
