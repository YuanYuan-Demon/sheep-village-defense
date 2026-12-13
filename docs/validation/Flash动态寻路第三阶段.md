# Flash 动态寻路第三阶段：战斗接入

> 本文保留 #63 的历史实现和试验记录。#64 已复核并替换 DEFAULT 出口同帧归还（正确为当帧归还入口、下一移动帧归还出口）、MAP_CHECK 代价隔离、胆怯回退、挤位和连续浮点坐标等历史行为；现行规则及验收记录见 [原版 Flash 地形通行规则复原](Flash地形通行规则.md)。下文数据不可作为 #64 的验收结论。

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

## PR #63 审查修正

上述 132 波 Windows 记录来自初版 `18b471df`，不可直接作为修正后提交的验收结果。

- DEFAULT 传送（历史结论，已被 #64 完整指令复核纠正）：依据本页 checkTeleport 的 246/255 指令，实际传送与出口节点归还必须同帧发生；保留原路线、仍结束本帧移动。修正初版推迟到下一移动帧的行为。合成双狼测试中，第一只在 99 帧传送，第二只在 100 帧出场，不再为已归还的出口节点付费；只计剩余 G1、H1。非 DEFAULT 的旧路径释放及重算保持原实现，其随机序列/缓存问题仍待复原。
- 动态无进展判据：原路径局部 progress 在重算时归零，不能作为跨窗口单调量。动态模式改为记录每只非镜像狼实际向前移动所经过的不同位置，按 10 子格（0.01 格）量化起止点，只在实际位移时登记，并在重寻路时保留。重复走过已登记的位置、仅重算路径、胆怯后退或击退本身不增加计数。无进展窗口数和 100000 帧硬上限不变。此为空间覆盖启发式，不是到出口的最短距离或原版战斗参数；循环内不同相位的未登记位置仍可能暂时延后停止，长时间循环仍受硬上限约束。仅对实验模式生效，不修改碰撞和移动坐标；静态模式仍按原 progress 判定。动态 pendingProgress/minMargin 仍是当前路径的诊断量，暂不用于正式求解器比较。
- 合成频繁重寻路用例（20 格直线、每 5 帧无分身镜像重算、速度 3000/262.882）：初版在 5807 帧误判无进展（初始估计 3807 帧），修正后自然到达出口；另用不可达图验证反复重算而不移动仍触发无进展。新增 3 项战斗专项用例，更新 1 项传送时序断言。实际 PR 源码在隔离 V8 测试适配器执行全部 16 项动态寻路测试通过（初版运行新断言有 3 项失败）。尚需对修正后提交运行 Windows 原生全量回归、动态双 Node 版本确定性与代表性阵容重放。未切换正式求解器。

### 修正后独立复测

实际修正提交 `7070aa9` 在隔离 V8 重放：合成重算案例 5807 帧误判未结算 → 6269 帧真实抵达出口（pending 1 → 0）；默认传送 C1/F1 归还从 99/100 帧变为 99/99 帧，第二只狼 A* 代价 515 → 510。四个上述玩家阵普通波样本0静态完整结果与初版一致，动态组漏狼、结算帧数及 pending 也与初版记录一致。未重跑132波或全量原生回归。

`battle-determinism.cjs` 增加显式 `--path-mode dynamic`，沿用固定齿轮工厂随机 BOSS 128 波、普通 512 波，报告与输入摘要区分静态和动态模式；比较时拒绝模式混用。旧静态报告兼容，历史引擎不支持动态时拒绝运行，动态 selection 自动携带模式。使用同一个干净的 PR 检出目录，两个确切 Node 版本各执行一次：

```powershell
& $node22 defense-planner/scripts/battle-determinism.cjs --path-mode dynamic --output ../dynamic-node22.json
& $node24 defense-planner/scripts/battle-determinism.cjs --path-mode dynamic --output ../dynamic-node24.json
& $node24 defense-planner/scripts/battle-determinism.cjs --compare ../dynamic-node22.json ../dynamic-node24.json --output ../dynamic-selection.json
# selection 非空时分别用两个 Node 重放：--selection ../dynamic-selection.json --output ../dynamic-trace22.json / ../dynamic-trace24.json
# 再 --compare-traces 两个 trace 文件
```

此处 $node22/$node24 为实际 Node 可执行文件路径。输出在仓库外，不修改正式复测模式或样本数。双版本原生结果尚待执行。

## 传送缓存原版证据与修正

对归档 MainClass.swf（969585 bytes，CWS 解压长度与 Adler-32 校验通过，424 标签、413 ABC）直接复核。遍历含 teleport 名称的 ABC 类方法及构造入口，共成功反汇编 354 个方法，无解析错误（隔离适配器未重算 SHA-256）。

| 原版方法 | 字节偏移 | 语义 |
|---|---|---|
| OptimizeAStar.getArounds | 140–141 | 扩展传送入口才调用 getEndPos(false) |
| Teleport.getEndPos | 14–36 | 缓存非 null 直接返回；为空才调用 nextEndPos 并写入 m_endPos |
| Teleport.nextEndPos | 62、109–154、182 | RANDOM 独立抽取；FOLLOWED 按 int(count/rule)%length，参数 true 时加一；DEFAULT 首项。方法不读取或写入 m_endPos |
| Teleport.init / next | 11、17 / 17、27 | 前者清计数与缓存，后者递增计数并清缓存 |
| GameMap.showPath / checkAllMonsterPath | 652/689/732、541/578/621 | 地图预检循环调用 init/next/init |
| Monster.checkTeleport / teleport | 242/246/255、311/336/345/355 | 实际传送独立 nextEndPos()，非 DEFAULT 从实际出口重寻路；传送并不调用缓存刷新 |

旧 JS 在波开始预取每个传送出口（包括未访问入口），每次实际传送后又预取并修改地空图边，错误地刷新缓存。改为 A* 扩展传送节点时按需读取共享缓存，实际传送保留独立随机抽取/轮转计数，不刷新缓存；地空共享且每个独立模拟波次初始化。仍用现有独立种子 LCG，不能复现 Flash Math.random 的实际全局序列。原版连续多波地图缓存生命周期、战中建拆塔预检副作用、具体出口枚举顺序与非 DEFAULT 临时路径插入的逐帧细节尚未完整实现；目前只声明修正已取证的读取与选择规则。

隔离 V8 对照（合成棋盘，4只狼，最后一只飞行）：
- FOLLOWED：修正前搜索 D1/D2/D1/D2，修正后 D1/D1/D1/D1；实际传送两者均 D1/D2/D1/D2。
- RANDOM（combatSeed=0）：修正前搜索 D2/D1/D2/D2，修正后 D2/D2/D2/D2；修正后实际传送 D1/D1/D1/D2（原版随机序列未校准）。额外放置不可达传送入口不改变访问入口的选择。
- 旧版两条新增回归均失败，修改后动态寻路专项 18/18 通过（隔离适配器），并增加上述 SWF 指令断言；原生 Node 全量回归待执行。未切换正式默认 BFS，未进行全量校准。

## 空降几何与动态战斗接线

再次直接读取归档 SWF（969585 bytes，CWS 长度及 Adler-32 校验）。`Monster.setFlyHeight` 382/427 单出口直接尝试；456/511 无点时随机出口再取圆环，579/583/596 按整数欧氏距离排除离任何出口过近的点；666/669 两轴 400 子格扰动，688 最近可走子格，719 验证 findPath。失败时 776/782 取 AirborneSkill.pathLength 并 getPathPos(length,true,-0.2)，819 再扰动。AirborneSkill.pathLength 13/17/20 调 Tools.getRandom（相同边界无随机抽取，否则闭区间整数，35/40/74/91/97）。GameMap.getPathPos 279 替换 costMap，314 随机入口，480 MAP_CHECK，507/550/556/566/597/601 原版索引公式。

复用既有几何模块，移至 src/simulation 并保留旧诊断 CJS 入口；网页、Worker、站点构建及本地服务白名单同步。动态模式初始空降狼改用圆环、连续子格修正、当前共享代价的 A* 验证；失败时随机长度、随机入口、空代价 MAP_CHECK A* 及原版偏移索引，再扰动。不再依赖静态 BFS 距离落点，不加入左下配额或狼占位。无法取到有效兜底时记录 unresolved 与 no-route 未结算，不伪造合法入场路线。新增 airborne-placement 诊断事件区分 ring/path-fallback/unresolved。

边界：原版 getPathPos 替换共享 costMap 的副作用本次仍隔离，避免破坏未走路径记账；MAP_CHECK 用独立空代价且强制轮转规则（共用当前传送缓存），未实现战中临时建筑图。原版空降初始化其它形态调用、随机全局序列、等距排序、连续移动子格取整、无兜底原版行为及地图实例障碍物未完整还原。仅初始波次空降接线，子形态当前逻辑不变。静态 BFS 保持原样。

隔离 V8 实际执行动态战斗20项及几何6项全部通过（26/26），包括建筑格圆环点 F1 经连续扰动后修正为 F2 边缘 y=.6、落地坐标保持，三格地图走 MAP_CHECK 兜底，完全无路仍 pending，原版指令断言新增待原生 Node 运行。浏览器无 module/require 的实际模块装载烟测通过；完整站点构建/原生全量回归待执行。

### 烈焰熔炉空降/障碍物控制变量实验（74e1f3e）

读取实际提交和 144w 玩家阵原始 JSON（42 座建筑、无 barrierCells），固定普通/随机 BOSS 各前 4 个正式采样器样本，所有组逐项核对出狼队列及战斗配置完全一致。只在 B/D 的内存棋盘加入假设火山占地 17 格（F3:H5、D7:E8、I7:J8），未写入地图数据或玩家阵文件。A/B 静态 BFS（含旧空降），C/D 动态 A*（含本次空降）；另外复测前一提交 76f46cd 的无障碍动态组，隔离空降变更。隔离 V8 共40场战斗，全部正常结算。

| 组 | 静态地面基准步数 | 普通零漏/4 | 普通累计漏 | 普通空降漏/27 | 随机BOSS零漏/4 | 随机累计漏 | 随机BOSS漏 | 随机空降漏/24 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A 静态 |19|0|29|19|0|27|4|13|
| B 静态+障碍 |35|0|24|23|0|21|4|17|
| C 动态 |19|0|25|14|0|31|4|12|
| D 动态+障碍 |35|4|0|0|1|3|3|0|
| 前一提交动态（无障碍） |19|0|32|18|0|27|4|12|

空降漏按出生狼配置含 airborne 的单位计数，并非只统计速降狼。C/D 各 51 次初始空降均由 ring 路径成功放置，无 fallback/unresolved。普通波 A/B/C/D 逐波漏数：[7,8,6,8]/[6,7,5,6]/[8,6,2,9]/[0,0,0,0]；随机 BOSS：[5,9,2,11]/[5,6,5,5]/[7,10,5,9]/[0,1,1,1]。前一提交动态普通 [8,10,5,9]，随机 [5,8,2,12]。此四组为机制诊断，不是将正式样本数降低到4，不是通关证明，也不能由结果确认火山实例注册。随机 BOSS 仍需独立追查。静态步数是原 plan.routes 的 BFS 参考，不代表每只动态狼实际路径。未取得原始 m0E.swf；继续保留障碍物假设。

补充待查：原始 data/maps/terrain-types.json 中 60 的 canWalk/canFly 为 false，21 的 canFly 为 false，现行 battle.js 地形集合存在差异；需复核原版动态地形/传送带规则，而非根据本次通过率改动。MAP_CHECK 的 live costMap 副作用仍是已知未实现规则，不能把空降称为完整还原。
