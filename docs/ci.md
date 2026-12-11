# GitHub Actions 自动化验证

`.github/workflows/ci.yml` 是统一的常驻 CI（Defense planner CI），覆盖正式阵容规划器和已整理游戏数据。项目测试及构建使用 Node.js 22，无需 npm install；仅数据完整性任务递归检出固定子模块。独立性能基准仍使用 `benchmark.yml`。

| 事件 | JS 语法 | 轻量回归 | Linux 完整回归 | Windows 完整回归 | 数据完整性 | 构建站点 | 上传正式产物 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 非 main 分支 push | 是 | 是 | 否 | 否 | 否 | 否 | 否 |
| 目标为 main 的 PR 创建或更新 | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |
| main push | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 是 |
| 手动运行 CI | 是 | 否（包含于完整回归） | 是 | 是 | 是 | 是 | 否 |

## 回归与数据验证

- 快速检查在 Ubuntu 上检查已跟踪的规划器 JavaScript 语法，仅非 main 分支 push 单独运行轻量回归；完整 CI 的 Linux 全量测试已覆盖这些用例，不重复运行轻量回归。
- Linux 完整回归使用原有 `npm test`；Windows 完整回归使用 Node 原生测试发现和四个独立 shard，每个 shard 最多并发两个测试文件。两平台均完整覆盖现行测试，不减少样本数、不降低断言标准。新增符合 Node 测试发现规则的文件自动纳入全量测试。
- 数据完整性在 Ubuntu 上检出固定子模块，检查递归子模块状态和四份原始配置非空，运行 `node --test data/tests/*.test.cjs`，重新执行两个数据提取脚本并要求 `data/` 无已跟踪差异或未跟踪输出。子模块缺失时直接失败，不允许静默跳过原始数据等值检查。
- 每次完整 CI 只运行一次站点构建；正式产物仅在 main push 时上传。构建相关测试中的临时站点仍属于测试覆盖，不移除。
- 普通开发分支 push 与 PR 的快速语法检查可能分别执行；PR 检验与 main 的合并预览，而 push 检验开发分支本身。由于当前私有仓库套餐无法强制执行 Rulesets，Linux、Windows 全量回归和数据完整性检查既在 PR 合并前执行，也在 main push 后再次执行，确保正式分支上的提交也经过验证。合并后重复测试是有意的安全兜底，会增加 Actions 用量；站点构建同样在 PR 和 main push 各执行一次，正式产物仅在 main push 上传。相同 ref 的旧 CI 自动取消。

## 合并门禁

当前 GitHub 已提示该私有仓库套餐无法强制执行 Rulesets，因此 CI 不依赖分支保护来兜底：main push 会重新执行 Linux、Windows 完整回归、数据完整性及站点构建。PR 的 `PR quality gate` 仍负责合并前汇总快速检查、数据完整性、Linux 完整回归、Windows 全部分片和站点构建。若以后升级支持私有仓库强制规则的套餐，且已确认 main 禁止直接推送、必须通过 PR、要求 `PR quality gate` 并严格同步最新 main，才可考虑取消 main push 的重复完整回归。旧 Regression CI 已并入统一 CI。

## 站点产物

main 推送、目标为 main 的 PR 及手动 CI 均自动运行 `npm run build:site`；只有 main push 成功才上传 `defense-planner-site` 正式产物（保留 14 天），PR 与手动 CI 只验证构建。当前不自动部署 GitHub Pages 或发布 Release。

## 性能实验

合并 workflow 后，在 Actions → Defense planner benchmark → Run workflow 选择目标分支与参数。默认 core 套件、timed 模式、60 秒、3 次重复、种子 12345、并发 1。保留各用例原有普通波、随机 BOSS 和关底 BOSS 样本数。输出 JSONL 和可导入布局作为附件保留 30 天；失败时也尝试保留已产生的结果。

基准不自动定时启动，不作为 PR 必需检查，不以单次墙钟耗时决定通过/失败。GitHub 托管 runner 的硬件和负载可能变化，跨运行的吞吐量仅供参考；正式性能对照仍需控制硬件、Node 版本、种子、样本、预算和并发。超时或脚本错误应按失败处理，不能视为已验证达标。

## Actions 依赖维护

使用 checkout、setup-node、upload-artifact 的 v7 主版本（Action 自身运行时为 Node.js 24），项目测试与构建仍使用 Node.js 22。项目无需安装 npm 依赖，因此显式关闭 setup-node 的包管理器缓存。Dependabot 每周检查 GitHub Actions 依赖，将可更新项分组提交 PR，最多同时打开 3 个版本更新 PR。配置合并到默认分支后生效；不自动合并依赖更新，仍需通过 CI 和人工审查。
