# GitHub Actions 自动化验证

## 验收策略

Windows 原生环境是主要开发及验收环境，性能对照优先保持硬件、Node 版本、种子、样本、预算和并发一致。主要开发与正式验收使用 Windows + Node.js 24.x；常规 CI 固定 Node.js 24.22.3（已通过 #73 本机验收），无需 npm install。升级具体版本须记录 Node/V8 并重新验证，不自动追逐最新补丁。Node 20+ 仍为现有运行最低声明，不代表所有版本均已验收。跨 Node 版本、Linux 等平台兼容性只在相关缺陷或明确需求出现时专项验证，不作为常规合并门禁。不减少测试用例、样本数或断言，不将 V8 模拟执行视为原生验收。

取消全仓库 LF 规范化专项，不批量转换历史文件、不修改现有 .gitattributes。已有生成数据（data 下的 JSON/JSONL 和规划器 data.js、terrain-data.js）继续执行 LF 与原始字节校验；原版 Flash 归档保留原始字节，禁止为统一换行符而重写原始资源。

| 事件 | JS 语法 | 轻量回归 | Windows 完整回归 | 数据完整性 | 同版本确定性 | 构建站点 | 上传正式产物 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 非 main 分支 push | 是 | 是 | 否 | 否 | 否 | 否 | 否 |
| 目标为 main 的 PR 创建或更新 | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |
| main push | 否 | 否 | 否 | 否 | 否 | 是 | 是 |
| 手动运行 CI | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |

## 回归与数据验证

- 快速检查使用 Windows 上的 Git Bash 检查已跟踪规划器 JavaScript 语法，非 main 分支 push 运行既有轻量回归；PR 和手动运行覆盖 Windows 全部测试文件，四个独立 Node 原生 shard，每个 shard 最多并发两个测试文件。
- 快速回归及完整回归要求 FFmpeg/ffprobe 可用，缺失时尝试 Chocolatey 安装；安装或原生解码测试失败即失败，不将跳过视为通过。测试使用本地合成视频，不联网下载玩家录像。
- 数据完整性递归检出固定子模块，检查状态和四份原始配置非空；运行现有 data/tests 全部测试（包括原始 SWF 完整性）。重新执行两个数据提取脚本和规划器数据生成脚本，生成前后要求受约束文件无 CR 且未经过 Git 过滤的 blob 哈希与 HEAD 一致，并确认 data/ 与 defense-planner/src/data/ 无修改或未跟踪输出。
- 同版本确定性针对当前检出提交（不是历史固定引擎），静态、动态模式各由独立 Node 进程重复 640 个固定样本（随机 BOSS 128、普通 512），共 2560 场；逐波核对输入、完整结果哈希、结算及环境身份。`--require-identical` 出现差异、覆盖缺失或证据错误时失败，保留扫描及差异报告 14 天。报告中的非有限数保留为规范化 `{nonfinite: ...}` 标记，避免 JSON 把 Infinity 静默写成 null 而无法复核结果哈希；旧报告仍可使用非门禁的普通比较。确定性不等于原版准确性或零漏达标。
- 每次完整 CI 仅运行一次正式站点构建；main push 上传正式产物，不重复全量回归。相同 ref 的旧 CI 自动取消。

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

聚合检查 `PR quality gate` 仅在快速检查、数据完整性、Windows 全部四个分片、同版本确定性及站点构建成功时通过。建议配置 main 分支保护：必须通过 PR、要求该聚合状态、严格同步最新 main、限制绕过和直接推送。未配置或不能确认规则时，必须人工核对已验证合并预览与最新 main，不直接推送。提交 workflow 不自动修改分支保护。

若 Actions 额度或服务不可用，不得宣称远端 CI 已通过。只有维护者明确接受本机替代证据、确认风险并授权后，才可按既定流程 Squash Merge。保留完整测试覆盖率，不以替代环境为由省略相关测试或减少样本。

## 站点产物

main 推送、目标为 main 的 PR 及手动 CI 运行 `npm run build:site`；仅 main push 成功上传 `defense-planner-site`（保留 14 天）。不自动部署 GitHub Pages 或发布 Release。带 [skip ci] 的提交不会自动触发相应 push/PR CI；如需要正式产物，须另行安排构建。

## 专项实验

- Battle determinism diagnostic 仅 `workflow_dispatch` 手动触发，用于明确需要跨版本诊断时在 Windows 上对比 Node 22.23.5 / 24.22.3，保留历史固定引擎、640 波输入与逐帧差异诊断。勾选 `include_linux` 才加入 Linux，复现原四组跨环境对照。此诊断不再随 PR 自动运行，也不是常规合并门禁。
- Player layout calibration 仍为手动工作流，Windows 上保留九个分片及代表性校准套件，原采样数量和报告附件不变。
- Defense planner benchmark 仍为手动 Windows 工作流；默认 core、timed、60 秒、3 次重复、种子 12345、并发 1。样本数不变，JSONL 与可导入布局保留 30 天。共享 runner 性能仅供参考，正式对照以受控 Windows 本机为主。超时或脚本错误不得视为已验证达标。

## Actions 依赖维护

保留 checkout、setup-node、upload-artifact v7（Action 自身 Node.js 24），常规项目 CI Node.js 24.22.3，禁用无需使用的包管理器缓存。Dependabot 每周分组检查 Actions 依赖，最多同时打开 3 个更新 PR，不自动合并。
