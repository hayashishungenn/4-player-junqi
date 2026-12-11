# 四国军棋下一阶段任务书：训练可信化、实战棋力与桌面陪练交付

- 日期：2026-12-11
- 审查基线：master @ 76706a7ab01e38188db31835904ece771669933c
- 范围：外层 Python PPO 训练器、评测与模型接入、code/siguo-junqi、code/mygo-desktop
- 目标：标准四国暗棋、南北对东西、真人与三个 AI，可信逐手分析及完整复盘。
- 本文是后续验收任务书，不是完成报告。旧 research/next-phase-task-book.md、training-task.md 与 UI 任务书保留；发生冲突时以已确认的 acceptance-criteria.md 及本轮更严格的证据门禁为准。训练、算力独占、上线依旧按既有授权规则执行。

## 1. 当前基线和优先级

基于上述提交的远端静态审查，未运行本地代码、未取得 ignored 权重及派生数据，以下报告结果为仓库记录：

- 2026-11-30 测试基线：服务端 148/148、桌面 Bun 88/88、Go 测试通过；12 月后续 UI 提交须重新验证，不能沿用历史通过结论。
- research/p1-01-result.md：iter400 118/300=39.3%，95% Wilson CI [34.0%,45.0%]；14 负、168 和。iter800 60/300=20.0%，显著回退 19.33pp。65% 主口径 W/N 未达到。三快照扫描未满足既定 collapse 判据。
- research/fusion-result.md：soup_400_600 99/300=33%，与 iter400 差异 CI 含零，未通过晋级门禁。不得继续盲目融合或从 iter800 续训。
- 已有训练实现不止早期 GNN：外层 train_junqi_5070ti.py 有 ResSE CNN、PPO/GAE、共享内存环境、AMP、对手池；内层 neural-bot 是独立 GNN 实现。两者权重与观察契约不兼容。
- 旧任务书的 20–25% 基线及“未运行 CUDA”表述不再代表整体最新情况；results/README.md 记录 RTX 5070 Ti Laptop、torch 2.10.0+cu128 实测环境。当前权重及结果需本机复核。
- 当前最优先不是增加模型参数或直接训练百万局，而是修复训练环境信息边界、规则差异和 PPO 数据一致性，再验证真实棋力。桌面端可独立并行完善。

## 2. 源码审查发现（须复现后修复）

以下行号对应审查基线，实施前用实际 HEAD 复核。

| ID | 优先级 | 证据 / 发现 | 交付 |
|---|---|---|---|
| A01 | P0 | train_junqi_5070ti.py:307–333 的 obs[16+t] 直接编码盟友真实兵种；BOT_API.md:171 规定队友未公开 type=null | 严格按座位投影、版本化 observation，旧权重禁止直接部署 |
| A02 | P0 | 同文件:95–151、:375–407：共享 tracker 的 on_combat 接收真实 loser_type，且 on_commander_dead 清除旗通道后未对其他占用格重新归一化。报告 50/56 局概率违规；精确命中尚未逐点归因 | 每座位合法证据约束推断，概率及计数校验、反事实信息隔离测试 |
| A03 | P0 | :432–445 中夺旗优先于炸弹；server/game.js:390–405 炸弹优先，存在同归于尽差异；:344–369 仅检查 mask.any()，未校验 action_id 本身有效 | 生产规则与训练规则差分验证，非法动作明确拒绝 |
| A04 | P0 | :850–903 收集器在全 mask 为 false 时仍可能存下动作 0、零 logprob/value；:940–951 更新前用 train BN 模式重算 old_logp，与 rollout eval 行为策略不同且 batch 划分不同 | 合法样本过滤、行为策略概率一致、BN 统计可重复，解析 GAE 用例 |
| A05 | P1 | :452–538 worker 固定 1000+worker_id seed，训练入口只公开 out-dir；:788–799 对手池按数组下标淘汰，活跃局的 opp_idx 可能换指向；:1019–1088 只保存 raw state_dict，未保存 optimizer、scheduler、scaler、RNG 或采样状态 | 统一实验配置、不可变对手版本与完整 checkpoint/resume |
| A06 | P1 | eval_tournament.py:37、:88–125、:188–205 仅冻结弱启发式基线，无法证明优于站内 StrongBot；当前 JSONL 的历史比较不能替代新观察协议下的评测 | 新旧协议隔离、多基线、真实合法视角下配对评测 |
| A07 | P1 | code/mygo-desktop/src/app.ts:580–625：复盘与分析 await 完成后直接回写全局变量，切换房间期间旧请求可能回写；:651–663 hint 可选方法缺失仍会显示成功，configure/kick/add-bot 仍为提示占位 | 会话作用域、真实回执、可用控件与提示高亮 |
| A08 | P1 | code/mygo-desktop/src/adapters/node.ts:107–147 所有 game-error 拒绝所有 waiters；此前报告已登记协议限制 | 独立 operation-id 协议变更及兼容测试，不能只忽略错误 |
| A09 | P2 | app.ts:853 root.replaceChildren；board-view.ts:34 svg.replaceChildren；已合并静态 path，但仍有全量重建。CI verify.yml 仅三项 Linux job，无 Windows 原生端到端或外层 Python 训练 job | 实测增量渲染、真机与训练正确性 CI |

以上 A02/A04/A05/A07 风险须通过针对性测试证实；不能把静态风险直接表述为已发生事故。

## 3. 参考项目与可实施取舍

外部资料为方法对照，不声称已经逐行审计其仓库。执行者在实施每项前固定参考 commit、许可证、文件路径和接口，保存对照记录。

| 参考 | 学习点 | 本项目适配与边界 |
|---|---|---|
| [OpenSpiel](https://github.com/google-deepmind/open_spiel)，[算法清单](https://openspiel.readthedocs.io/en/latest/algorithms.html) | observation/information state、PIMC、IS-MCTS、可比较博弈环境 | 建立四座位私有观察与信息集搜索实验；普通 MCTS 不能直接获得暗子真值，不全量替换现有引擎 |
| [DeepNash / Stratego](https://deepmind.google/blog/mastering-stratego-the-classic-game-of-imperfect-information/) | 不完全信息自我博弈、混合策略、无搜索 R-NaD | 两人 Stratego 不等于四座位分散信息团队，先做可验证研究基线，暂不直接重写为 R-NaD |
| [CleanRL PPO](https://docs.cleanrl.dev/rl-algorithms/ppo/) 与 [PettingZoo](https://pettingzoo.farama.org/) | 行为策略 logprob、rollout、终止/截断、AEC 逐座位接口 | 保留共享内存与 GPU 批量推理；用小型 CPU 环境对照 PPO 数值与多方奖励，不新增大型依赖 |
| [Chessground](https://github.com/lichess-org/chessground)、[Lichess 源码入口](https://lichess.org/source) | 分离棋盘交互与分析、着法导航、箭头与局面回放 | 借鉴交互与渲染设计，保留军棋拓扑和视角；核对许可证，禁止未经授权复制 GPL/AGPL 代码 |
| [Microsoft WebView2 性能指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance) | ETW/WPR、进程与内存观测 | 实测 MyGo/WebView2，不凭节点数武断更换 Canvas |
| 仓库既有四军棋项目与 Just Xiangqi 研究 | 暗棋约束、联盟 Alpha-Beta、神经估值、逐手复盘及提示 | 使用 research/repo-analysis/、research/just-xiangqi/ 的证据，查遗漏后再补研究；不重复逆向 Just Go、不复制商业代码 |

## 4. 执行阶段（N01–N08）

### N01：冻结运行基线与证据
读取全部适用 AGENTS.md、README、已有任务书、训练结果、CI 与源码。检查 git status --short、当前分支、未提交修改、实际 workspace 与 code 快照差异；不把两个训练器当作同一实现。运行可用测试，记录真实失败。查验 iter400 权重 SHA、历史模型清单、300 局派生报告；缺失即登记而非生成替代数据。固定旧 240 步、seed=90000+g、argmax、弱基线、W/N 口径用于历史复现；为严格暗棋新协议另建 protocol-v2，不混算。交付 baseline.md、实验清单、规则映射表及环境 manifest。

### N02：统一规则语义与信息隔离（阻塞所有新模型上线）
以 server/game.js、BOT_API.md、实际 room 状态机和测试定义目标规则。训练 Python 环境允许保持高性能独立实现，但通过固定 fixture/逐步 trace 做差分：坐标旋转、铁路转弯、阻挡、行营、大本营、军旗、炸弹夺旗、司令阵亡、剩余行动方、无合法着法和终局。对比合法动作集合、战斗结果、公开事件、淘汰与胜负；非法 id、越界、己方/盟友目标必须拒绝，不能由训练器吞掉。

重新定义观察：本人真值 + 队友/敌人公开证据、位置、历史、信念；裁判真值与 policy 输入隔离，所有公开揭示按规则。共享 tracker 不再以未公开 loser_type 更新全部视角。每个占用格合法概率和为 1（空格为 0）、有限非负，兵种数量/初始布阵/已公开身份约束可满足；矛盾必须显式报错与定位。反事实测试固定一个座位的信息历史、替换不可区分的盟友及敌方暗子，观察/动作 mask/固定模型输出不变；测试公开工兵与司令阵亡例外。真实兵种只能作为受控训练监督标签或赛后审计，不能成为实战输入。新 schema、旧模型兼容矩阵和迁移策略入档，不把旧 39.3% 当作新协议模型棋力。

验收：标准联盟差分 fixture 全通过，至少100局固定种子完整重放无规则差异；信息隔离反事实与信念约束测试通过。失败阻塞训练晋级。

### N03：PPO 正确性与可恢复训练（先小规模）
审查 collect_rollout/update_ppo 和 worker：无动作淘汰不作为策略动作，按实际行动座位归属记录状态、动作、行为策略 logprob/value、有效 mask、reward、done；对手结束终局、连续同队行动、队友淘汰、时间截断、自动重置和最后一条 bootstrap 均有确定性单测。明确按联盟决策步还是实际 ply 折扣；不得跨 episode 回传。值头 Tanh 与当前未归一化回报尺度要校验，防止长期饱和。

冻结采样/更新时 BN 语义（或有证据地替换归一化），重要性比例必须基于实际行为策略，而非重新构造的 batch stats。验证零参数更新时 ratio≈1、KL≈0，GAE 与手算、合法概率和一致。记录未裁剪 KL、clamp 饱和率、熵、clip fraction、梯度、value 误差、非有限样本；异常更新停止并保留前一可用权重。

将训练超参、seed、设备、env数、steps、batch、迭代数、对手池、resume、输出目录显式配置；worker 种子由 run seed 派生，保存不可变 opponent id/hash，活跃 episode 不随淘汰换对手。完整 checkpoint 包括模型、优化器、scheduler、scaler、迭代、RNG、对手池及可恢复环境状态；明确只能在迭代边界恢复时的限制，raw state_dict 仍作为独立推理导出。禁止覆盖历史权重。旧训练任务提出 PBRS、advantage filtering、LSTM，均先作为单变量候选，不默认生效；PBRS 势函数须满足实际折扣与终局约束。

验收：CPU 小型可手算用例、CUDA 实际短训、暂停恢复对比及有限值测试；新建 CI Python job（不依赖 GPU 的 correctness 子集）。无授权时只做代码/CPU 测试及预注册，不占用 GPU 长训。

### N04：新协议公平评测与棋力研究
保留历史 65% W/N 契约：和局仍计入 N；不靠改变 240 步、对手或分母刷分。另建生产同规则测试，不和旧协议混合。评测覆盖随机合法、HeuristicBotWrapper、不同预算 StrongBot、合法视角下历史模型及新候选；同布局种子、阵营交换、固定行动预算、完整逐局记录，训练/验证/最终测试 seed 与布局隔离。以可加载的新协议基线为 anchor；旧权重若观察不兼容，只做历史复现，不强行比较。

先8–20局验证，再100局筛选、至少300局确认；达到65% 的最终证据用冻结独立测试；报告 W/L/D、W/N、W/(W+L) 分母、终局原因、Wilson CI、配对 bootstrap/McNemar/Holm，以及异常/未决。实际配对按相同布局/种子成组重采样；不要按 ply 或座位重复计样。对玩家技能的评级不得由弱 Bot 胜率直接换算。对手池每局固定模型哈希；Champion 晋级绑定具体候选和基线、规则、观察、代码、seed、实验 manifest 与独立复评，不以 loss 或训练局数晋级。

在 N02/N03 过关后预注册以下逐项对照，优先解决步数上限和局与低质量进攻：
- R1：固定其他条件，只改变奖励塑形（纯终局 vs 合规 PBRS）。
- R2：只改变探索/对手池采样；固定旧对手、强弱混合和回归哨兵。
- R3：现有 StrongBot 合法视角专家蒸馏，使用候选分布而非假胜率。
- R4：信念采样搜索 vs IS-MCTS；各模拟玩家只能依据自己的信息集决策，禁止策略融合与模拟真值泄漏；记录预算/节点/采样/真实胜负。
- R5：仅在数据证明历史记忆不足后考虑 GRU/LSTM；固定架构对照；旧 GNN、CNN 与新结构不得直接混用 checkpoint。
每项先写假设、控制变量、停止条件；无显著收益则停止扩样。未授权 GPU 时仅提交实验计划与可运行短测。

### N05：本地训练工程与资源预算
本机 RTX 5070 Ti Laptop 12GB、9955HX、32GB：用实际训练 profile 代替固定“24 env、batch2048”假设。记录空闲显存、峰值 allocated/reserved、主机 RAM、每秒有效样本/局数、采样与更新耗时、温度与功耗（可取得时），区分环境 tick 与有效策略样本。83,521 动作的 dense policy/mask 成本须测算；优先研究合法候选索引、紧凑 mask、batch 和分块，而非先重写 CUDA kernel。对2/4/8/16等环境配置逐步压测，保留显存余量；OOM 明确退出、保存安全 checkpoint，不静默改变实验配置。配置独立输出目录及容量上限。无用户授权不得独占 GPU 或启动通宵长训。

### N06：模型接入与可信分析
明确外层 raw state_dict、内层 GNN、StrongBot 三条路径；通过版本化接口做桥接，保留服务器权威合法着法校验、请求超时及错误显示。ONNX 导出先校验登记权重哈希，做合法 mask、真实暗棋 fixture、PyTorch/ONNX logits、value、argmax 数值一致性与 CPU/GPU 延迟测试；测试 missing/坏权重、模型加载失败、非法动作、过期 revision。不得把旧含盟友真值的 checkpoint 上线，亦不得假装加载成功。

AI 推理与复盘计算分离。对实战逐手评分使用走棋前信息集、相同样本、包含实际动作，有限候选最优如实标识；记录分析版本、覆盖率、分差、波动与预算。明棋真值只在授权赛后视图，绝不参与实战评分。未校准引擎分不显示胜率；若训练 value 要展示胜率，须独立校准和验证。未达到65% 或未获上线授权时，只允许独立离线实验，不替换正式默认 BOT。

### N07：桌面陪练闭环和用户体验
继续 MyGo/Go/WebView2，不另起框架。先补 app.ts 占位操作、能力矩阵和会话域：未实现/无权限控件禁用并说明；真正成功必须来自服务端；提示返回 from/to 后在当前 revision 棋盘独立高亮，旧提示不跨步/跨房。快速开始标准四国暗棋，选择座位、难度、自动/手动布阵、一名真人+三个 AI；复用现有账号/BOT 权限，不绕过认证。所有三 AI 共享的模型参数不共享私有棋子。

修复旧请求回写：房间、账号、会话 generation 或取消令牌检查，复盘/分析/大厅请求返回时核对作用域；关闭、换房、断线、退出后不重开旧面板。game-error 相关性修复先设计 operation-id/room/revision 兼容协议，针对并发聊天与走子拒绝的隔离测试。服务器契约变更独立提交并兼容旧客户端，不把真实失败吞掉。

复盘以真实棋谱核对逐手时间轴、非走棋帧、炸弹同归于尽、夺旗、跳步、自动播放、曲线空洞、重算中/失败/取消、实战/明棋权限和导出。棋盘保留当前军用地图视觉，不再大改美术；先测 root/board 全量重绘成本，再拆稳定静态层与棋子增量更新。键盘焦点、屏幕阅读器、缩放125/150%、800×600及常见分辨率、窗口关闭资源释放、错误通知均需验收。按现有 UI 优化任务书补 P50/P95、DOM/长任务、内存和真机证据，不仅凭单测宣称可发布。

### N08：回归、交付与发布门禁
执行 npm ci/npm test、bun install --frozen-lockfile/bun run typecheck/bun test src、go test ./.../gofmt -l .、Python 定向单测和实际变更所需 lint/build；CI 增补 CPU 训练正确性及 Windows build/原生烟测，GPU 实测独立报告。至少完整对局覆盖真人+三个AI、历史棋谱、逐手评分、提示、退出恢复；未具备真机环境时如实标 blocked，不伪造截图。保留历史测试失败登记与最新基线，不篡改旧产物。

## 5. 交付门禁与代理执行规范

- 顺序 N01→N02/N03→N04/N05→N06；N07 可并行但按依赖合并；最后 N08。每阶段一个可审查原子 commit；只 stage 本任务文件，默认当前分支，不自动 push 或重写历史。
- 本轮仅授权本任务书提交；后续 Agent 执行按用户授权，尤其 GPU 时段、权重处置、额外训练/扩样及上线。不得用本文件替代授权。
- 产物建议 research/next-20261211/（审计、预注册、结果摘要、测试日志索引），大量数据/私有记录/权重放 ignored 目录；每次 run manifest 记录完整命令、HEAD、dirty、依赖、设备、脚本/权重/产物 SHA256、seed、规则/观察版本和结果。
- 不重新逆向 Just Go、不重新造游戏引擎、不照搬商业游戏。引用外部项目需验证许可证并保留署名。修根因，不删/弱化测试，不静默 fallback，不掩盖错误，不做无关依赖升级。
- 完成需：严格暗棋无泄漏、规则差分通过、PPO 回放与恢复验证通过；有公平评测与可重复训练；完整本地陪练与真实复盘验收。65% 未达到仍可交付已验证工程进展，但棋力目标标未达，禁止上线新模型。
- 每阶段输出实际文件、测试与性能/棋力结果、commit、未完成事项和风险。不能因报告写完或训练跑完而宣布达标。

## 6. 可直接粘贴到 Goal 模式的启动指令（少于 4000 字符）

阅读 research/next-phase-task-book-20261211.md，接管现有 4-player-junqi 项目。严格按 N01–N08 执行，以实际当前 HEAD 和本机 workspace 为准，先核对 AGENTS.md、Git 状态、已有修改、规则与测试。优先修复盟友真值泄漏、共享信念的合法证据与归一化、Python/JS 规则差分、非法动作及 PPO 行为策略概率和无动作样本问题；建立协议版本和回归测试。继承外层 PPO 训练器及已有共享内存、AMP、对手池，不重写整个项目。实现可复现训练配置、完整 checkpoint、独立公平评测与模型晋级；历史65%验收按W/N，禁止混用旧观察协议或刷和局分母。按任务书参考 OpenSpiel、DeepNash、CleanRL、PettingZoo、Chessground 和 WebView2，单变量验证算法收益。继续 MyGo 桌面陪练、会话隔离、提示、真实棋谱复盘与增量渲染。未经授权不占用 GPU 长训、不替换默认模型、不上线。每阶段实际修改、检查 diff、运行测试、原子 commit，记录证据和阻塞；只做最小必要修改，不自动 push、不覆盖用户修改、不提交权重及敏感数据。不要仅输出规划；在可独立推进的阶段持续工作，未达标如实标记。
