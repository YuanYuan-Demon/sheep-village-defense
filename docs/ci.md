# GitHub Actions 自动化验证

## 验收策略

Windows 原生环境是主要开发及验收环境，性能对照优先保持硬件、Node 版本、种子、样本、预算和并发一致。规划器最低运行版本声明为 Node.js 24.0.0；主要开发、正式验收及常规 CI 固定使用 Windows + Node.js 24.22.3（常规 CI 版本已通过 #73 本机验收），规划器运行无需 npm install；Quick checks 安装锁定依赖并严格检查 TypeScript；HTML5 客户端使用其锁定依赖。升级具体版本须记录 Node/V8 并重新验证，不自动追逐最新补丁。不配置跨 Node 版本或 Linux 兼容性 CI。不减少测试用例、样本数或断言，不将 V8 模拟执行视为原生验收。

取消全仓库 LF 规范化专项，不批量转换历史文件、不批量修改现有 .gitattributes 规则。仅对 archive/flash-original/** 增加 -text，禁止 Windows checkout 将原始 XML 的 LF 转换为 CRLF，保持归档 Git blob 的原始字节与 manifest 哈希一致。已有生成数据（data 下的 JSON/JSONL 和规划器 data.js、terrain-data.js）继续执行 LF 与原始字节校验；原版 Flash 归档保留原始字节，禁止为统一换行符而重写原始资源。

| 事件 | 自动执行内容 |
| --- | --- |
| 非 main 分支 push | 不启动独立 Workflow；有 PR 时由 PR synchronize 触发 |
| 目标为 main 的 PR 创建或更新 | 始终执行范围判定与聚合门禁；按变更选择相关套件 |
| main push | 构建站点并上传正式产物，不重复 PR 回归 |
| 手动运行 CI | 所有已存在的功能套件及聚合门禁 |

范围判定使用 PR 合并预览与确切 base SHA 的 Git diff，关闭重命名检测，考虑新增、删除和改名。判定失败阻断门禁，不默认跳过测试。

范围判定 Job 单独使用 `fetch-depth: 0`，确保即使 PR 分支落后 main 多个提交，事件中的确切 base SHA 仍存在于本地对象库。仅取最近两次提交会在旧 base SHA 不在浅克隆范围时触发 `bad object`，导致范围判定失败并跳过全部验证；其他 Job 仍保持浅克隆。

- `tools/flash-audit/` 和 `docs/validation/flash-client/`：Flash 归档完整性及现有审计测试。
- `game-client/`：锁定依赖安装、FFmpeg、Playwright Chromium、规则、合成资源、构建、浏览器测试；构建额外执行规划器统一 `tsconfig.json` 的严格类型检查，覆盖已迁移的四个仿真 TS 模块及其类型契约测试。
- 根 README 与普通 Markdown 文档、规划器 Web CSS、单独修改的已列入 staged 白名单的隔离套件测试文件属于第一批低风险 staged 范围；具体执行策略见下文。
- 其他路径（含规划器业务源码、核心战斗测试、原始归档、数据、子模块、CI、自身测试及未知文件）：继续使用旧策略与候选计划的并集。混合变更只要包含一个非白名单路径，就回退到该保守策略。删除整个组件后不调用已不存在的套件。独立组件自动测试统一纳入同一 workflow，不再各自配置 push/PR 工作流。

## 精细影响分析（第二阶段：低风险 staged rollout）

- `.github/config/modules.json` 列出已知输入路径；`test-suites.json` 注册每个现有测试文件及套件输入，允许多重依赖。新增、遗漏或重复注册测试会阻断门禁。
- `impact.cjs` 同时计算三份计划：candidate（依赖图候选）、shadowSelected（旧策略与候选的并集，作为原覆盖基线）和 selected（实际执行）。CI 的 `CI_IMPACT_MODE` 当前为 `staged`；Scope 日志及 Job Summary 会显示策略、三份套件清单及回归文件数量。仍支持显式 `shadow` 模式进行纯影子对照，`enforce` 仅供后续评估，不作为当前默认。
- 当前 staged 白名单严格限定为：根 README、`defense-planner/README.md`、`docs/validation/` 之外的普通 Markdown；`defense-planner/web/**/*.css`（执行站点构建及独立的嵌入式宝石/建筑图标资源回归）；以及仅修改 `benchmark`、`assets`、`video`、`data`、`frames`、`evidence`、`app`、`alns` 或 `pathfinding` 注册测试文件的 PR（分别执行完整 benchmark、SVG 资源、视频索引采集、数据完整性、视频帧处理、原版 SWF 证据、规划器应用、独立 ALNS 单元测试或寻路几何/A*/路径预留回归套件）。文档变更不启动业务测试；CSS 变更执行站点构建及独立图标资源回归；benchmark、web-assets、video-collector 测试变更分别执行对应完整套件；data 测试变更执行全部数据测试，并保留子模块原始配置检查及数据提取/生成字节一致性验证；frame-analyzer 与 frame-extractor 测试变更执行完整 frames 套件及原生 FFmpeg 合成媒体回归（不跳过 FFmpeg）；flash-combat-evidence 与 flash-volcano-evidence 测试变更执行完整 evidence 套件，解析固定原版 SWF 并核对字节码证据；build、layout-editor 与 gem-budget 测试变更执行完整 app 套件（本地站点构建、localhost 服务、编辑器集成及宝石预算/选择器测试，不访问外部网络）；`solver-alns.test.cjs` 与 `solver-alns-policy.test.cjs` 只加载各自纯算法模块，使用合成候选与评分元数据，执行完整 `alns` 套件；两个生产模块同时保留 optimizer 输入分类，生产变更仍回退 shadow。 `pathfinding` 套件包含 `flash-airborne-geometry`、`flash-astar` 与 `path-reservations` 三个不调用 `Battle.simulate` 的独立回归入口；分别保留 pathfinding、SWF evidence、运行数据及原始数据输入依赖。仅修改这些注册测试文件时执行完整 pathfinding 套件，寻路生产源码仍因同时影响 simulation 消费者而回退 shadow。实际数据文件、子模块、视频/帧处理生产脚本、SWF 归档、证据解析器、Web app、服务端或站点构建脚本变更仍回退 shadow。
- 只要 PR 同时修改白名单外文件、核心战斗/寻路测试、求解器/评价、游戏数据、原始归档、校准/取证、客户端、CI 配置或未知路径，就整体回退到 `shadowSelected`。未知路径及 CI 配置仍触发全量；混合 PR 不会只执行白名单部分。
- Flash audit 与 HTML5 client 继续由 `scope.cjs` 的既有独立组件规则处理：只修改各自组件时，旧策略本身就只选择 audit 或 client，不需要再加入 staged 白名单。`simulation`、`optimizer` 与 `calibration` 仍保守回退，因为它们直接依赖核心战斗引擎、评价或校准链路；`app` 仅对三个已注册测试文件开放 staged 精准执行，Web app、server、site-build 及其他生产依赖变化仍回退 shadow。`alns` 从 optimizer 中拆出两个不加载 Battle/Stability 的单元测试文件，其他 optimizer 集成测试不变；后续若要进一步缩小核心套件范围，应先拆分测试套件和依赖图，再逐项 Canary，而不是直接放宽文件白名单。
- 核心战斗仿真源码及其测试不在白名单。战斗、寻路、技能、伤害、路径、地图规则等变更继续执行完整回归、数据/审计/客户端相关检查及静态/动态确定性；确定性仍保持两种模式各自两次独立进程、每次 640 样本，共 2560 场，不减少任何样本或断言。
- 真实 staged canary 已验证：PR #91 仅修改 `benchmark-console.test.cjs`，candidate/selected 仅为 benchmark，6 个回归文件、18 项测试通过，Shadow 保留 14 个套件；PR #92 仅修改 `web/style.css`，candidate/selected 为 assets + build，SVG 资源测试 3/3 及站点构建通过；PR #95 仅修改 `web-assets.test.cjs`，candidate/selected 仅为 assets，1 个回归文件、4 项测试通过；PR #98 仅修改 `video-collector.test.cjs`，candidate/selected 仅为 video，1 个回归文件、13 项测试通过且不需要 FFmpeg；PR #101 仅修改 `config-coverage.test.cjs`，candidate/selected 仅为 data，完整 Data integrity Job 通过，10/10 测试通过，固定子模块、数据生成及原始字节检查全部成功；PR #103 仅修改 `frame-extractor.test.cjs`，candidate/selected 仅为 frames，2 个回归文件、36/36 测试通过，5 项原生 FFmpeg 合成媒体测试实际执行；PR #105 仅修改 `flash-volcano-evidence.test.cjs`，candidate/selected 仅为 evidence，2 个回归文件、21/21 测试通过。七次 canary 均保留 14 个套件的 Shadow 对照，Quick checks 与 PR quality gate 成功，无关检查明确 skipped。PR #94、#97、#99、#102、#104 新增的 assets、video、data、frames 与 evidence 白名单均已通过真实 canary。 PR #110 仅修改 `gem-budget.test.cjs`，staged 实际执行三个 app 文件，18/18 测试通过，Quick checks 与 PR quality gate 成功，其他 Job skipped，验证 PR #108 的 app 规则。
- [PR #112](https://github.com/YuanYuan-Demon/sheep-village-defense/pull/112)（[CI #382](https://github.com/YuanYuan-Demon/sheep-village-defense/actions/runs/49212987126)）验证 #111 的 `alns` staged 路径：仅修改 `solver-alns-policy.test.cjs`，`staged-low-risk`，candidate/selected 均仅为 alns，Shadow 对照 15 套件 / 63 回归文件；实际执行两个注册文件，11/11 测试通过，无失败或跳过，矩阵 `ffmpeg=false`。Scope、Quick、Regression、PR quality gate 均成功，Data、Audit、Client、Build、Determinism skipped。临时 Canary PR 验证后关闭，未合并。
- [PR #120](https://github.com/YuanYuan-Demon/sheep-village-defense/pull/120)（[CI #415](https://github.com/YuanYuan-Demon/sheep-village-defense/actions/runs/49310633220)）验证 #119 的 `pathfinding` staged 路径：仅修改 `flash-airborne-geometry.test.cjs`，`staged-low-risk`，`stagedApplied=true`，candidate/selected 均仅为 pathfinding，Shadow 对照 16 套件 / 63 回归文件；实际执行三个注册文件，21/21 测试通过，无失败或跳过，矩阵 `ffmpeg=false`。Scope、Quick、Regression、PR quality gate 均成功，Data、Audit、Client、Build、Determinism skipped。#119 同时修改注册表与仿真源码，完整 CI #413 的 13 个 Job 全部成功；生产源码仍保持保守 shadow 回退。
- 上述 Canary 仅验证已注册测试文件的 staged 精准执行，不证明任意生产变更可以安全缩小测试范围。后续扩大范围仍需独立依赖分析、选择逻辑单测及逐套件真实 Canary。
- `shadow` 模式可作为回滚/对照手段；若 staged 选择或注册校验异常，Scope Job 失败并阻断门禁。手动 CI 仍强制全量，不受 staged 白名单影响。

## 回归与数据验证

- 快速检查使用 Windows 上的 Git Bash 检查已跟踪规划器 JavaScript 语法；规划器相关 PR 与手动运行覆盖 Windows 全部测试文件，最多四个动态 Node 原生批次，每个批次最多并发两个测试文件。
- 原生媒体回归批次要求 FFmpeg/ffprobe 可用，缺失时尝试 Chocolatey 安装；安装或原生解码测试失败即失败，不将跳过视为通过。测试使用本地合成视频，不联网下载玩家录像。
- 数据完整性递归检出固定子模块，检查状态和四份原始配置非空；运行现有 data/tests 全部测试（包括原始 SWF 完整性）。重新执行两个数据提取脚本和规划器数据生成脚本，生成前后要求受约束文件无 CR 且未经过 Git 过滤的 blob 哈希与 HEAD 一致，并确认 data/ 与 defense-planner/src/data/ 无修改或未跟踪输出。
- 同版本确定性针对当前检出提交（不是历史固定引擎），静态、动态模式各由独立 Node 进程重复 640 个固定样本（随机 BOSS 128、普通 512），共 2560 场；逐波核对输入、完整结果哈希、结算及环境身份。`--require-identical` 出现差异、覆盖缺失或证据错误时失败，保留扫描及差异报告 14 天。报告中的非有限数保留为规范化 `{nonfinite: ...}` 标记，避免 JSON 把 Infinity 静默写成 null 而无法复核结果哈希；旧报告仍可使用非门禁的普通比较。确定性不等于原版准确性或零漏达标。
- 每次规划器相关完整 CI 运行一次正式站点构建（独立构建测试仍保留）；main push 上传正式产物，不重复全量回归。相同 ref 的旧 CI 自动取消。

- 对明确要求行为保持的 PR，添加 `verify-equivalence` 标签后，在下一次完整 determinism Job 中额外使用同一 runner 和 Node 版本、独立干净 main 基线工作树运行静态、动态各 640 波，与当前合并预览的第一次扫描逐波严格比较。保留两份提交身份、完整结果及差异证据，差异阻止门禁；不替代原来的 2560 场重复验证。故意修改游戏规则的 PR 不应使用此标签。仅覆盖固定样本，不能证明性能或全局求解结果一致。
- 同一标签启用固定工作量性能对照：卡西村 `kaxi-22k` 和呼噜噜村 `hululu-70k`，各 3 对、交替执行顺序、单进程、seed 12345，保留原 512/128/64 样本，不使用搜索截止时间。校验版本、环境、预算及完整复测摘要一致，保存 12 份 JSONL 和墙钟比值/CPU 时间。未规定性能阈值，速度变化由实测报告评审，不把固定复测速度等同于 ALNS 限时搜索质量。
- 同一标签在 HTML5 客户端 Job 中追加规划器真实 Chromium 冒烟：本地 HTTP 服务和实际静态构建分别测试建塔、编辑等级和宝石、持久化、评估、JSON 导入导出、真实 NDJSON/浏览器 Worker 搜索传输。该冒烟仅验证交互与传输，不以短时搜索结果证明求解质量。

## 本机主要验收

在独立、干净的 Windows 工作树中针对待合并的固定提交或合并预览执行。新引入功能和缺陷修复必须补充相应回归；普通功能 PR 默认完整功能回归，纯文档/配置变更按影响范围选择验证，说明未执行事项。大规模战斗采样按实际引擎影响决定，不无条件重复已经验证的相同输入/引擎。

```powershell
git submodule update --init --recursive
node --version
ffmpeg -version
ffprobe -version
$env:FRAME_EXTRACTOR_REQUIRE_FFMPEG = "1"
node --test data/tests/*.test.cjs
node data/scripts/extract-wolf-growth.cjs
node data/scripts/extract-extra-config.cjs
node defense-planner/scripts/build-data.ts
git diff --exit-code -- data/ defense-planner/src/data/
git status --short
npm --prefix defense-planner test
npm --prefix defense-planner run build:site
```

在同一干净工作树中进行同版本确定性验证，报告写至仓库之外。以下从仓库根目录执行（每一步失败立即停止）：

```powershell
$out = Join-Path ([IO.Path]::GetTempPath()) ("sheep-determinism-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $out | Out-Null
$script = 'defense-planner/scripts/battle-determinism.ts'
foreach ($mode in @('static', 'dynamic')) {
    $a = Join-Path $out "$mode-scan-1.json"
    $b = Join-Path $out "$mode-scan-2.json"
    $comparison = Join-Path $out "$mode-comparison.json"
    node $script --path-mode $mode --output $a
    if ($LASTEXITCODE -ne 0) { throw "Scan 1 failed: $mode" }
    node $script --path-mode $mode --output $b
    if ($LASTEXITCODE -ne 0) { throw "Scan 2 failed: $mode" }
    node $script --compare $a $b --require-identical --output $comparison
    if ($LASTEXITCODE -ne 0) { throw "Determinism failed: $mode" }
}
Write-Host "Determinism evidence: $out"
```

每一步必须检查退出码，不得将失败或跳过算作通过。数据验证还需按 CI 的未过滤 blob 校验确认实际 LF 字节，不能仅依赖 git diff（Git 可能自动规范化换行符）。保存实际提交与环境、测试完整日志、结算统计和未验证事项；合并前核对最新 main 和 PR head，合并后确认 tree 与已验证合并预览一致。

## 合并门禁

聚合检查 `PR quality gate` 始终在 PR 及手动 CI 中运行。范围判定必须成功；每个被选择的 Job 必须成功，未选择的 Job 必须明确为 skipped；失败、取消、缺失判定或意外跳过均阻断。仓库设置应要求 main 必须通过 PR、该聚合状态检查及严格同步最新 main；不允许直接推送或绕过。Workflow 提交本身不能修改仓库规则集，需在 GitHub Settings → Rules → Rulesets 中确认 PR CI 规则集为 Active、目标为 main、required status check 为 `PR quality gate`。

若 Actions 额度或服务不可用，不得宣称远端 CI 已通过。只有维护者明确接受本机替代证据、确认风险并授权后，才可按既定流程 Squash Merge。保留完整测试覆盖率，不以替代环境为由省略相关测试或减少样本。

## 站点产物

main 推送、规划器相关 PR 及手动 CI 运行 `npm run build:site`；仅 main push 成功上传 `defense-planner-site`（保留 14 天）。不自动部署 GitHub Pages 或发布 Release。带 [skip ci] 的提交不会自动触发相应 push/PR CI；如需要正式产物，须另行安排构建。

## 专项实验

- Battle determinism diagnostic 仅手动触发，固定 Windows + Node 24.22.3，使用两个独立 runner 重复历史固定引擎的 640 波扫描，保留样本和逐帧差异诊断。不再运行 Linux 或跨 Node 版本矩阵；常规同环境门禁保持不变。
- Player layout calibration 仍为手动工作流，Windows 上保留九个分片及代表性校准套件，原采样数量和报告附件不变。
- Defense planner benchmark 仍为手动 Windows 工作流；默认 core、timed、60 秒、3 次重复、种子 12345、并发 1。样本数不变，JSONL 与可导入布局保留 30 天。共享 runner 性能仅供参考，正式对照以受控 Windows 本机为主。超时或脚本错误不得视为已验证达标。

## Actions 依赖维护

保留 checkout、setup-node、upload-artifact v7（Action 自身 Node.js 24），常规项目 CI Node.js 24.22.3，禁用无需使用的包管理器缓存。Dependabot 每周分组检查 Actions 依赖，最多同时打开 3 个更新 PR，不自动合并。

## 分阶段拆分：evaluationMetrics

仅将 `evaluation-stats.test.cjs` 和 `defense-objective.test.cjs` 从 optimizer 拆至 evaluationMetrics。两个测试使用合成评分/统计对象，目标模块只含类型导入，不初始化战斗、正式复测、优化器或外部数据。生产输入集合暂时完整继承 optimizer，不缩减原 candidate 覆盖；仅这两个测试文件的单独或组合变更进入 staged，执行两个完整测试文件。生产、混合核心、未知文件及手动运行仍采用原保守策略。注册表中的测试文件集合不变。新增选择逻辑测试覆盖单文件、同套件组合、生产输入、混合及全量回归。必须先验证本配置 PR 的完整 CI，再在配置进入 main 后用独立单文件 PR 执行真实 Canary，不能以单测或配置变更 PR 代替。

`evaluationMetrics` 已完成真实 Canary：[PR #128](https://github.com/YuanYuan-Demon/sheep-village-defense/pull/128)（[CI #49590790437](https://github.com/YuanYuan-Demon/sheep-village-defense/actions/runs/49590790437)）仅修改 evaluation-stats.test.cjs，实际 staged-low-risk、candidate/selected 仅 evaluationMetrics，Shadow 85→实际 2 个文件，5/5 通过、0 失败或跳过，ffmpeg=false，Scope 26/26、Quick、Regression、Gate 成功；临时 PR 关闭未合并。#127 已 Squash Merge 至 1f3a2c0，main 构建成功。

## 分阶段拆分：boardGeometry

从 simulation 迁移四个独立棋盘几何/地形/路径基础测试：grid-geometry、terrain、route-graph、battle-path-helpers（共 16 个原测试用例）。传递运行时依赖限于上述模块和生成 data.js，terrain 测试另读取原始 terrain-types.json；不加载 Battle.simulate、Stability 或 optimizer，无外部 I/O、Worker、子进程。新套件完整继承 simulation 原生产输入集合，不缩减 candidate 覆盖；仅四个已注册测试文件的修改进入 staged，生产变更及非白名单混合仍回退 Shadow。与既有白名单测试混合时取套件并集。94 个注册文件、85 个规划器回归文件不变。先完成本配置 PR 完整 CI，再在合并后的 main 上运行独立单文件真实 Canary；在该 Canary 通过前不新增其他套件。

`boardGeometry` 已完成真实 Canary：[PR #130](https://github.com/YuanYuan-Demon/sheep-village-defense/pull/130)（[CI #49692399365](https://github.com/YuanYuan-Demon/sheep-village-defense/actions/runs/49692399365)）仅修改 grid-geometry.test.cjs，实际 staged-low-risk、仅 boardGeometry，Shadow 85→实际 4 个文件，17/17 通过、0 失败或跳过，ffmpeg=false，Scope 28/28、Quick、Regression、Gate 成功；临时 PR 关闭未合并。#129 已 Squash Merge 至 c576639，main 构建成功。

## 分阶段拆分：combatComponents

从 simulation 迁移 damage-status、wolf-lifecycle、wolf-skills、tower-combat、projectiles、tower-attributes 的六个独立组件测试（共 34 个原用例）。源码检查确认测试使用组件 API、静态生成数据及测试内回调/对象，不调用战斗主循环、正式复测或求解器；组件运行时依赖为 grid-geometry、simulation-math、damage-status、terrain、生成 data.js 等，不含外部文件读取、动态加载、Worker 或子进程。类型引用不等于运行时模块初始化。此处独立是指不加载战斗主循环，而非不依赖任何战斗规则。新套件完整继承 simulation 原生产输入，生产及非白名单混合仍回退 Shadow；与其他既有白名单测试取套件并集。注册 94 个、规划器回归 85 个文件保持不变。先完成完整配置 CI，获授权合并后再执行独立单文件真实 Canary，不在 Canary 通过前新增下一套件。

## 自动依赖分析：独立影子审计

从历史 #115 复用锁定的 dependency-cruiser 18.9.1、ts-morph 28.0.0 和补充 AST 分析器，不替换现有注册表、执行器或 staged 规则。独立 `Dependency shadow audit` 工作流仅在分析工具本身变更或手动执行时运行；常规 CI 的真实选择、回归矩阵、门禁及 FFmpeg 策略保持不变。审计校验实际 Git 跟踪测试与注册表完全一致，归档当前变更及每个已开放 staged 测试文件的单文件假想选择对照，分别报告静态推断的影响、未知根、实际计划外的推断边和不确定原因。类型引用、静态路径提示等保守边不等同于运行时依赖；假想单文件计划不替代真实 PR Canary，不能据此启用 auto/enforce。旧分析器与库增强分析器不确定率在同一工作树上重新计算，不沿用旧版本测量结果。

影子报告 schema 2 额外保存每个未知原因的原始模块、受影响测试入口集合及数量，以及各现有套件对战斗主循环、Stability 和不确定依赖的传递覆盖。原因可重叠；优先定位共享来源，而非把同一未知依赖在每个下游测试重复视为独立缺陷。此证据不自动修改套件归属或白名单。

## 自动选测迁移：执行器与业务注册表解耦

`run-suite.cjs` 直接使用 `test-discovery.cjs` 从 Git 跟踪文件发现 regression、data、audit、client 四种执行环境。规划器 regression 仍严格执行 Scope 提供的矩阵文件列表，并拒绝空列表、重复、未知或跨执行环境入口；data/audit/client-unit 执行各自发现的完整测试组。工作目录、独立 Node 进程、并发 2、FFmpeg、确定性和质量门禁保持不变。新增测试入口不再需要为执行器登记业务套件，但当前正式 Scope 的注册表一致性校验仍然生效，因此本阶段不宣称端到端免注册。后续在自动依赖选测替换 Scope 后才移除该限制；不再扩展人工业务套件或白名单。

## 自动依赖图接管 Scope（第一阶段）

正式 Scope 改用 `automatic-impact.cjs`，安装锁定分析依赖并从 Git 自动发现测试，按静态反向依赖和所有不确定根生成文件级矩阵。不再依据人工业务套件或白名单。测试文件变更仅在被修改根没有不确定依赖且不依赖 battle/stability 核心时收窄；所有已知受影响根和不确定根均必须执行。新增测试无须注册；删除、重命名、混合/生产/基础设施变更、核心或不确定测试、分析失败及手动全量均保守执行全量（独立 client/audit 源码采用旧粗粒度基线与图候选并集）。只有明确无静态受影响根的既有纯文档类别或空差异保留门禁。非规划器测试运行环境仍执行完整发现组；明确媒体依赖和不确定批次均安装/检查 FFmpeg。旧注册表与选测单测暂保留为历史对照，不参与正式选择或执行；真实 Canary 后另行删除。独立影子报告 schema 3 对全部发现测试进行假想选择对照，旧注册表不匹配时仅标记历史对照不可用，不阻止自动发现。动态运行证据尚未用于减少未知范围，不宣称无漏选。
