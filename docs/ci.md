# GitHub Actions 自动化验证

## 验收策略

Windows 原生环境是主要开发及验收环境，性能对照优先保持硬件、Node 版本、种子、样本、预算和并发一致。主要开发与正式验收使用 Windows + Node.js 24.x；常规 CI 固定 Node.js 24.22.3（已通过 #73 本机验收），规划器无需 npm install；HTML5 客户端使用其锁定依赖。升级具体版本须记录 Node/V8 并重新验证，不自动追逐最新补丁。Node 20+ 仍为现有运行最低声明，不代表所有版本均已验收。不配置跨 Node 版本或 Linux 兼容性 CI。不减少测试用例、样本数或断言，不将 V8 模拟执行视为原生验收。

取消全仓库 LF 规范化专项，不批量转换历史文件、不批量修改现有 .gitattributes 规则。仅对 archive/flash-original/** 增加 -text，禁止 Windows checkout 将原始 XML 的 LF 转换为 CRLF，保持归档 Git blob 的原始字节与 manifest 哈希一致。已有生成数据（data 下的 JSON/JSONL 和规划器 data.js、terrain-data.js）继续执行 LF 与原始字节校验；原版 Flash 归档保留原始字节，禁止为统一换行符而重写原始资源。

| 事件 | 自动执行内容 |
| --- | --- |
| 非 main 分支 push | 不启动独立 Workflow；有 PR 时由 PR synchronize 触发 |
| 目标为 main 的 PR 创建或更新 | 始终执行范围判定与聚合门禁；按自动依赖图选择相关测试或保守回退 |
| main push | 构建站点并上传正式产物，不重复 PR 回归 |
| 手动运行 CI | 全部自动发现测试及聚合门禁 |

范围判定使用 PR 合并预览与确切 base SHA 的 Git diff，关闭重命名检测，考虑新增、删除和改名。判定失败阻断门禁，不默认跳过测试。

范围判定 Job 单独使用 `fetch-depth: 0`，确保即使 PR 分支落后 main 多个提交，事件中的确切 base SHA 仍存在于本地对象库。仅取最近两次提交会在旧 base SHA 不在浅克隆范围时触发 `bad object`，导致范围判定失败并跳过全部验证；其他 Job 仍保持浅克隆。

- `tools/flash-audit/` 和 `docs/validation/flash-client/`：Flash 归档完整性及现有审计测试。
- `game-client/`：锁定依赖安装、FFmpeg、Playwright Chromium、规则、合成资源、构建、浏览器测试。
- 测试入口由 Git 跟踪文件自动发现，不再人工登记测试文件、模块输入或精准执行白名单。CI 配置、核心业务源码、数据、归档、未知/删除/改名路径保持保守全量。

## 自动依赖影响分析

- Scope 使用独立锁定的 dependency-cruiser 18.9.1（标准模块图）、ts-morph 28.0.0（作用域/符号与有限常量分析）；仅 Scope 安装，不改变业务运行依赖，扫描规划器、data、Flash audit、HTML5 client 的跟踪 JS/TS 与 HTML。自动发现四个现有执行器目录内的 test/spec 文件；不支持的测试入口立即失败。新增测试不需要修改注册表。
- `.github/scripts/dependency-graph.cjs` 解析静态 require/import/re-export、importScripts、globalThis/window/self/global 的静态赋值与引用、可解析的文件/CLI 路径及 HTML 资源提示，计算递归依赖、循环及反向影响。不能证明的动态模块、文件 I/O、VM、子进程、Worker、外部包、HTML 运行时、计算属性及解析异常标为不确定；其传递消费者保守纳入候选，不把无法解析当成没有依赖。
- `impact.cjs` 自动生成 affected（已知依赖命中）、uncertain（无法证明独立）、candidate（并集）、shadowTests（保守参照）、selected（实际执行）；Scope 日志记录每个不确定根的原因、完整文件列表和回归数量。本阶段默认 shadow，仅对照新旧图与不确定原因，保持保守执行；auto 留待真实 Canary 验收后启用。
- 测试文件单独变更：执行实际受影响根（包含新增测试本身、引用该测试的其他测试）及不确定根；不再按人工套件名称扩大或缩小范围。核心 Battle/Stability 集成测试仍强制全量。数据、审计、客户端选中时执行各自完整自动发现的测试组及原有额外检查。
- 非核心、已知且有静态命中的生产输入（规划器 scripts/web/server 或独立组件）：执行依赖命中与不确定根并集；规划器非测试生产输入继续保留数据、审计、客户端、确定性及构建等非 Node 工作流检查。CSS 保留构建；普通文档无已知依赖时按既有纯文档规则跳过业务测试。
- CI、核心 src、布局、原始数据/归档、包配置、validation、子模块、删除/改名、未知或混合路径、无静态命中的生产输入均全量回退；手动运行强制全量。FFmpeg 从测试传递依赖自动识别；不确定的普通批次也检查 FFmpeg/ffprobe 可用性，避免潜在原生媒体测试被跳过。
- 自动发现取代 modules.json/test-suites.json；四种固定执行器及工作流门禁属于基础设施边界，不是人工维护测试依赖。全量仍覆盖原 71 个注册文件、63 个规划器回归文件（实际数量随新增测试自动更新）；静态/动态确定性各两次 640 样本，共 2560 场，原数据字节验证与质量门禁不变。
- 本阶段保留 AST 交叉检查和保守未知处理：标准模块边由 dependency-cruiser 提供，静态未命中仍由原解析器补充；ts-morph 识别局部变量绑定，确定性只读路径通过有限常量传播消除误报。动态文件路径、别名、写入、VM/子进程等仍标记不确定。Scope 输出同一源码的新旧分析对照，不用减少未知数量替代正确性验证。
- 历史精准执行证据：#91/#92/#95/#98/#101/#103/#105/#110/#112 已验证原 staged 规则，其中 #112 ALNS 11/11。#113 原注册表重构全量 CI 成功。本次自动分析改变选择语义，旧 Canary 不能替代新的真实 PR Canary；应分别验证纯静态依赖、动态/不确定回退、新增测试自动发现及生产路径变更。静态分析不是完整运行时依赖证明；当前保守纳入不确定根可能增加原手工白名单场景的运行量，不宣称实测提速，后续按日志减少不确定性。

## 回归与数据验证

- 快速检查使用 Windows 上的 Git Bash 检查已跟踪规划器 JavaScript 语法；规划器相关 PR 与手动运行覆盖 Windows 全部测试文件，最多四个动态 Node 原生批次，每个批次最多并发两个测试文件。
- 原生媒体回归批次要求 FFmpeg/ffprobe 可用，缺失时尝试 Chocolatey 安装；安装或原生解码测试失败即失败，不将跳过视为通过。测试使用本地合成视频，不联网下载玩家录像。
- 数据完整性递归检出固定子模块，检查状态和四份原始配置非空；运行现有 data/tests 全部测试（包括原始 SWF 完整性）。重新执行两个数据提取脚本和规划器数据生成脚本，生成前后要求受约束文件无 CR 且未经过 Git 过滤的 blob 哈希与 HEAD 一致，并确认 data/ 与 defense-planner/src/data/ 无修改或未跟踪输出。
- 同版本确定性针对当前检出提交（不是历史固定引擎），静态、动态模式各由独立 Node 进程重复 640 个固定样本（随机 BOSS 128、普通 512），共 2560 场；逐波核对输入、完整结果哈希、结算及环境身份。`--require-identical` 出现差异、覆盖缺失或证据错误时失败，保留扫描及差异报告 14 天。报告中的非有限数保留为规范化 `{nonfinite: ...}` 标记，避免 JSON 把 Infinity 静默写成 null 而无法复核结果哈希；旧报告仍可使用非门禁的普通比较。确定性不等于原版准确性或零漏达标。
- 每次规划器相关完整 CI 运行一次正式站点构建（独立构建测试仍保留）；main push 上传正式产物，不重复全量回归。相同 ref 的旧 CI 自动取消。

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
node defense-planner/scripts/build-data.cjs
git diff --exit-code -- data/ defense-planner/src/data/
git status --short
npm --prefix defense-planner test
npm --prefix defense-planner run build:site
```

在同一干净工作树中进行同版本确定性验证，报告写至仓库之外。以下从仓库根目录执行（每一步失败立即停止）：

```powershell
$out = Join-Path ([IO.Path]::GetTempPath()) ("sheep-determinism-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $out | Out-Null
$script = 'defense-planner/scripts/battle-determinism.cjs'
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
