# GitHub Actions 自动化验证

`.github/workflows/ci.yml` 是统一的常驻 CI（Defense planner CI），覆盖正式阵容规划器和已整理游戏数据。项目测试及构建使用 Node.js 22，无需 npm install；仅数据完整性任务递归检出固定子模块。独立性能基准仍使用 `benchmark.yml`。

| 事件 | JS 语法 | 轻量回归 | Linux 完整回归 | Windows 完整回归 | 数据完整性 | 构建站点 | 上传正式产物 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 非 main 分支 push | 是 | 是 | 否 | 否 | 否 | 否 | 否 |
| 目标为 main 的 PR 创建或更新 | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |
| main push | 否 | 否 | 否 | 否 | 否 | 是 | 是 |
| 手动运行 CI | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |

## 回归与数据验证

- 快速检查在 Ubuntu 上检查已跟踪的规划器 JavaScript 语法，仅非 main 分支 push 单独运行轻量回归；完整 CI 的 Linux 全量测试已覆盖这些用例，不重复运行轻量回归。
- Linux 完整回归使用原有 `npm test`；Windows 完整回归使用 Node 原生测试发现和四个独立 shard，每个 shard 最多并发两个测试文件。两平台均完整覆盖现行测试，不减少样本数、不降低断言标准。新增符合 Node 测试发现规则的文件自动纳入全量测试。
- 数据完整性在 Ubuntu 上检出固定子模块，检查递归子模块状态和四份原始配置非空，运行 `node --test data/tests/*.test.cjs`，重新执行两个数据提取脚本并要求 `data/` 无已跟踪差异或未跟踪输出。子模块缺失时直接失败，不允许静默跳过原始数据等值检查。
- 每次完整 CI 只运行一次站点构建；正式产物仅在 main push 时上传。构建相关测试中的临时站点仍属于测试覆盖，不移除。
- 普通 push 与 PR 的快速语法检查可能分别执行；PR 检验与 main 的合并预览，而 push 检验开发分支本身。Linux、Windows 全量及数据验证集中在 PR 和手动 CI；main push 仅构建并上传正式产物，不再重复回归。该策略依赖下述严格分支保护；未配置前不得依赖 main push 保证测试覆盖。相同 ref 的旧 CI 自动取消，不引入依赖 PR 查询的跳过逻辑。

## 合并门禁

**采用仅在合并前执行完整回归的策略前，必须配置 main 分支保护。** 在 GitHub 仓库 Settings → Rules → Rulesets（或 Branches → Branch protection rules）针对 main 启用必须通过 PR 合并、要求通过 `PR quality gate` 状态检查、要求分支与最新 main 保持同步（strict），并限制绕过规则及直接推送（包括管理员）；仅在合并预览通过后合并。若无法设置或确认这些规则，应保留 main 上的完整验证或在实际合并前人工核对最新 main 与已验证合并预览，且禁止直接推送。聚合检查只有快速检查、数据完整性、Linux 完整回归、Windows 全部分片及站点构建均成功才通过。旧 Regression CI 已并入统一 CI；如仓库规则仍要求旧工作流的状态检查，请核对并迁移至聚合检查，避免等待已移除的工作流。仅提交 workflow 不会自动开启或修改分支保护。

## 站点产物

main 推送、目标为 main 的 PR 及手动 CI 均自动运行 `npm run build:site`；只有 main push 成功才上传 `defense-planner-site` 正式产物（保留 14 天），PR 与手动 CI 只验证构建。当前不自动部署 GitHub Pages 或发布 Release。

## 性能实验

合并 workflow 后，在 Actions → Defense planner benchmark → Run workflow 选择目标分支与参数。默认 core 套件、timed 模式、60 秒、3 次重复、种子 12345、并发 1。保留各用例原有普通波、随机 BOSS 和关底 BOSS 样本数。输出 JSONL 和可导入布局作为附件保留 30 天；失败时也尝试保留已产生的结果。

基准不自动定时启动，不作为 PR 必需检查，不以单次墙钟耗时决定通过/失败。GitHub 托管 runner 的硬件和负载可能变化，跨运行的吞吐量仅供参考；正式性能对照仍需控制硬件、Node 版本、种子、样本、预算和并发。超时或脚本错误应按失败处理，不能视为已验证达标。

## Actions 依赖维护

使用 checkout、setup-node、upload-artifact 的 v7 主版本（Action 自身运行时为 Node.js 24），项目测试与构建仍使用 Node.js 22。项目无需安装 npm 依赖，因此显式关闭 setup-node 的包管理器缓存。Dependabot 每周检查 GitHub Actions 依赖，将可更新项分组提交 PR，最多同时打开 3 个版本更新 PR。配置合并到默认分支后生效；不自动合并依赖更新，仍需通过 CI 和人工审查。

Frame Extractor 的专项回归加入轻量测试列表。Linux 快速/全量测试要求 Runner PATH 中的 FFmpeg 和 ffprobe 可用，并通过本地生成的 VFR 视频完成真实解码集成测试；若 Runner 缺失工具，从 Ubuntu 软件源安装 ffmpeg（含 ffprobe）；安装或集成测试失败即明确失败，不把跳过当作通过。Windows 全量测试也包含该文件，缺少 FFmpeg 时只跳过明确标记的原生解码集成测试。测试不联网、不下载玩家录像。
