# 四国军棋桌面客户端（U02 可维护壳）

本模块是阶段 B 隔离壳的可跟踪继任者。Go 负责窗口、隔离服务生命周期与少量只读 binding；前端工作区由 TypeScript/CSS/SVG 实现。过渡版复用 `code/siguo-junqi/` 的 Node 服务与同源 API，不改变线上服务。

## 目录

- `main.go`：MyGo 窗口、错误页与 `Desktop.Status` / `Desktop.Retry` binding。
- `internal/launcher/`：可测试的配置解析、端口检查、健康判定、子进程生命周期与内嵌 loopback 适配器。
- `src/`：前端工作区入口；`src/mygo.ts` 由 `mygo generate` 生成，不要手改。
- `bun.lock` / `go.sum`：依赖锁文件。

## 环境变量

| 变量 | 用途 | 默认 |
|---|---|---|
| `SIGUO_DESKTOP_SERVER_DIR` | 显式指定含 `server/server.js` 的服务目录 | 从可执行文件或当前目录向上查找 `code/siguo-junqi` |
| `SIGUO_DESKTOP_DATA_DIR` | 隔离数据目录 | 系统用户配置目录下的 `siguo-junqi-desktop` |
| `SIGUO_DESKTOP_PORT` | 隔离服务端口 | `3107` |
| `SIGUO_DESKTOP_SHUTDOWN_PORT` | 仅 loopback 的停止端口 | `3108` |
| `SIGUO_DESKTOP_SHUTDOWN_TOKEN` | 停止令牌；未设置时每次启动随机生成 | 随机 |
| `SIGUO_DESKTOP_URL` | 开发期窗口 URL 覆写 | `http://127.0.0.1:<port>/` |
| `SIGUO_DESKTOP_SKIP_SERVICE` | `1` 时只加载开发 URL，不启动 Node 服务 | 空 |

生产运行不依赖任何仓库绝对路径。停止令牌不写入仓库；适配器在启动时以 `0600` 写入隔离数据目录。

## 开发

```powershell
cd code/mygo-desktop
bun install --frozen-lockfile
bun run generate
bun run typecheck
go test ./...
```

在另一终端启动 Vite：

```powershell
$env:SIGUO_DESKTOP_URL = 'http://127.0.0.1:5173/'
$env:SIGUO_DESKTOP_SKIP_SERVICE = '1'
bun run dev:web
```

然后运行 `bun run dev`。MyGo CLI 等待的 `devUrl` 与 Vite 实际端口同为 `5173`；不需要 4173 哨兵。

生产构建：

```powershell
bun run build:web
bun run build -skip-installer
```

## 生命周期语义

- 就绪：子进程仍在运行，且 `GET /health` 返回 200 且 body 含 `"ok":true`。
- 失败：端口占用、缺少入口、子进程提前退出或健康检查超时分别记录；错误页按类别显示，不暴露令牌或真实路径。
- 重试：错误页的“重试”调用 `Desktop.Retry`，先确认旧子进程结束再启动新实例。
- 退出：先请求服务自身的 SIGINT flush 路径，等待该子进程结束；超时才强制终止并单独记录 `timeout-killed`。
