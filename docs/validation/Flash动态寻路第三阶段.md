# Flash 动态寻路第三阶段：战斗接入

基线 `4d8dd51`。在关底试玩选择「动态 A*（实验）」，或在 [Battle Trace](../../defense-planner/README.md#battle-trace-战斗事件追踪诊断) 使用 `--path-mode dynamic`。默认复测、优化、布阵合法性和预览继续使用静态 BFS。

## 反编译证据

输入为仓库的 `archive/flash-original/MainClass.swf`，SHA-256 为 `428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44`。JPEXS FFDec 26.6.0 导出 7 个类的 AS3 和 P-code。下表行号对应此次导出的 Monster.as，偏移为各方法内的 AVM2 字节偏移。复核用的[指令测试](../../defense-planner/tests/flash-path-lifecycle.test.cjs)直接读取原始 SWF，不依赖本机 FFDec。

| 导出位置 | 指令或调用 | 战斗含义 |
|---|---|---|
| findPath 1438 | 191–193、231、320、455、467 | 先取下一节点，清掉旧路，对出口逐一搜索，严格更低代价才替换，必要时把下一节点接回路径 |
| setPath 1484、clearPath 1506、shiftPathPoint 1674 | 171–175 减，128–132 加，79–83 加 | 预订时逐点减 charm，走过或清理时逐点加回。clearPath 在 162 清零 lastSpeed |
| startMove 1715、stopMove 1727 | startMove 11、38，stopMove 11 | 重新启动会先停走清路，再从当前位置找路 |
| stepMove 1736 | 1620、1630、1690、1901、1909、1922 | 移动计数到 2500 重算，无路停走。移动前检查距最终节点是否严格小于 200 子格 |
| checkMove 1991、checkTeleport 2026 | 291 的 iflt 回到 78，传送 246、255 | 仅距离小于剩余步长才跨点。闪烁避免跨过传送入口和末点。传送结束当帧移动 |
| getShiftSubPos 524、checkShift 2526 | 目标校验与折半、455 调用 startMove | 击退沿弹丸方向，BeatBackSkill.SHIFT_TIME 为 0.2 秒，结束后重新寻路 |
| dead 2629、invasion 2727、startRelive 3374 | dead 862、929，invasion 62，startRelive 197 | 死亡等待期和进村均停止移动，复活重新启动 |
| eventSkill 3005 附近、startReincarnate 3412 | 本体 findPath，新单位 initMonster | 分身、召唤和转生按实例独立占路，旧形态释放后再生成新形态 |

复现导出时把 `$jar` 指向本机 FFDec jar，并从仓库根目录执行。

```powershell
$swf = (Resolve-Path archive/flash-original/MainClass.swf).Path
$out = Join-Path (Get-Location) '.codex-attachments/flash-paths'
$classes = 'module.unit.Monster','module.map.OptimizeAStar','module.map.Teleport','utils.Position','module.map.Wave','module.map.GameMap','command.map.GameMapData'
$filter = ($classes | ForEach-Object { "com.kingdowin.TDSheep.$_" }) -join ','
foreach ($kind in 'as','pcode') {
  java '-Djava.awt.headless=true' -jar $jar -selectclass $filter -format "script:$kind" -export script "$out/$kind" $swf
}
node --test defense-planner/tests/flash-path-lifecycle.test.cjs defense-planner/tests/battle-dynamic-paths.test.cjs
```

## 战斗与诊断

- 每次进入 `battleFrames` 创建独立地面图、飞行图和一份共享的 PathReservations。真实战斗、单波追踪、交互试玩共用调度，复用 plan 不带入上一波的成本。空降狼从抽到的落点按地面图寻路。
- 实际位置与路径下标分开保存。Position.checkStep 先对齐差距较小的轴。动态模式的 progress、finish 描述最近一次规划的路径，重新规划后从头计数，比较位移时应使用 x、y。
- 追踪用 `path` 替换同一实例此前的预订，`path-shift` 消费首点，`path-clear` 清掉剩余点。退出、死亡、镜像移除、变身、未结算结束均清理。波末同时检查持有路径的实例数和非零代价格数。无路狼保留在场上，可被击杀，超时仍存活时计入 pending。
- 动态路径实验沿用已有空降落点抽样、技能调度和地形数据。飞转地挤位使用近似落点，未复原完整 jostle 动画和每一帧的偏移。随机传送使用独立种子，原版随机序列与传送缓存时序尚未逐帧比对。胆怯退回后重新规划，退回范围限于当前路线。没有实现战中建拆塔预检。

## 固定样本对照

Node.js 24.22.3，Windows。从 `defense-planner/layouts` 按文件名排序，每个地图 ID 选首个 JSON。对每种可用波型调用 `prepareTraceReview(board, mode, 1)`，用同一 plan、队列和配置分别运行默认模式与动态模式。45 张地图 132 波，两组均无未结算。静态合计漏 195 只，动态合计漏 174 只。每类只取首波，不能据此估算稳定率或判断哪组更接近原版。

| 普通波样本 0 | 静态漏狼 | 动态漏狼 | 静态帧数 | 动态帧数 |
|---|---:|---:|---:|---:|
| 烈焰熔炉 144w | 7 | 8 | 1863 | 1826 |
| 雷尼尔村 41w | 0 | 0 | 2705 | 2560 |
| 银蛇之巅关底阵 | 0 | 1 | 2455 | 2556 |
| 缠怨谷 150w | 1 | 1 | 3482 | 3486 |

动态组共 4356 个出场实例、52538 次逐点归还、17 次复活、162 次周期重算。缠怨谷普通波中，编号 22、65、76 的转生狼在 B8 无路，分别于 1129、2219、2148 帧被击杀。没有把无路直接判为漏狼。全部样本通过波末空账检查。
