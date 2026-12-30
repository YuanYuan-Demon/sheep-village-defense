# 保卫羊村阵容规划器

使用原版游戏配置进行前线阵容编辑、战斗仿真、稳定率评估和自动优化。

## 使用

最低运行版本声明为 Node.js 24+，主要开发和验收使用 Windows + Node.js 24.x（CI 固定 24.22.3）；跨版本/跨平台兼容性按需诊断。运行和站点构建无需安装 npm 依赖；开发类型检查前执行 `npm ci`。在本目录运行：

```sh
npm start
npm test
npm run build:site
```

- 本地服务：打开终端显示的地址。首次使用默认巴罗村原版空地图；切换关卡加载原版地形与空阵容、空底阵，保留现有预算；刷新恢复已保存的阵容。
- 阵容导入：通过「导入并评估」选择 `layouts/` 中的 JSON 文件。旧版 8,306 银币比丘村基准阵已归档为 `layouts/比丘村-历史基准阵-8306.json`（旧版手工坐标，不是原版地形），不再自动载入。
- 本地页面：通过本地服务地址访问，不直接打开 HTML 执行自动布阵。
- 从当前源码构建的站点位于 `dist/`，不提交生成目录。
- 数据生成：初始化仓库子模块后运行 `npm run build:data`。
- [玩家布局总索引](layouts/玩家布局总索引.md) 区分可导入阵容与待复核记录；原攻略标签不代表模拟器已验证通过。
- 实际总造价包含墙、塔、节日建筑；通关造价（仅塔）按攻略口径估算，不参与预算约束。

## 玩家阵容复测报告

[攻略“观前须知”第 4 条](../docs/guides/保卫羊村全地图阵型推荐%202026.12.md)将挂机限定在普通波，随机 BOSS 混合波和关底 BOSS 均可手操。手动运行 [Player layout calibration](../.github/workflows/player-calibration.yml)，或从仓库根目录执行 `node defense-planner/scripts/player-calibration.ts --case 22-01` 复测单阵。

[烈焰熔炉 144w 校准记录](../docs/validation/烈焰熔炉144w校准.md)列出固定波次的逐只伤害、击退、眩晕、闪电弹射和火山对照。样本号从 0 开始。

**BOSS 手操模拟默认关闭。** 要添加手操对照，在工作流中勾选 `manual_boss`，或给单阵及分片命令加上 `--manual-boss`。

```sh
node defense-planner/scripts/player-calibration.ts --case 22-01 --manual-boss
node defense-planner/scripts/player-calibration.ts --shard 1/9 --manual-boss
node defense-planner/scripts/battle-trace.ts --layout "defense-planner/layouts/烈焰熔炉-玩家-严谨挂机-144w.json" --mode ordinary --sample 19 --interval 1
```

- **玩家挂机判定**　[正式索引](layouts/玩家布局总索引.md)中标注挂机或可挂的阵容按普通波 512 场评估。至少 507 场零漏达到 99% 的复测阈值。`idleMetTarget` 只用于该组，其他用途返回 `null`。复核队列按普通波零漏率升序排列，BOSS 失利或数据缺失不改变顺序。
- **手操模拟**　开启后只对上述挂机阵额外复跑可用的随机 BOSS 128 场和关底 64 场。`manualBoss` 单列策略和两类结果，关闭或不适用时为 `null`。每个游戏秒最多点名一次，优先选择可见且剩余路程最短的 BOSS，包括仍具 BOSS 身份的转生体。并列时选列表首个。第 i 个样本从第 `i % 25` 帧开始检查，每 25 帧检查一次，编号从 0 开始。未模拟玩家反应、机关、换宝石或引狼。点名频率是实验假设。仿真先将合法点名写入各塔，普通攻击冷却结束时才复核射程和目标资格。预览显示当前可以瞄准的塔数。
- **全自动对照**　所有正式阵仍保留 `ordinary`、`randomBoss`、`boss` 的原始全自动结果。`metTarget` 沿用三类阈值，普通波至少 99%，两类 BOSS 全胜。缺项记为 `null`，不推定手操能过。零漏须全部结算且无漏狼。求解器目标和网页默认自动评估不变。

工作流的 `player-calibration-report` 提供 Markdown 和 JSON。分片和汇总都记录 `manualBossEnabled`，九个分片必须使用相同设置。汇总格式版本 2 中，`idleOutcomes` 和 `idleReviewIds` 对应玩家挂机，`outcomes`、`scopes` 和 `totals` 对应全自动对照。两种造价分列。漏狼数与未结算波数可能重叠。

`paired-calibration.ts` 默认比较静态和动态寻路的全自动成绩。加上 `--manual-boss` 后，攻略挂机阵的两类 BOSS 在两种寻路中都使用点名策略，每种寻路只跑所选的操作方式。各波型的 `control` 标明操作方式。配对报告中的 `metTarget` 按实际操作方式检查三类阈值，`idleMetTarget` 只看完整普通波。切换开关后须另选 `--out` 目录，避免混用检查点。

本地复核时，将同一次运行的九份 `player-calibration-N.jsonl` 解压到仓库外同一目录。使用与分片相同的 Git 提交、Node.js 版本、系统与架构，在干净工作树的 `defense-planner` 目录执行以下命令。第二个参数指定尚不存在的输出目录，父目录须已存在。

```powershell
node scripts/player-calibration-report.ts D:/calibration/input D:/calibration/report
```

## 固定搜索的剩余预算精调

单次修改优先搜索可负担的最高塔级及其邻近等级，再尝试组合升级。当候选仍存在失败波时，另开一个保留约一半剩余银币的搜索分支，防止首项改动占用全部资金而遗漏“补塔 + 升级”等组合。分割预算仅用于生成候选，不改变正式预算上限；通过已有失败波筛选组合，再使用原固定控制样本排序，最终仍需完成全部配置的普通波、随机 BOSS 和关底 BOSS 复测，且各类通过数不得下降。

该分支采用有限候选与 beam 宽度，非全局最优保证；只要常规精调尚有失败波便可能增加搜索耗时，尚未完成同硬件性能对照。正式失败波用于候选筛选后，不再属于独立留出验证。

## 性能基准（Node.js，无额外依赖）

固定复测耗时、逐场一致性和同秒数搜索结果见[逐帧索敌优化对照](../docs/validation/逐帧索敌优化对照.md)。

```sh
npm run benchmark -- --case kaxi-22k-large --seconds 60 --repeat 3 --seed 12345
npm run benchmark -- --case hululu-70k --seconds 60 --repeat 3 --seed 12345
npm run benchmark -- --case kaxi-22k-large --mode review --repeat 3
```

从仓库根目录运行时使用 `npm --prefix defense-planner run benchmark -- ...`。默认输出 JSONL：第一行是环境、Git 提交（及工作区是否有未提交修改）与参数，后续每次运行一行。要保存纯 JSONL，可直接使用 `node defense-planner/scripts/benchmark.ts ...` 重定向。case 固定地图、预算、宝石和正式样本数；kaxi 从空阵开始，hululu 从已有玩家阵开始。review 模式使用已有合法阵容固定工作量，不进行搜索（必要时抬高评估预算以覆盖该阵造价）。

限时模式的 `searchSeed` 固定 ALNS 随机序列，但墙钟截止时完成的迭代数受机器负载影响，不能保证完全复现；固定阵复测用于比较单波仿真吞吐量（reviewWavesPerSecond）。建议同机、相同 Node 版本、同一参数运行至少 3 次，并记录 Git 提交；不以单次耗时作为性能断言。

自适应「预算内最强防御」在至少两个不同阵容完成三类正式全胜后，可使用最后最多四分之一时限，让至多四阵接受同一批新随机 BOSS 混合波复核。优先选整批全胜次数多的阵。换波后仍全部打赢的阵容中选实际造价最低者。原阵在新波次有失利时，可能花更多银币，仍受原预算和库存限制。决胜结果单列在 `timed.tieBreak`，未完成的批次不计分，正式三类成绩保持独立。「达标最低成本」沿用原策略。详见[算法和同预算实测](../docs/validation/全胜阵换波决胜对照.md)。

性能统计默认只在 benchmark 开启，常规搜索通过 `caps.profile: true` 可选启用，输出在 `result.timed.profile`。记录训练、复测、候选准备、算子提案墙钟耗时及各来源的候选、训练和实际替换 incumbent 次数。算子提案时间包含其中的候选准备，不可直接相加；计时包含检查点和调度等待，不等同 CPU 时间。复测计数包括中断前已完成波次；完整复测、筛除、重复、非法和中断分开计数。初始 incumbent 计为一次改善。`timed.profile.reviewScheduling` 分别记录已通过检查点的优先试打波数、数学剪枝、统计剪枝和成本剪枝次数（截止中断的最后一波可能只计入总复测波数）。使用 `--no-profile` 进行不带埋点的对照。

## 目录

| 目录 | 职责 |
| --- | --- |
| src/simulation | 寻路与战斗仿真 |
| src/evaluation | 稳定率评估与搜索编排 |
| src/optimizer | ALNS、拓扑种子、邻域及快速评分 |
| src/data | 从仓库原始数据生成的运行时配置 |
| web | 用户界面及浏览器求解入口 |
| server | Node HTTP 服务及工作线程 |
| scripts | 数据及构建脚本 |
| tests | 回归测试 |
| layouts | 可导入阵容 |

`src/simulation/grid-geometry.ts` 独立提供坐标转换、方向顺序、距离、边界和出入口外延；`battle.ts` 保留原有公开接口。专项回归：`node --test defense-planner/tests/grid-geometry.test.cjs`（仓库根目录），不加载战斗或游戏数据。严格类型检查：安装规划器锁定依赖后执行 `npm --prefix defense-planner run typecheck`，客户端构建也会检查同一配置。Node 24 直接加载 TS，浏览器统一使用擦除类型并改写相对导入后的 JS。已迁移网格几何、A*、空降几何、路径预留、地形、静态路径图及两个独立 ALNS 模块；战斗核心已迁移并通过完整 CI；评价、优化器与 Web 入口均已迁为 TS 源码，服务端使用单独的 Node 类型检查配置；规划器辅助脚本也已迁为 TS 源码，生成数据保留 JavaScript；原 CJS 回归测试保持原有测试语义。最终 CI、跨版本对照和性能验收以实际报告为准。防御塔属性、升级造价、宝石效果和光环计算已迁入 `tower-attributes.ts`；共享帧率及二次多项式计算见 `simulation-math.ts`。独立测试：`node --test tests/tower-attributes.test.cjs`。动态寻路和狼位移状态迁入 `dynamic-paths.ts`，每场战斗独立持有地空共享路径预留、传送计数及随机状态；独立测试：`node --test tests/dynamic-paths.test.cjs`。命中、护盾、灵魂链接、持续伤害及控制状态迁入 `damage-status.ts`，保留死亡/召唤等主循环回调和原随机序列；独立测试：`node --test tests/damage-status.test.cjs`。死亡、分身清理、爆发、转生与复活迁入 `wolf-lifecycle.ts`，每场战斗独立管理待结算死亡队列；主循环仍持有存活/击败计数及转生调用，保留原火山诊断插桩边界。独立测试：`node --test tests/wolf-lifecycle.test.cjs`。事件技能、预热冷却、施法调度与旧版小狼召唤迁入 `wolf-skills.ts`，技能参数按 kind 建立类型契约，保留每只狼的随机序列。独立测试：`node --test tests/wolf-skills.test.cjs`。目标选择、集火、攻击冷却、连击、散射、闪电及波动塔发射调度迁入 `tower-combat.ts`；普通与波动弹道由回调交给战斗主循环。独立测试：`node --test tests/tower-combat.test.cjs`。普通及波动弹道的发射、追踪、运动、命中、溅射和销毁迁入 `projectiles.ts`，保留两类弹道的独立队列、共同追踪编号、反序更新及每帧结算次序；独立测试：`node --test tests/projectiles.test.cjs`。静态落点搜索、子单位路径及停滞判定迁入 `battle-path-helpers.ts` / `battle-progress.ts`，统一 `battle-contracts.ts` 的配置、实体、事件和结果类型，战斗主循环迁入 `battle.ts`，删除手写 `battle.d.ts`；删除 Node 旧入口 `battle.js`，Node 和客户端直接加载 `battle.ts`；浏览器资源仍为 `battle.js` 并由 TS 类型擦除产生。独立测试：`node --test tests/battle-path-helpers.test.cjs tests/battle-progress.test.cjs`。地形与路径图专项测试：`node --test tests/terrain.test.cjs tests/route-graph.test.cjs`（规划器目录），直接加载 TS 模块与生成数据，不加载 Battle。此阶段不修改地形、路径及战斗规则，不改变 CI staged 白名单。

核心脚本供 Node 服务和浏览器 Worker 共同使用。当前支持范围、兼容接口及模型限制见[算法架构](../docs/当前算法架构.md)和[战斗模拟设计](../docs/战斗模拟设计.md)。历史实验与旧修复说明见[归档](../archive/algorithm-history/README.md)。

## 烈焰熔炉 144w 挂机阵

从仓库根目录执行 `node defense-planner/scripts/player-calibration.ts --case 22-01` 复测普通波、随机 BOSS 和关底。网页端请重新导入 [144w 布局](layouts/烈焰熔炉-玩家-严谨挂机-144w.json)，旧存档不自动推断火山位置。该布局按攻略截图登记三座火山占格，保留左下空位。网页和正式复测默认只计占地。详见[修正前后结果和单因素实验](../docs/validation/烈焰熔炉144w校准.md)。

[山贼狼移动对照](../docs/validation/烈焰熔炉移动时序对照.md)固定静态寻路，逐组检查进村判定、整数步进和击退后的下一路点。运行 `node defense-planner/scripts/furnace-movement-diagnostic.ts --samples 512` 可复现普通波配对结果。正式评分保持不变。

单独运行 `node defense-planner/scripts/furnace-volcano-diagnostic.ts --mode ordinary --samples 512` 可按相同波序对比关闭、仅燃烧、仅封塔和两者合用。随机 BOSS 用 `--mode randomBoss --samples 128`，关底用 `--mode boss --samples 64`。两类 BOSS 均可加 `--manual-boss`。盗墓老大专项另支持 [逐帧点名与取消隐身对照](../docs/validation/烈焰熔炉144w校准.md#复现点名对照)。三座火山实例来自截图与配置推定，结果只供[火山校准](../docs/validation/烈焰熔炉144w校准.md#火山主动效果校准)。

## Battle Trace 战斗事件追踪（诊断）

沿用正式复测的固定种子、波序、入口、难度和自适应终止策略。默认扫描各波型正式样本前缀，仅详细重放每类前三个失败波；不会修改阵容或参与求解器训练。指定零基样本编号可重放成功或失败的单波。

关底试玩的「寻路」可切换为「动态 A*（实验）」，切换后从第 0 帧重打，隐藏静态路线。命令行使用 `--path-mode dynamic`，或向 `Battle.simulate`、`Battle.playBattle` 传入 `pathMode: 'dynamic'`。默认 `static` 保留 BFS，自动布阵和正式复测沿用默认值。

```powershell
cd defense-planner
npm run --silent battle:trace -- --layout "layouts/烈焰熔炉-玩家-严谨挂机-144w.json" --mode randomBoss --samples 1 --sample 0 --path-mode dynamic > dynamic.jsonl
npm run --silent battle:trace -- --layout "layouts/烈焰熔炉-玩家-严谨挂机-144w.json" --mode randomBoss --samples 16 > furnace.jsonl
npm run --silent battle:trace -- --layout "layouts/香树镇-玩家-严谨挂机-914w.json" --mode all --samples 8 > fragrant-tree.jsonl
npm run --silent battle:trace -- --layout "layouts/香树镇-玩家-严谨挂机-914w.json" --mode randomBoss --samples 128 --sample 0 > replay.jsonl
```

JSONL 包含 wave-start（输入）、按 sequence 排序的事件、wave-end（结果及出口漏狼、无路线漏狼、未结算）、mode-summary。wolf 为波内实例索引，queueIndex 为原始出场顺序，parent 关联衍生单位。state 默认每 25 帧记录一次，--interval 0 关闭状态采样，--max-events 限制每波详细记录（truncated 明示截断，结尾漏狼/未结算汇总仍保留），--max-traces 限制每类失败回放数量。--sample 从 0 起且须指定单一波型。重放强制检查开启追踪与关闭追踪的战斗结果一致。

mode-summary 的 status=complete 表示指定抽样已执行；all 模式中不可用的波型标记 status=unavailable，并给出 reason、requested 和 scanned=0，失败及漏狼数为 null（不是零漏）。单独请求不可用波型会以非零退出码报错。默认样本数沿用正式复测配置。选定单波时 requested 为抽样池大小，scanned 为实际执行数。

动态模式中，`path` 记录重新规划后的完整预订，替代该狼上一次预订。`path-shift` 表示走完一个节点，`path-clear` 表示一次退还剩余节点。无路时 `path` 为 null，狼停留在原地且能被攻击，终止时仍存活的狼记为 `pending`，原因为 `no-route`。静态模式中，地形图飞行转地面时会从死亡位置按子体偏移出生，必要时记录 `jostle` 的位移目标和帧数。无路转生体仍可受击，终止时存活则记为未结算。其他静态无路事件仍计入漏狼。实际进村标记 `reason=exit`，普通击杀及死亡技能最终结算记录 `defeat`。

在 `defense-planner` 目录执行 `node scripts/furnace-airborne-diagnostic.ts --mode randomBoss --samples 128 --variant euclidean+barrier`，可复跑[烈焰熔炉专项对照](../docs/validation/烈焰熔炉144w校准.md)。`timing` 记录隐身窗口帧数和期间伤害、死亡至转生的帧数、挤位次数、死亡格到落点格的次数和漏出数。可单独追加 `--without-hide` 取消隐身持续时间，或追加 `--focus-original-boss` 每帧尝试集火可见的原始 BOSS。两项开关均只用于随机 BOSS 诊断，默认关闭。

追踪用于诊断，不能替代完整验收。特殊地形、随机数与原版逐帧差异见[动态寻路第三阶段](../docs/validation/Flash动态寻路第三阶段.md)。建议 JSONL 使用 UTF-8 保存（旧版 Windows PowerShell 重定向可能生成 UTF-16）。

首轮固定玩家阵重放证据、对照实验及未核实项见 [Battle Trace 初步校准记录](../docs/Battle%20Trace%20初步校准记录.md)。

## Frame Extractor（本地录像抽帧）

复用仓库根目录的 Video Collector 缓存，不联网，不下载媒体，不改变战斗仿真。默认离线预览；显式选择已采集的 BV/分P 后才写入原分辨率图片和带 PTS 的 JSONL 帧索引。默认 PNG；可选 JPEG、WebP 有损及无损。需要 Node.js 24+；实际抽帧需要 FFmpeg 5.1+（含 ffprobe）。详细用法、输出规范与限制见[录像校准说明](../docs/validation/README.md#本地-frame-extractor)。

```powershell
npm --prefix defense-planner run video:frames -- --id BV1TEad6nErK
npm --prefix defense-planner run video:frames -- --id BV1TEad6nErK-p1 --extract --interval 1 --format jpg --quality 95
npm --prefix defense-planner run video:frames -- --id BV1TEad6nErK-p1 --extract --start 30 --end 40 --every-frame
```

专项测试：`node --test tests/frame-extractor.test.cjs`（在 defense-planner 目录）。无 FFmpeg 时可执行离线逻辑测试，真实解码测试明确跳过；常规 Windows CI 要求真实解码测试执行，缺失工具时尝试安装。

## Frame Analyzer v1.0（证据校验与候选识别）

`npm --prefix defense-planner run video:analyze -- --frames <签名目录> --analyze`，离线只读；默认只校验索引与图片。`--frames` 和 `--profile` 相对路径在 npm 下以调用者的 `INIT_CWD` 为基准，直接 Node.js 启动以当前目录为基准；绝对路径不变。白边窗口定位（支持持续浅色分隔或满足严格条件的短末端白边）、可选人工参考模板、开始战斗旗帜按钮的地图界面与开战阶段候选和地图网格投影均为候选，不是原版规则真值。详见[录像校准说明](../docs/validation/README.md#本地-frame-analyzer)。

## Frame Analyzer v1.1（模板复用与候选时间轴）

使用 `--frames DIR --profile FILE --export-templates` 导出一次人工核验的 schema 2 形状/颜色模板库，使用 `--frames OTHER_DIR --analyze --template-library FILE --timeline` 跨签名分析并输出连续观察段及开战/胜败观察候选。人工 Profile 和便携旗帜统一采用独立多尺度 Chamfer 形状定位及颜色状态分类（Node.js，无额外依赖）。已导出的 schema 2 库可继续使用；schema 1 须重新导出。RGB 旗帜定位已移除，独立胜败状态模板保留。仍依赖窗口定位及局部 ROI，不保证任意录屏布局泛化。详见[录像校准说明](../docs/validation/README.md#frame-analyzer-v11可复用模板库与候选时间轴)。

Chamfer 默认启用分P内位置缓存，每帧仍验证形状与颜色，定期或失配后重新全搜索。`--no-flag-cache` 可禁用；输出缓存命中、完整搜索次数及检测耗时，详见录像校准说明。缓存结果不保证与完整搜索逐帧完全相同，需通过对照验收。

战斗实例中的真实单位与索引槽位分离：静态无路漏出只占用索引，不进入攻击/移动/状态遍历；集火通过索引槽位查找，事件编号与随机种子沿用原索引。

评价系统：普通、随机 BOSS 混合及关底 BOSS 波次采样、种子随机数生成和回放配置迁入 `src/evaluation/wave-sampling.ts`；原 `Stability` 采样入口及默认样本数保留。模块仅依赖生成游戏数据，不加载战斗核心或求解器。专项测试：`node --test tests/wave-sampling.test.cjs`（规划器目录）。

评价系统职责拆分：`board-constraints.ts` 负责地图和候选阵容硬约束；`evaluation-stats.ts` 负责统计聚合；`formal-review.ts` 负责三类正式复测及渐进式复测；`defense-objective.ts` 由训练与正式评价共用，提供残余威胁、目标排序与提前筛选。搜索、精修、预算压缩及限时复测编排迁入 `search-orchestration.ts`；`stability.ts` 聚合公开 API，浏览器 URL 继续为 `stability.js`。专项回归与原测试同在 optimizer 套件。

求解器拓扑割集/廊道种子 `solver-topology.ts` 与路线火力启发式 `solver-evaluation.ts` 已迁入严格类型模块，保留算法及浏览器资源 URL。

种子生成 `solver-seeds.ts` 使用共享阵容、路由和火力评价类型；攻略种子、通用角色模板及随机选择顺序保持原逻辑。

资源类邻域算子迁入 `resource-neighborhoods.ts`，与空间/复合邻域分离；原 `SolverNeighborhoods` 公开入口保留相同函数引用。

空间与复合邻域 `solver-neighborhoods.ts` 使用统一候选条目、火力覆盖、破坏策略及区分普通/联合算子输出的契约；原算子名称、顺序及候选预算不变。

固定搜索与限时 ALNS 主流程 `solver.ts` 统一使用候选、训练统计、复测和算子契约；原浏览器 URL 保持不变。

Web 搜索传输层：本地 NDJSON 请求、静态站点 Worker 与 worker 入口迁入 TypeScript，共享 SearchRequest/SearchMessage 契约；浏览器资源地址仍为原 .js，站点构建与本地服务使用原有类型擦除机制。

Web 主界面中的方案数据校验、默认选择、存储历史及棋盘编辑操作迁入 `plan-state.ts`、`plan-storage.ts` 与 `board-editor.ts`。现由 `app.ts` 调用共享逻辑并负责 DOM 交互，保留原存储键、历史容量、页面资源 URL 和用户阵容格式。

地图分组、菜单键盘交互与聚焦由 `map-picker.ts` 负责；评估总览、零漏率、置信区间、预算及残余威胁展示由 `report-view.ts` 负责。原 DOM 结构、地图顺序和结果文案保持不变。

BOSS 预览由 `boss-playback.ts` 管理帧、集火、播放与重置；`search-controller.ts` 管理评估/搜索任务、取消、报告提交与保存。求解器返回候选只替换阵容格子，原编辑器地形、场景与预算保持不变。

### 重构前后固定样本对照

PR 可通过 `verify-equivalence` 标签启用上述对照的 CI 门禁（下一次完整 determinism Job 生效）。

使用 Windows + Node.js 24.22.3，在同一运行器上准备 main 与候选分支两个 clean worktree。用候选分支的 `scripts/battle-determinism.ts --engine-root <worktree> --path-mode static|dynamic --output <worktree 外的报告文件>` 分别生成扫描报告，再用 `--compare <main.json> <candidate.json> --compare-versions --output <comparison.json>` 严格比较。跨版本模式必须是两个不同的提交、同一运行环境、相同的 640 条固定输入和全部结果哈希；默认同提交确定性检查仍拒绝不同提交。对照仅覆盖选定样本，不能代替完整回归、性能或真实浏览器验收。

编辑器的方案校验、建造操作、棋盘展示及 HTTP 请求校验直接依赖网格、地形、路线、建筑属性与共享评估上限；不初始化战斗主循环或优化器。地形输入校验与评估/搜索上限分别统一至 `terrain.ts` 和 `evaluation/limits.ts`，原公开 API 保留。独立进程模块加载回归见 `tests/build.test.cjs`。

战斗追踪的采集器 `src/simulation/battle-trace.ts` 只依赖战斗核心；正式采样与复测准备由 `evaluation/formal-review.ts` 的 `prepareTraceReview` 提供，命令行显式组合两者。存储、场景表单、报告展示和 BOSS 回放直接导入所需评价 API，不再通过 `Stability` 加载搜索编排或优化器。独立进程加载回归覆盖上述边界；入口与搜索控制器仍按需加载完整业务链。
