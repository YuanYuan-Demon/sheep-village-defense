# GitHub Actions 自动化验证

## 验收策略

Windows 原生环境是主要开发及验收环境，性能对照优先保持硬件、Node 版本、种子、样本、预算和并发一致。主要开发与正式验收使用 Windows + Node.js 24.x；常规 CI 固定 Node.js 24.22.3（已通过 #73 本机验收），规划器无需 npm install；HTML5 客户端使用其锁定依赖。升级具体版本须记录 Node/V8 并重新验证，不自动追逐最新补丁。Node 20+ 仍为现有运行最低声明，不代表所有版本均已验收。不配置跨 Node 版本或 Linux 兼容性 CI。不减少测试用例、样本数或断言，不将 V8 模拟执行视为原生验收。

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
- `game-client/`：锁定依赖安装、FFmpeg、Playwright Chromium、规则、合成资源、构建、浏览器测试。
- 根 README 单独变更：范围判定与门禁。
- 其他路径（含规划器、原始归档、数据、子模块、CI、自身测试及未知文件）：规划器全量以及所有存在的相关组件套件。混合变更按并集执行，删除整个组件后不调用已不存在的套件。独立组件自动测试统一纳入同一 workflow，不再各自配置 push/PR 工作流。

## 精细影响分析（第一阶段：影子验证）

- `.github/config/modules.json` 列出已知输入路径；`test-suites.json` 注册每个现有测试文件及套件输入，允许多重依赖。当前按测试文件分组，不改变原断言或样本。未知路径与 CI 基础设施仍触发全量。新增或删除测试必须更新注册表；缺失、重复或未知测试阻断门禁。
- `impact.cjs` 使用实际合并预览生成 candidate（精细选择）和 selected（实际执行）两份计划；在 scope 日志及 Job Summary 中展示两者。当前工作流固定 `CI_IMPACT_MODE: shadow`，实际执行为旧策略与 candidate 的并集，尚未启用跳过旧策略所需的检查。后续以不同类型 PR 的真实日志验证候选范围，再以独立 PR 切换 enforce。手动全量不受模式影响。
- 现有回归文件根据选中套件生成最多四个矩阵任务，其中仅 native-media 批次安装并强制使用 FFmpeg。每个文件在同一次计划中恰好执行一次。数据、审计、客户端、确定性、构建拥有独立门禁标志。
- 确定性按 static/dynamic 两个矩阵任务并行；每种模式仍在同一 Windows runner 的两个独立 Node 进程重复全部 640 样本，并保存该模式的扫描及比较附件。
- 当前依赖声明是保守的文件级初始基线，特别保留 stability 与 optimizer 对确定性输入的影响，布局暂按整体目录选择；视频采集回执是媒体处理链的输入，采集变更保守执行下游媒体测试；普通文档不新增链接检查，独立布阵工具等未识别路径继续全量，不声明已有专项覆盖。严禁在实际验证前把 candidate 当作通过结果。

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
