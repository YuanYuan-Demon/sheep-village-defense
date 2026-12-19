# 运行时依赖证据

本工作流独立执行并生成供正式 CI 正向融合的运行时报告。对 Git 自动发现的全部规划器回归测试按四个互斥分片执行，每个测试根独立 Node 进程（单文件执行使用 --test-isolation=none，避免额外 runner 子进程掩盖证据），每分片最多两个测试根并行；保留正式 Node 版本、测试工作目录、FFmpeg 和原有测试用例。通过 NODE_OPTIONS 将同步模块 resolve 钩子、CJS require.cache与文件访问观察器传递给 Node 测试子进程及默认继承环境的子进程/Worker。每进程/线程输出独立 JSON，按根聚合，比较静态闭包与实际观察到的额外仓库路径；未跟踪资源、目录访问、未知边界单独报告。原生 fixture 覆盖动态 ESM、CJS、同步/异步文件访问、子进程和 Worker。

观察记录是正向证据，不是完整运行依赖。只记录仓库相对路径和访问尝试，不记录文件内容、外部路径或环境值；resolve 不等同于执行，访问尝试不等同于读取成功。原生程序、浏览器、被显式清空的子进程环境、覆盖 execArgv 的 Worker、提前退出、已有缓存、未触发分支等可能漏记。根未被观察到或测试失败时本次审计失败；不能把没有观察到的路径当作无依赖，不能用该报告删除静态未知根。当前规划器 regression 四分片保持原报告协议；新增独立 data、Flash audit 与 client Node 单测根观察，以及 client Chromium 生成产物观察和基于构建元数据的正向部分源码映射。data 使用正式 Data integrity 的仓库根工作目录、固定递归子模块、原始配置文件检查；每个测试根独立进程，最多两个根并行，TAP 汇总必须完整且无失败、跳过、取消或 todo。未检出子模块导致的跳过不算成功。运行时审计在 main push 后自动生成精确基线报告，并在相关工具、共享 Node 版本或 FFmpeg 初始化配置的 PR 修改时验证追踪实现，也可手动补采；连续 main push 只取消被取代的自动审计；只输出归档，不直接写 GITHUB_OUTPUT 或修改正式 CI，不用来减少原测试数。

报告记录精确 Git commit、Node 版本、分片、入口列表、退出状态、观察边与静态图之外的边。自 #138 起，正式 CI 可读取同仓库 main 手动审计生成的精确基线报告；本次自动维护同时支持 main push 审计。下载至临时目录后先使用同一完整报告校验器验证四个分片，损坏归档不会发布，允许尝试其他同基线候选；Scope 仍再次校验，只将正向观察边用于选测并集。#139 已通过真实 Canary；过期、不完整或不匹配报告仍按静态分析及保守回退处理，绝不进行减法。

## Data 环境观察试点

`runtime-data-observations` 为独立归档，使用 `kind=runtime-data-observations-only`、`group=data`、`discoveredDataRoots` 和逐根 `testCounts`；不使用规划器四分片归档前缀，现有正式选测校验器不消费该报告。子模块内部文件不属于父仓库跟踪路径，仍保留在 `untrackedObserved`，不得当作父仓库中的已解析文件边。该试点只观察 data 测试根，不覆盖数据再生成等正式 Data integrity 的其他步骤，也不减少正式测试。四个规划器分片的命令和 schema 保持不变。
独立 Node 测试进程显式移除继承的内部 `NODE_TEST_CONTEXT`，避免嵌套 `node --test` 被父测试运行器当作递归调用而跳过测试；保留其余环境和 TAP 完整性要求。

## Flash Audit 环境观察试点

Flash Audit 使用正式 `run-suite.cjs audit` 的仓库根工作目录，先执行正式 CI 相同的 `node tools/flash-audit/export.cjs` 归档完整性检查（无 FFDec 参数，不执行 Java 反编译），再对自动发现的 audit 测试根逐根独立 Node 进程追踪，最多两根并行，严格要求 TAP 零失败/跳过/取消/todo。`runtime-flash-audit-observations` 为独立归档，`kind=runtime-audit-observations-only`、`group=audit`、`discoveredAuditRoots` 与逐根 `testCounts`，不被现有正式融合消费。归档预检查只保证环境，不将其观察误归给单个测试根。包括共享战斗引擎一致性测试，不将 Flash audit 整组视为不依赖核心。规划器和 Data 报告协议、执行数量及正式选测策略不变。

## Client Node 单测环境观察试点

client 组复用正式 `run-suite.cjs client-unit` 的 `game-client` 工作目录、锁定依赖安装、FFmpeg 与 Chromium 环境准备，自动发现全部 client Node 测试根；逐根独立 Node 进程、最多两根并行、清除父测试内部上下文、严格 TAP 计数。`runtime-client-unit-observations` 为独立归档，`kind=runtime-client-observations-only`、`group=client`、`discoveredClientRoots` 与逐根 `testCounts`，不被现有正式融合消费。保留当前根之间的 import 关系（`rules.test.mts` 导入 `replay-stream.test.mts`），逐根计数可能重复执行同一用例，不将其合计冒充唯一用例数。临时目录之外的浏览器网络/资源请求、Vite 构建、`test-art.mjs`、`browser-test.mjs` 与可选 `planner-browser-test.mjs` 尚未纳入该根级观察；安装 Chromium 不代表已经追踪浏览器。现有正式 HTML5 client 完整检查保持原状。原 planner/data/audit 报告协议与正式选测不变。

## Client Chromium 生成产物观察试点

复用 client 审计 Job 已准备的依赖和 Chromium，按正式 CI 顺序生成合成 art、构建并执行原有 `npm test` 完整场景。仅显式设置 `CI_BROWSER_EVIDENCE_FILE` 时启用 collector；正式浏览器测试断言、离线 Service Worker、Worker 模拟和测试步骤不改变。通过 Playwright context 的 request/response/requestfailed、serviceworker 与 page worker 事件采集实际观察；只记录同源且存在于 dist 的生成文件相对路径、事件类型和状态码，其他 URL 仅分类计数，不保存原 URL 或查询参数。必须通过原测试且观察到页面及脚本才写出新归档，记录实际 checkout commit 与 Node。报告 `runtime-client-browser-observations` / `browser-generated-observations-only` 与 Node 归档分离，`sourceMapping=unresolved`；打包产物不直接视作源码路径，未观察到的缓存、Worker、原生或浏览器内部执行不能作为无依赖依据。该试点不追踪 Vite 源到产物映射、构建过程或可选 planner browser，不参与正式选测，增加审计运行成本，尚无性能收益结论。

## Chromium 产物到源码的正向映射

仅审计 build 设置 `CI_BROWSER_BUILD_MAP_DIR`，Vite main 与 worker 的 Rollup generateBundle hook 记录实际 chunk 模块 ID（仅 Git 已跟踪仓库路径；虚拟、外部、包、未跟踪/转换模块分类计数）、产物文件名和 SHA-256；元数据写在 runner 临时目录，不修改 bundle。完整 Chromium 测试后，将观察到的 dist 文件与同名且字节 SHA-256 一致的 chunk 记录连接；public 资源必须是同相对路径、Git 跟踪且字节一致才补充边。报告 source-report.json 只提供正向部分映射，原 report.json 保留，未匹配产物、生成 art、SW 生成过程及未解析模块不被当作已解决依赖。仅允许同 checkout SHA/Node 的报告，所有源路径必须跟踪；真实主 chunk 缺映射时审计失败。普通构建不开启采集；没有额外 sourcemap 或运行产物写入，不改变正式选测。Worker 映射以真实产物 hash 匹配为准，不按名称猜测；Vite 打包包含关系不等同于每个源码模块实际执行。仍待验收可选 planner 浏览器与构建脚本依赖。

每份构建元数据同时记录 Git checkout SHA 和 Node 版本，join 拒绝不一致记录；原始元数据随浏览器报告一并归档，普通 Vite 构建不加载审计模块。

## 多环境 Node 报告统一校验

独立校验 Job 在四类采集全部成功后下载同一工作流的原始归档，复用既有四分片 regression 精确基线校验器；对 data/audit/client 逐组校验 checkout SHA、Node、发现入口集合、分组、完整行、真实测试计数、根观察、路径合法性与未知标记。全部组必须完整且无重复入口才生成 `runtime-node-validated-observations`，归档为 `validated-node-observations-only`。全部四类 Node 环境的 untrackedObserved 保留原始相对路径，并增加明确的未知原因，不加入已跟踪边；统一报告拒绝缺失该字段、越界路径或误归为未跟踪的已跟踪文件。规划器复用原四分片校验器后从原始行补充这些信息，旧版 readEvidence 的投影及正式 Scope 行为保持不变。规划器与其他环境统一使用明确 TAP reporter 和逐根完整计数；每根必须有非零实际用例、全部通过、零失败/跳过/取消/todo，同时满足退出码与根观察。严格统一校验要求全部四组的 testCounts，旧版正式 readEvidence 仍兼容原四分片协议。汇总分别输出各组实际逐根执行次数及具备计数的根数，不能将逐根重复导入的用例数冒充唯一用例数，也不能以正式回归计数代替审计计数。浏览器报告独立存在，不归属到任何单测根；统一报告目前只供审计，不由正式 Scope 消费，不降低既有门禁。已合并的 planner 兼容协议不变，未完整采集时不发布统一报告。

## Client Job 级证据校验与并集

统一校验 Job 同时验证同 checkout 的浏览器原始观察、源码报告与 Rollup 元数据；利用 producer 已对实际 dist 计算的 SHA-256 重放映射，核对所有行、源码并集和未知信息；非零请求失败数保留为 `browser:failed-requests:N` 未知原因，不会被静默忽略。该 Job 不持有原始 dist，不能声称独立重算原产物字节；public 文件仍从同 checkout 核对。客户端单测依赖与浏览器源码正向边只在 `client` Job 层取并集，保留 Node 根、浏览器入口、目录、未知原因及未映射产物；不把浏览器观察分配给单个 Node 测试，不覆盖 art、构建完整过程或可选 planner browser。独立归档 `runtime-client-job-validated-observations` 仅供审计，不进入正式 Scope，保留全量回退。

## Gitlink 正向依赖试点

Data 采集在固定子模块 checkout 中，依据父 Git tree 的 160000 commit 条目和对应子模块 commit 的实际普通 blob 证明内部观察路径归属于 Gitlink。聚合 Job 同样检出固定子模块、重新从 Git tree 计算并严格对照 proof；只新增父仓库 Gitlink 正向边，保留全部原始未跟踪路径和 unknown。缺失、未跟踪、符号链接或不匹配条目不映射。独立 runtime-gitlink-validated-observations 不参与正式 Scope；此试点只覆盖 Data 已固定检出的子模块，不消除其他环境或原始观察的不确定性。

## 不确定依赖治理清单

基于同一次已校验的四组 Node 原始报告及 Gitlink proof，逐根保存 staticUnknown、runtime unknown、目录、未跟踪路径、静态闭包外正向观察和 Gitlink proof。分类分别统计去重测试根数及根—原因关系数，按根数排序，未知新类别进入 other-static/other-runtime 并保留原文。Gitlink 已映射也不删除原始不确定性。独立 runtime-uncertainty-inventory 归档只用于确定后续治理优先级，不参与正式选测。浏览器 Job 的未知仍由独立归档保留，不混入 Node 根统计。

## 目录与通配模式采集边界

运行时追踪器对仓库根的目录遍历显式保留 `repository-root-directory-access` 未知原因（根不伪造为普通相对路径），而不是静默丢弃。`fs.glob`/`globSync`/`fs.promises.glob` 的输入是模式或模式数组，不作为普通目录路径记录；保留 `glob-pattern-access`，未解析匹配范围、选项或惰性迭代时不宣称已解决依赖。普通 readdir/opendir 目录观察不变。两个新未知原因进入 resource-access 分类；原始正式 Scope 和历史报告协议不变。新增原生进程测试覆盖根目录遍历、普通目录、同步与异步 glob。

## 固定文件读取

`semantic-dependencies.cjs` 仅在能定位 Git 跟踪文件、识别命名空间绑定，并确认全部访问都是支持的直接读取时解除对应 `file-io` 标志。CJS 可以先用 `__dirname` 定位仓库根，再拼接文件名。`const` 不能保证 CommonJS 的 `path` 对象不可变；同文件内只接受直接调用 `join`/`resolve`，方法改写、别名逃逸、mock 或其他无法证明的用法均保留 `file-io`。ESM 试点限 `import * as` 引入的 `node:fs` 和 `node:path`、`resolve(import.meta.dirname, ...相对字面量)` 和不可变常量引用。无法定位的读取、写入、别名逃逸、对象简写、重新导出以及修改 `import.meta` 等情况仍保留未知；已确认的文件边不会因同模块中还存在动态访问而删除。

`flash-combat-reader.ts` 为固定归档提供 `readDefaultSwf()`，`flash-combat-evidence.ts` 保留原有导出和接受任意 `--swf` 路径的命令行入口。原有固定归档测试只依赖读取器和归档。独立的 `flash-combat-cli.test.cjs` 检查兼容导出、默认调用、显式 `--swf` 和错误退出，不把动态参数引入固定读取器。分析器没有添加业务文件白名单。

## 生产源码单文件影子验证

运行时审计在 `runtime-uncertainty-inventory` 归档中同时提供 `report.json` 和 `source-shadow.json`。后者按 `defense-planner/{src,scripts,web}` 下每个非声明 `.ts` 文件模拟单文件修改，要求正式计划仍完整回退。只比较规划器回归入口，不把浏览器、构建、数据再生成或其他 Job 当作 Node 测试。报告不写选测输出。

先计算纯静态候选，再与同提交、完整通过校验的运行时观察（含目录边界）对照，避免把要核对的数据提前并入候选。`outsideStatic` 是不在静态依赖中的已观察入口，`outsideCandidate` 是加入静态未知保护后仍遗漏的入口，`auditUnprotected` 再排除统一审计报告中有未知的入口（`runtimeUnknown`，含未跟踪路径）。`unprotected` 仅排除正式 Scope 四分片投影中有未知的入口（`scopeRuntimeUnknown`），警告采用此口径。两者均不把观察到的正向边提前并入候选，也不假设实际 PR 一定有可用的精确基线。汇总按源码文件计数。`withoutObservation` 指没有观察到回归入口访问，不是可跳过的依据。任何零遗漏结论都仅限本次观察。

在同一提交的干净检出中，`INPUT` 为含四个 `runtime-dependency-shard-*` 和 Data、Flash audit、Client Node 原始归档子目录的绝对路径，`OUT` 为仓库外的新目录。使用固定 Node 版本，在仓库根运行：

```bash
npm ci --prefix .github/ci-deps
node --test .github/scripts/*.test.cjs
node .github/scripts/runtime-source-shadow.cjs "$INPUT" "$OUT/source-shadow.json"
```

### 本地 P0 验收

Windows、Node 24.22.3；对照点 `d1427a1` 已包含克勒蒙村回归，代码验证点 `7e4e71f`。二者均发现 95 个入口。静态未知由 51 降至 31，18 个固定归档入口及 2 个录像索引入口均定位到了文件。独立测试变更示例 `battle-progress.test.cjs` 的纯静态计划由 55 个入口降至 33 个，其中规划器由 46 降至 27 个。这是计划数量，不是运行时间；精确基线的历史观察仍可扩大候选。

- CI 工具测试 97/97。正式规划器四批 550/550；运行时审计 95/95 入口，逐根执行 550 + 9 + 6 + 13 次，未跳过。逐根执行数不是去重用例数。5 条子模块路径证明归属 2 个 Data 入口，保留 21 个有运行时未知的入口。
- 静态、动态各 640 个固定样本分别重复两次，结果一致。类型检查、数据再生成及字节校验、站点构建、合成素材 Chromium 离线测试通过。
- 74 个源码场景，5 个存在静态闭包外访问，均由未知保护覆盖。`build-data.ts`、`flash-combat-evidence.ts`、`battle-contracts.ts`、`search-protocol.ts` 未观察到回归入口访问。此结果不能取代 GitHub 合并预览、真实单文件 PR 或其他 Job 的验证，未启用生产源码缩减。
