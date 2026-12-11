# 保卫羊村工作区

## 攻略与资料

- [攻略整合 1.1](docs/guides/保卫羊村攻略整合1.1.md) · [原始 Word](docs/guides/originals/保卫羊村攻略整合1.1.docx)
- [全地图阵型推荐 2026.12](<docs/guides/保卫羊村全地图阵型推荐 2026.12.md>) · [原始 PDF](<docs/guides/originals/保卫羊村全地图阵型推荐 2026.12.pdf>)
- [寻路规则](docs/寻路规则_完整版.md)
- [前线战斗模拟设计](docs/战斗模拟设计.md)
- [当前算法架构](docs/当前算法架构.md)
- [游戏数据与字段说明](data/README.md)
- [原始 Flash 文件归档](archive/flash-original/说明.txt)

攻略配图保存在各自 Markdown 旁边的 `.assets` 目录中。

## 工具与项目

| 项目 | 本地入口 |
| --- | --- |
| 羊村布阵工具 | [打开页面](羊村布阵工具/index.html) · [使用说明](羊村布阵工具/README.md) |
| 阵容规划器（正式求解器） | [本地启动与自动布阵](#运行阵容规划器) · [目录说明](defense-planner/README.md) · [玩家布局索引](defense-planner/layouts/玩家布局总索引.md) |
| 保卫羊村数据小工具 | [Vue 项目说明](https://github.com/YuanYuan-Demon/tdsheepvillage-view/blob/180693b883083c5b21c3b221a36d653ae28e65f0/README.md)，在该项目目录运行 `npm run dev` 启动 |

## 初始化数据工具子模块

数据工具由 [自己的 Fork](https://github.com/YuanYuan-Demon/tdsheepvillage-view) 的 `sheep-village-defense` 分支维护，主仓库固定引用其提交。首次克隆或迁移后执行：

```bash
git submodule sync --recursive
git submodule update --init --recursive
```

新克隆也可使用 `git clone --recurse-submodules https://github.com/YuanYuan-Demon/sheep-village-defense.git`。运行 `build-data.cjs` 或开发 Vue 工具前需要初始化子模块。

## 持续集成（GitHub Actions）

[Regression CI](https://github.com/YuanYuan-Demon/sheep-village-defense/actions) 在目标为 main 的 PR、新提交到 main 时运行，合并工作流后也可从 Actions 手动触发。使用 Node.js 22，两个独立任务并行执行：

- **Data integrity**：检出固定子模块，缺少原始配置直接失败；运行 `node --test data/tests/*.test.cjs`，重新执行提取脚本并检查已提交数据是否存在差异。
- **Defense planner regression**：运行完整 `npm --prefix defense-planner test` 和站点构建，不减少样本或关闭现有测试。

当前子模块为公开仓库，不需要额外 PAT；工作流仅授予读取仓库内容权限。默认不自动合并 PR。若要强制测试通过才允许合并，可在仓库规则集中设置上述两个必需状态检查。共享 CI runner 的耗时不作为性能基准对比。

## 运行阵容规划器

阵容规划器运行、回归测试和站点构建只需要 Node.js 20+，无需安装 npm 依赖或 Python。在项目根目录执行：

```powershell
npm --prefix defense-planner start
```

打开终端显示的本地地址，选择地图、预算和普通波目标稳定率，选择预算内最强防御或达标最低成本，并点击**自动优化阵容**。搜索和复测采用统一的三类波次目标与预算约束。本地服务使用 JavaScript ALNS 引擎；请通过本地服务地址进入页面，而不是直接打开 HTML 文件执行自动布阵。

回归测试：

```powershell
npm --prefix defense-planner test
```

从源码构建站点（输出到 `defense-planner/dist/`）：

```powershell
npm --prefix defense-planner run build:site
```

详见 [阵容规划器目录说明](defense-planner/README.md)。

首次使用默认巴罗村原版空地图；切换关卡保留预算并清空阵容和底阵。可导入玩家布局或自行布阵。预算按实际总造价校验，通关造价（仅塔）独立展示。

性能测试使用 `npm --prefix defense-planner run benchmark`，参数见[目录说明](defense-planner/README.md#性能基准nodejs无额外依赖)。旧实现和修复记录仅作[历史归档](archive/algorithm-history/README.md)，不属于现行运行或测试入口。

## 自动化验证

GitHub Actions 的快速检查、PR 完整回归、站点构建与手动性能基准见[自动化验证说明](docs/ci.md)。
