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
| 阵容规划器 | [本地启动与自动布阵](#运行阵容规划器) |
| 保卫羊村数据小工具 | [Vue 项目说明](https://github.com/YuanYuan-Demon/tdsheepvillage-view/blob/180693b883083c5b21c3b221a36d653ae28e65f0/README.md)，在该项目目录运行 `npm run dev` 启动 |

## 初始化数据工具子模块

数据工具由 [自己的 Fork](https://github.com/YuanYuan-Demon/tdsheepvillage-view) 的 `sheep-village-defense` 分支维护，主仓库固定引用其提交。首次克隆或迁移后执行：

```bash
git submodule sync --recursive
git submodule update --init --recursive
```

新克隆也可使用 `git clone --recurse-submodules https://github.com/YuanYuan-Demon/sheep-village-defense.git`。运行 `build-data.cjs` 或开发 Vue 工具前需要初始化子模块。

## 运行阵容规划器

正式求解器仅需要 Node.js 20+，无需安装 Python。在项目根目录执行：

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

### 可选 Python 算法对照

原 Python ALNS 仅供算法对照，不是运行依赖。启用等迭代调度轨迹对照测试：

```powershell
python -m venv defense-planner/experiments/python-alns/.venv
& defense-planner/experiments/python-alns/.venv/Scripts/python.exe -m pip install -r defense-planner/experiments/python-alns/requirements.txt
$env:SHEEP_COMPARE_PYTHON = '1'
node --test defense-planner/tests/solver-alns.test.cjs
Remove-Item Env:SHEEP_COMPARE_PYTHON
```

当前版本已验证旧浏览器默认种子的轨迹一致性、新引擎多种子的跨环境复现性、取消与输入校验。Python 对照尚未在迁移环境运行，不能据此断言新旧引擎的实际地图求解性能一致。
