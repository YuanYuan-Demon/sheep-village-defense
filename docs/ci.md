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
- 普通 Markdown 文档或空差异在没有已知静态影响时只执行门禁。独立测试文件由自动依赖图判断，不维护业务白名单。
- 其他路径（业务源码、核心战斗测试、原始归档、数据、子模块、CI、混合及未知文件）保守全量。独立 audit/client 源码保留粗粒度组件检查与图候选并集。

## 自动依赖分析与文件级选测

- `test-discovery.cjs` 从 Git 跟踪文件自动发现 regression、data、audit、client 四类实际执行环境；未知目录或不支持的测试扩展名阻断门禁。没有人工业务套件注册表、模块路径映射表或 test-only 白名单。新增测试只需提交测试文件。
- `automatic-impact.cjs` 使用锁定的 dependency-cruiser、ts-morph 和补充 AST 构建传递依赖，合并已知反向影响根和所有不确定根。测试-only 变更仅在修改根本身没有不确定性、且不依赖 battle/stability 核心时使用 graph-test；核心/不确定测试、生产或混合变更、删除/重命名、分析失败、CI 及手动全量执行 full-fallback。独立 audit/client 源码采用粗粒度安全基线与图候选并集。普通 Markdown 文档只在没有已知影响时保留 gate-only；docs/validation 不作为普通文档豁免。
- 正式 CI 默认 auto，支持 shadow 模式作为更宽的文件级对照。Scope 记录 affected、uncertain、candidate、shadowTests、selected、fallback、矩阵及数量。分析异常保守全量；发现未知测试类型则阻断。所有被选非规划器运行环境执行完整发现组。
- `run-suite.cjs` 执行 Scope 提供的精确 regression 文件列表，拒绝空、重复、未跟踪、跨环境或未知入口；独立 Node 进程、并发 2、原工作目录不变。明确媒体依赖进入 native-media；其他存在未知依赖的批次也检查 FFmpeg。最多四个批次，每个回归文件恰好一次。
- 独立 Dependency shadow audit 保存 schema 4 文件级证据、原始未知来源、四种执行环境及全体自动发现测试的逐文件假想选择。旧 AST 与库增强分析在同一工作树对照；类型引用、静态路径提示不等于实际运行时加载，假想场景不能代替真实 Canary。未知依赖不得视作无依赖。
- #133 自动执行器 CI：34/34 基础设施单测、549/549 规划器回归；#134 自动 Scope CI：42/42、549/549，94 个发现根、85 个规划器文件；影子审计 #49710145207 94 个假想场景未发现已知静态影响越界，50 个根仍不确定。正式 auto 已于 #134 合并至 main。临时 #136 新文件免注册 Canary 独立验收，不合并临时断言。历史人工 staged Canary 的结果保留在相应 PR（#91/#92/#95/#98/#101/#103/#105/#110/#112/#120/#128/#130/#132），不再作为现行策略。旧注册表已在 #136 真实 Canary 验收及 #137 完整验证后删除。
- #138 已合并运行时正向证据融合，#139 真实 Canary 验证 affected 3→4 且未减少候选与选测集合。固定文件读取可在路径和调用均可证明时加入静态依赖；动态读取、目录遍历、glob 和命令行输入仍保留不确定性。生产源码的[单文件影子报告](ci-runtime-dependencies.md#生产源码单文件影子验证)独立对照实际观察；未观察到不代表无依赖。生产源码继续全量回退，保留确定性、构建、数据字节、客户端、审计及质量门禁。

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
- [Player layout calibration](../.github/workflows/player-calibration.yml) 由手动触发。Windows 上九个分片保留三类全自动复测，手操模拟默认关闭。勾选 `manual_boss` 后，九个分片统一加上 `--manual-boss`，对攻略挂机阵的随机与关底 BOSS 另用同一批样本执行手操模拟。汇总时拒绝开关设置不一致的分片。普通波挂机判定独立统计。代表性基准套件单独执行。每片保留原始 JSONL 供排错，缺失归档时该分片失败。
- 九片全部成功后，汇总任务仅下载本次运行的 `player-calibration-1` 至 `player-calibration-9`，按当前检出提交和布局索引校验环境、分片与记录顺序、三类种子和样本、缺项、造价及统计。失败时不发布汇总。代表性套件不参与合计，其失败仍会使工作流失败。成功时将 Markdown 写入运行摘要，并将 `report.json`、`report.md` 作为 `player-calibration-report` 保存 30 天。参见[报告口径和本地复核](../defense-planner/README.md#玩家阵容复测报告)。
- Defense planner benchmark 仍为手动 Windows 工作流；默认 core、timed、60 秒、3 次重复、种子 12345、并发 1。样本数不变，JSONL 与可导入布局保留 30 天。共享 runner 性能仅供参考，正式对照以受控 Windows 本机为主。超时或脚本错误不得视为已验证达标。

## Actions 依赖维护

下载归档使用 `actions/download-artifact@v8`，保留默认摘要不匹配即失败的行为。保留 checkout、setup-node、upload-artifact v7（Action 自身 Node.js 24），常规项目 CI 的精确 Node.js 版本统一由 `.github/node-version` 固定（当前 24.22.3），各工作流仍直接使用 `actions/setup-node` 以保留依赖更新可见性，禁用无需使用的包管理器缓存。FFmpeg/FFprobe 的 Windows 安装与可用性检查统一由 `.github/actions/setup-ffmpeg/action.yml` 提供；正式回归仍仅在 `matrix.ffmpeg` 为真时执行，客户端与运行时审计仍无条件执行。共同版本文件及相关 action 的修改继续触发对应审计，生产全量回退不变。Dependabot 每周分组检查 Actions 依赖，最多同时打开 3 个更新 PR，不自动合并。

## 运行时正向证据接入

Scope 可从同仓库 `Runtime dependency evidence` 的 main push 自动审计或手动审计取得恰好对应 PR base SHA 的成功报告。必须完整验证四个分片、同 Node 版本、精确基线测试入口、逐根成功/观察状态及仓库相对路径。报告缺失、过期、损坏或不完整时只使用静态图与原未知保护，不从缺失记录推断无依赖。观察到的路径、目录内当前文件、当前传递闭包和观察到的不确定信号只做并集，绝不删除静态依赖/未知原因；新测试无需基线观察即可被自动发现。该步骤只读取同仓库 Actions 归档；main 每次 push 后独立触发四分片基线审计，连续 main push 取消已被取代的审计。手动触发仍可用于过期报告补采，PR 审计永不作为正式基线证据。检索验证运行来源、精确 SHA、成功状态及四份未过期非空归档；最多尝试三个最近的同基线有效运行，下载至临时目录，通过现有完整报告校验器验证实际 JSON 内容、Node 版本及精确基线测试根后才发布给 Scope；损坏报告不发布并继续尝试其他合格运行。Scope 仍再次校验已发布报告。归档尚未生成、过期、下载失败或不完整时不阻塞 PR，仍安全回退。自动维护会增加 main push 的审计资源开销，不声称减少全量测试或计算时间。正式 Scope 在日志中记录 applied/unavailable/rejected。原生产回退和质量门禁不改变。

有有效报告时 Scope 对同一真实 PR 变更同时计算纯静态与融合方案，记录 affected/uncertain/candidate/selected 的数量及新增测试根；若任一原有根或已启用检查被移除，Scope 失败并阻断质量门禁。该对照不改变原有选测或生产全量回退策略。
