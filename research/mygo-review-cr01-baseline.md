# CR-01 基线与候选冻结记录

- 任务编号：CR-01（P0）
- 执行日期：2026-11-28
- 状态：**基线已冻结**；可进入 CR-02。尚未提交、未推送、未切换线上服务。

## 1. Git 状态

| 范围 | 分支 / HEAD | 工作区 |
|---|---|---|
| 外层仓库 `D:/4-player-junqi` | `master` / `957331079648693e574c00401a8ded8cb7927b81` | 无跟踪文件修改；`git diff --staged` 为空 |
| `code/siguo-junqi` | 同外层 HEAD | 无独立提交；业务源码无修改 |
| `code/mygo-desktop` | 同外层 HEAD | 整个目录未跟踪（U02–U08 实现） |
| `workspace/siguo-junqi` | 独立 HEAD `d39c429985ff0f6a2d8cd1f089dee91c834c6a02` | 干净；由 `.gitignore:18` 忽略 |
| `workspace/mygo-desktop` | 阶段 B 实验壳，无独立提交 | 由 `.gitignore:18` 忽略 |

候选改动清单：仅 `code/mygo-desktop/` 与 `research/mygo-*.md` 未跟踪文件；`git diff -- results/` 为空；`git diff --check` 无输出。

## 2. 工具与版本

| 工具 | 版本 |
|---|---|
| Node.js | `v26.13.1` |
| npm | `11.20.0` |
| Go | `go1.27.4 windows/amd64` |
| Bun | `1.4.5` |
| WebView2 / MyGo CLI | 本轮未做实机版本采集（留 CR-11） |

## 3. 两份 Web 源码哈希

| 文件 | `code/siguo-junqi` | `workspace/siguo-junqi` | 结论 |
|---|---|---|---|
| `public/app.js` | `db3d6ec6b35076b2f71f4f86789c8e3234957c2f514c9520805901945d23b85c` | 同 | 一致 |
| `server/server.js` | `05133b3dfd964fc989833b2dd19b09cdc5c488477172c9ab64ad741abac9a215` | 同 | 一致 |
| `public/styles.css` | `d4ed004f57fb9a61bf7c639e3485b4ae18b45bcaaf0be58b1a820eae086b226d` | 同 | 一致 |
| `scripts/build-pages.js` | `6c23a292b691d44aff20dfa6a4aca01997db344793960833453ac8a2fad04564` | `99109cfcacce0634dfd1e7ac7b61df06086ebee2a325b206473ec7c8f1234ebf` | 有差异 |
| `server/game.js` | `d89da0017623beaed9aa1db23035bd72ef96546dde61fa04143c64788e71fa43` | `18efc79fcf429065e810f2ba27e1bb6f2abb315933c410c42ea60ef9498c7b9b` | 有差异 |

与上一轮记录一致：`app.js`、`server.js` 一致，生成器与 `game.js` 有差异。后续审查以 `code/siguo-junqi` 为业务基线，`workspace/siguo-junqi` 只作视觉参考。

## 4. 全量测试基线

`cd code/siguo-junqi && npm test`（Node 26.13.1）：

- **133 项 / 129 通过 / 4 失败**，退出码 1。
- 失败名固定为：
  - `test/admin-chat2512.test.js:30`：TypeError `Cannot set properties of undefined (setting 'username')`
  - `test/auto-draw.test.js:26`
  - `test/features-233.test.js:20`
  - `test/features-245.test.js:10`
- 本次未出现任务书提到的 `admin.test.js` 启动超时；`admin.test.js` 单独运行 2/2 通过。
- 证据：`results/derived/mygo-review-cr01-npm-test.log`，sha256 `15a06023f2bcfa4c788bfbb3ea8e03f2127c846335697c7a4d4bab365c7e6570`。
- 与 U01 快照口径 `133/129/4` 一致；与任务书历史 `114/110/4` 不同，已按当前候选版本重新冻结。

## 5. 定向测试

| 文件 | 结果 | 日志 sha256 |
|---|---|---|
| `game.test.js` | 11/11/0 | `2f354efd3e5783d9c77f900f381c64e97a6ff47a9fd0d11f7fb7c7f6c35a272e` |
| `modes-294.test.js` | 2/2/0 | `5da980e860e655abf9b29a195fd794bbfba19c22a9ef91ee386893341ec7e3fa` |
| `alliance-e2e.test.js` | 1/1/0 | `38eed9f09c205559e55adb5a76acdede12e9403d6ed671077196adcbb7ed6b92` |
| `secure-events.test.js` | 1/1/0 | `ce0e02d8c576fd2b7a259c238bd5ec2850c27ca77f2adb5662b4a1712a22311f` |
| `replay-correctness.test.js` | 3/3/0 | `f0206f690e9be4f79c946cca1708918b8a80a70b8366cc71ae95a334240ae7fa` |
| `analysis-permission.test.js` | 1/1/0 | `af792d822e3beaf1faa18a2b713f9817f67f890d404d7057e062d903c3ad4548` |
| `admin.test.js` | 2/2/0 | `a114a5ba762402d5f46a577e469925affaef4f93dba859fd2a5f2757157c5751` |
| `admin-chat2512.test.js` | 3/4/1（与全量失败同名） | `0ec9620f619f4964d5fc387be3718aa0d53d6363a5ded205cb52d8c39e396aa3` |

测试进程已退出；未发现测试遗留 Node 进程；3000/3107/3108/5173 无监听。

## 6. 桌面模块验证

在 `code/mygo-desktop` 执行：

| 命令 | 结果 | 证据 |
|---|---|---|
| `bun run generate` | 通过；`src/mygo.ts` 前后 sha256 均为 `2d15226eef7af26063e691756785faf864ac636695aeb4bd09462284078678e2` | `mygo-review-cr01-generate.log` `d73105a212ade9ad3f95caf1c4701d26aced288b64c0e2e7a0cb5213f38ec582` |
| `bun run typecheck` | 通过 | `mygo-review-cr01-typecheck.log` `8366207267355d3e3d5bf3bf6e8c94c5f93f6078c34f08973fa2b38cdda6cc92` |
| `go test ./...` | `internal/launcher` 通过；主模块无测试文件 | `mygo-review-cr01-gotest.log` `dcbad7e57494f172dd2f647fa460b2ba96a004723c11281b4e6cf6b298550ed3` |
| `bun run build:web` | 通过 | `mygo-review-cr01-buildweb.log` `3e7834071f0f4f3588b5de1c095670b3b75061809dbb22d0104c9ce72e3cb94c` |
| `bun run build -skip-installer` | 通过 | `mygo-review-cr01-mygo-build.log` `23aba019c6b414aac40fae8db9aa449eca25db1d0a9ba006c734117f1370f36a` |

候选 EXE：`code/mygo-desktop/build/windows-amd64/siguo-junqi-desktop.exe`，sha256 `3aeeb48d26273e6590424a22717a88bc84280953f4afbdd5e3238eabb2a47250`，大小 12,010,496 字节。构建产物、依赖与日志均被忽略：`.gitignore:22` 忽略 `results/derived/`，`code/mygo-desktop/.gitignore` 忽略 `/build/`、`/dist/`、`node_modules/`。

## 7. 基线结论与剩余风险

- CR-01 的“测试版本和构建输入可复现、失败按测试名区分”条件已满足，可进入 CR-02。
- 4 项全量失败按测试名冻结；本轮未改断言、未改测试，也未声称这些失败已修复。
- `admin.test.js` 历史启动超时在本机未复现，不能据此推断其他环境不会超时；CR-02 以后的候选构建仍需单独记录 stdout、退出码与端口清理。
- WebView2 版本、真实窗口 focus、系统关窗和安装升级不在 CR-01 范围，留 CR-11。
- 未提交、未推送；后续修复应按可独立验证的逻辑形成原子提交。
