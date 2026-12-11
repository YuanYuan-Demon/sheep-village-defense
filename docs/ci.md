# GitHub Actions 自动化验证

当前 CI 面向正式阵容规划器 `defense-planner/`，直接使用已提交的游戏运行时数据。无需 npm install，也不要求初始化数据工具子模块；原始数据重新生成和 Vue 子模块不在本次 CI 范围内。

| 事件 | 快速检查 | 完整回归 | 构建站点 | 性能基准 |
| --- | --- | --- | --- | --- |
| 任意分支 push | 是 | 否 | 仅 main | 否 |
| 目标为 main 的 PR 创建或更新 | 是 | 是 | 是 | 否 |
| 手动运行 CI | 是 | 是 | 是 | 否 |
| 手动运行 Benchmark | 否 | 否 | 否 | 是 |

快速检查在 Ubuntu / Node.js 22 上检查已跟踪的规划器 JavaScript 语法，并运行明确列出的轻量回归用例。它不是完整测试替代品。完整回归在 Windows / Node.js 22 上使用 Node 原生测试发现和四个独立 shard，每个 shard 最多并发两个测试文件，不减少样本数或降低断言标准；新增符合 Node 测试发现规则的文件自动进入完整回归。各 shard 均需成功。PR 的 push 与 pull_request 事件可能各产生一次快速检查；不同事件的并发组分开，同一 ref 上较旧的 CI 会自动取消。

## 合并门禁

首次验证 CI 成功后，在 GitHub 仓库 Settings → Rules → Rulesets（或 Branches → Branch protection rules）针对 main 启用要求通过状态检查，选择实际显示的 `PR quality gate`，并启用必须通过 PR 合并的规则。该聚合检查只有快速检查、全部回归和站点构建均成功才通过；只需将聚合检查设为 PR 必需检查。仅提交 workflow 不会自动开启分支保护。

## 站点产物

main 推送、目标为 main 的 PR 及手动 CI 均自动运行 `npm run build:site`，成功产物以 `defense-planner-site` 附件提供，保留 14 天。当前不自动部署 GitHub Pages 或发布 Release。

## 性能实验

合并 workflow 后，在 Actions → Defense planner benchmark → Run workflow 选择目标分支与参数。默认 core 套件、timed 模式、60 秒、3 次重复、种子 12345、并发 1。保留各用例原有普通波、随机 BOSS 和关底 BOSS 样本数。输出 JSONL 和可导入布局作为附件保留 30 天；失败时也尝试保留已产生的结果。

基准不自动定时启动，不作为 PR 必需检查，不以单次墙钟耗时决定通过/失败。GitHub 托管 runner 的硬件和负载可能变化，跨运行的吞吐量仅供参考；正式性能对照仍需控制硬件、Node 版本、种子、样本、预算和并发。超时或脚本错误应按失败处理，不能视为已验证达标。

## Actions 依赖维护

使用 checkout、setup-node、upload-artifact 的 v7 主版本（Action 自身运行时为 Node.js 24），项目测试与构建仍使用 Node.js 22。项目无需安装 npm 依赖，因此显式关闭 setup-node 的包管理器缓存。Dependabot 每周检查 GitHub Actions 依赖，将可更新项分组提交 PR，最多同时打开 3 个版本更新 PR。配置合并到默认分支后生效；不自动合并依赖更新，仍需通过 CI 和人工审查。
