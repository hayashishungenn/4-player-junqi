# U02 执行结果：可维护的 Go/MyGo 桌面壳（2026-11-27）

## 状态：实现与真机运行证据完成，U02 可签收；未提交，未切换线上服务

新增可跟踪模块 `code/mygo-desktop/`。阶段 B 的隔离壳能力被选择性迁移并重组：Go 只负责窗口、隔离服务生命周期和少量只读 binding；适配器内嵌并按显式标记与随机令牌启用；配置不再含仓库绝对路径；启动、就绪、失败、重试、停止被拆成可测试状态机。前端入口仍是占位页，业务工作区从 U03 开始接入。

## 1. 交付内容

| 文件 | 作用 |
|---|---|
| `code/mygo-desktop/main.go` | MyGo 窗口、启动/加载页、分类错误页、`Desktop.Status()` / `Desktop.Retry()`；退出时取消后台 I/O |
| `code/mygo-desktop/internal/launcher/config.go` | 环境变量配置、向上查找服务目录、随机停止令牌、内嵌适配器落盘 |
| `code/mygo-desktop/internal/launcher/launcher.go` | 端口检查、子进程生命周期、健康判定、状态机、幂等停止与单一重试路径 |
| `code/mygo-desktop/internal/launcher/adapter.cjs` | 仅对显式隔离端口强制 loopback，并提供仅 loopback 的停止端点 |
| `code/mygo-desktop/src/` | 前端工作区入口；`src/mygo.ts` 由 `mygo generate` 生成 |
| `code/mygo-desktop/{package.json,bun.lock,go.mod,go.sum,tsconfig.json,vite.config.ts,mygo.config.ts}` | 固定版本与锁文件 |
| `code/mygo-desktop/README.md` | 环境变量、开发与构建入口、生命周期语义 |

移除阶段 B 的 Greeter binding、硬编码仓库路径、默认停止凭据、接受任意 `<500` 状态的就绪判断，以及重复打印停止结果的退出路径。`devUrl` 与 Vite 实际端口统一为 `5173`；开发时通过 `SIGUO_DESKTOP_URL` 与 `SIGUO_DESKTOP_SKIP_SERVICE=1` 直接加载 Vite，不再需要 4173 哨兵。

## 2. 自动化校验

| 命令 | 结果 |
|---|---|
| `go test ./...` | `mygo-desktop/internal/launcher` 通过；主包无测试文件 |
| `bun run generate` | 生成 `src/mygo.ts`；连续两次 sha256 相同 |
| `bun run typecheck` | 通过 |
| `bun run build:web` | 通过，产物在 `dist/`（忽略） |
| `bun run build -skip-installer` | 通过，产物 `build/windows-amd64/siguo-junqi-desktop.exe`（忽略） |

Go 测试覆盖：从当前目录向上解析服务目录、非法/冲突端口拒绝、随机与显式令牌、内嵌适配器落盘、健康标记就绪、失败代次隔离、无子进程停止、停止幂等、重试只保留单一状态。

## 3. 真机运行证据

| 场景 | 实测 | 证据 |
|---|---|---|
| 从任意当前目录启动 | 工作目录 `C:\Users\Hayas`，壳按可执行文件路径找到 `code/siguo-junqi`；子进程 `node -r <data>\desktop-adapter.cjs server/server.js` 监听 `127.0.0.1:3107`；`/health` 通过后加载业务页 | `u02-run/stdout.log`、`u02-run/stderr.log` |
| 正常关窗 | `WM_CLOSE` 后 `child exited: graceful`，壳与子进程退出，3107 无监听 | `u02-final/stderr.log` |
| 端口占用 | 3107 被无关进程占用时不抢占，显示“服务启动失败”错误页，日志写明端口占用 | `u02-port-conflict/error-port.png`、`stderr.log` |
| 重试 | 释放 3107 后点击“重试”，新子进程启动并加载业务页；没有堆叠进程 | `u02-port-conflict/after-retry.png`、`stderr.log` |
| 子进程提前退出 | 指向临时 `process.exit(3)` 服务入口，显示“服务未就绪 / 服务进程提前退出” | `u02-child-exit/error-child-exit.png` |
| 配置覆盖 | 显式数据目录、端口、停止端口均生效；停止令牌未设置时随机生成，未写仓库 | `u02-run2/stderr.log` |

所有测试进程均已关闭；3107/3108 无残留监听。错误页显示的错误文本已把数据目录、服务目录和适配器路径替换为占位符，不含令牌。

## 4. 源码与证据哈希

| 文件 | sha256 |
|---|---|
| `code/mygo-desktop/main.go` | `b00bc932685ff9829010fd87cd534d8623184e09901c8883db240eaa05fc3f73` |
| `code/mygo-desktop/internal/launcher/config.go` | `cf36863f261fbb26138adb7e26521596a5ca9b46bf26f052d36bda9993967b7c` |
| `code/mygo-desktop/internal/launcher/launcher.go` | `59399e47b15725b5528c1ff51f1feaa71601ae7248c3d441fd827d65c36e0762` |
| `code/mygo-desktop/internal/launcher/adapter.cjs` | `a41cf37d62357e45e36eae49b07cf387d9d5eec67121da1b4c5cdc3249bf56c9` |
| `code/mygo-desktop/src/mygo.ts` | `2d15226eef7af26063e691756785faf864ac636695aeb4bd09462284078678e2` |
| `build/windows-amd64/siguo-junqi-desktop.exe`（忽略） | `3d4eb6d1852db8b42097fac56cd7b34371753d81fb672cd6e47acac27317fc5e` |
| `evidence/u02_build_exe.log` | `6a0748ea95ef2123d013ee625a6a19a4d9ddd11d3aa70fdba7ecbda68db09ba0` |
| `evidence/u02_generate.log` | `30e880767f6b099821b1d46349de03eb3ea4fab56558a60d58e971c3413e3cd6` |
| `evidence/u02_typecheck.log` | `5a3973f79ed9becd5f23c4feff467513814de7ea381d75a4d2e339aa8b8edca9` |
| `workspace/mygo-desktop-data/u02-final/stderr.log` | `39cd2a0e58e90a416f3aca7eaf20450a3ac85e9a3d2c42fe98d1ad04eed4575f` |
| `workspace/mygo-desktop-data/u02-port-conflict/error-port.png` | `d874c34c373a553ed825673db0a61762adf727ee636ee2e8c3faa32b33dd2989` |
| `workspace/mygo-desktop-data/u02-port-conflict/after-retry.png` | `99ae2e01714c8a3e66b356bf7f629c9c7329948a9459b7415e405c260280bd97` |
| `workspace/mygo-desktop-data/u02-child-exit/error-child-exit.png` | `2f699df6a3ba18bdad0692c37bd8ca7a1288c699a3cf758aaaa846a9f87e669e` |

## 5. 仓库状态与剩余风险

- `git status --short` 新增 `?? code/mygo-desktop/` 与未跟踪研究文档；`node_modules/`、`dist/`、`build/` 均被新增模块的 `.gitignore` 忽略；`git diff -- results/` 为空。
- U01 的视觉样张缺口仍在：四方向棋盘、布阵、观战、结算、复盘、浏览器小屏、DPI/浅色/英文对照。它们依赖 U03/U05/U08/U09 的真实工作区，不在 U02 假称完成。
- 当前过渡版仍依赖 Node 服务；Go 服务端与 Go 推理按 C01–C03、D01 独立立项。
- 未提交、未推送、未切换线上服务；提交需按任务书第 7 节单独授权与签收。
