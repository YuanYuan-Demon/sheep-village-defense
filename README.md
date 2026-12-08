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
| 对战计算器 | [本地启动与自动布阵](#运行对战计算器) · [离线编辑和评估](battle-calculator/index.html) |
| 保卫羊村数据小工具 | [Vue 项目说明](tdsheepvillage-view/README.md)，在该项目目录运行 `npm run dev` 启动 |
| 雾灯哨站 | [Godot 项目说明](mistwatch-godot/README.md) · [Windows 离线版](mistwatch-godot/build/windows/Mistwatch.exe) |

## 运行对战计算器

需要 Node.js 20+ 和 Python 3.9+。在项目根目录用 PowerShell 安装 Python `alns` 依赖，然后启动本地服务。

```powershell
python -m venv battle-calculator/.venv
& battle-calculator/.venv/Scripts/python.exe -m pip install -r battle-calculator/requirements.txt
node battle-calculator/serve.cjs
```

首次安装依赖后，日常只需执行最后一条。打开终端显示的本地地址，选择地图、预算和普通波目标稳定率，点击**按预算计算阵容**。普通波达标的候选优先比较关底通关次数，次数相同时优先选择较省银的阵型。**按预算计算阵容**和**评估当前阵容**都会分别显示普通波稳定率和满进度关底 BOSS 波的零漏通关次数。

本地服务运行在当前电脑。直接从文件打开 `battle-calculator/index.html` 时可以编辑和评估阵容，自动搜索从本地服务页面启动。原先保存在文件版中的阵容可用「导出阵容」和「导入并评估」带到本地服务页面。

```powershell
node --test battle-calculator/search.test.cjs battle-calculator/solver-topology.test.cjs
```
