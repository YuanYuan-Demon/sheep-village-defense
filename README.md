# 保卫羊村工作区

## 攻略与资料

- [攻略整合 1.1](docs/guides/保卫羊村攻略整合1.1.md) · [原始 Word](docs/guides/originals/保卫羊村攻略整合1.1.docx)
- [全地图阵型推荐 2026.12](<docs/guides/保卫羊村全地图阵型推荐 2026.12.md>) · [原始 PDF](<docs/guides/originals/保卫羊村全地图阵型推荐 2026.12.pdf>)
- [寻路规则](docs/寻路规则_完整版.md)
- [前线战斗模拟设计](docs/战斗模拟设计.md)
- [当前算法架构](docs/当前算法架构.md)
- [游戏数据与字段说明](data/README.md)
- [原始 Flash 文件归档](archive/flash-original/说明.txt)
- [离线客户端研究与验证](docs/validation/flash-client/README.md) · [复现工具](tools/flash-audit/README.md)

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

新克隆也可使用 `git clone --recurse-submodules https://github.com/YuanYuan-Demon/sheep-village-defense.git`。运行 `build-data.ts` 或开发 Vue 工具前需要初始化子模块。

## 持续集成（GitHub Actions）

统一的 [Defense planner CI](https://github.com/YuanYuan-Demon/sheep-village-defense/actions) 仅在目标为 main 的 PR、main push 或手动触发时运行；非 main push 不重复启动检查。PR 自动发现测试入口，结合合并预览差异、静态依赖和精确基线的运行时证据选测，由 `PR quality gate` 汇总。独立测试变更保留所有依赖不明确的入口；规划器生产源码、混合变更和分析异常仍执行全量检查。main push 构建并归档正式规划器站点，独立的运行时审计更新基线；手动 CI 执行全部现有套件。所有自动及手动 Workflow 使用 Windows + Node.js 24.22.3，取消跨平台和跨 Node 版本矩阵；固定子模块、FFmpeg 原生测试及原样本数均保留。规划器运行无需安装 npm 依赖，严格类型检查安装自身锁定依赖；HTML5 客户端使用自身锁定依赖。性能基准及玩家布局校准独立手动运行。新增测试无需手工注册。生产源码的候选范围仅用于[影子验证](docs/ci-runtime-dependencies.md)，不减少正式检查。静态和动态确定性检查并行执行。

完整触发矩阵、PR 聚合门禁及产物说明见[自动化验证说明](docs/ci.md)。默认不自动合并 PR，共享 Runner 耗时不作为正式性能基准。

## 运行阵容规划器

阵容规划器声明最低运行版本 Node.js 24+；主要开发和验收请使用 Windows + Node.js 24.x（CI 固定 24.22.3），其他版本不属于常规验收范围。运行无需安装 npm 依赖或 Python；开发类型检查运行 `npm --prefix defense-planner ci` 后执行 `npm --prefix defense-planner run typecheck`。在项目根目录执行：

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

