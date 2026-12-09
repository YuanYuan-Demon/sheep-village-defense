# 保卫羊村阵容规划器

使用原版游戏配置进行前线阵容编辑、战斗仿真、稳定率评估和自动优化。

## 使用

需要 Node.js 20+，不需要安装 npm 依赖。在本目录运行：

```sh
npm start
npm test
npm run build:site
```

- 本地服务：打开终端显示的地址。
- 本地页面：通过本地服务地址访问，不直接打开 HTML 执行自动布阵。
- 从当前源码构建的站点位于 `dist/`，不提交生成目录。
- 数据生成：初始化仓库子模块后运行 `npm run build:data`。
- Python ALNS 仅用于可选对照实验：在 `experiments/python-alns/` 建立 .venv 并安装 requirements.txt，然后运行 `npm run test:python`。

## 目录

| 目录 | 职责 |
| --- | --- |
| src/simulation | 寻路与战斗仿真 |
| src/evaluation | 稳定率评估与搜索编排 |
| src/optimizer | ALNS、拓扑种子、邻域及快速评分 |
| src/data | 从仓库原始数据生成的运行时配置 |
| web | 用户界面及浏览器求解入口 |
| server | Node HTTP 服务及工作线程 |
| scripts | 数据及构建脚本 |
| tests | 回归测试 |
| experiments | Python ALNS 对照 |
| layouts | 可导入阵容 |

当前迁移保留全局脚本接口和算法实现；后续再独立拆分评估、仿真和求解调度。
