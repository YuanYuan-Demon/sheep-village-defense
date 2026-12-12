# 原版 Flash 战斗机制反编译记录（第一阶段）

## 范围与证据

本记录来自 main 上归档的 `archive/flash-original/MainClass.swf`，Git blob `57e450e8a43452a430748296d014f379f2345258`，归档清单 SHA-256 `428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44`（本次未独立重算 SHA-256）。通过 GitHub 读取完整 CWS 二进制，解压并解析 SWF 标签及 AVM2 ABC 的常量池、类、方法、方法体；选择性反汇编了相关方法。未完成全部 ActionScript 高级语言反编译，未运行原版战斗，也未修改仿真参数。

文件 969585 字节，SWF 版本 10，解压后 SWF 数据体 2123588 字节（不含 8 字节文件头），424 个标签（含 End），413 个 DoABC 标签。文件头显示帧率 24 FPS，不代表逻辑时间单位。

## 已确认的原版规则

以下为原字节码及常量表的语义摘要，不是原始源码。方法中的偏移为 ABC 方法体内字节偏移。

| 原类/成员 | 证据及结论 | 当前模型对照 |
| --- | --- | --- |
| GameMap.REFRESH_RATE | 静态常量 int = 40 | 逻辑时间单位 40 ms 一致 |
| MapTimer.mainRate | 静态初始化偏移 17–25 读取 GameMap.REFRESH_RATE | 不能用 SWF 24 FPS 替代战斗时间单位 |
| MapTimer.secondToFrame | 偏移 13–23，输入乘 1000 再除 mainRate，无显式取整 | 仿真 toFrames 使用 Math.round，需检查各调用点的整数转换 |
| MapTimer.frameToSecond | 偏移 13–23，输入除 1000 再乘 mainRate | 换算一致 |
| MapTimer.startTimer / onFrame | startTimer 注册 ENTER_FRAME；onFrame 对 Timer 事件取 currentCount，否则循环 actionRate 次递增 count 并调用 action | 显示事件与逻辑时间分开；实际事件分组、掉帧和加速待核实 |
| BurnColdStatus.DECAY_RATE / THRESHOLD_VALUE | 0.5 / 4 | 当前冰火衰减及阈值数值一致，调用相位仍待核实 |
| BurnColdStatus.burn | 偏移 8–19，Math.sqrt(statusValue) | 当前仿真另有向下取整与抗性，需查 Monster 调用点 |
| BurnColdStatus.cold | 偏移 13–39，Math.pow(-statusValue, COLD_POW) * COLD_RATIO；常量分别为 0.25 和 0.03 | 当前 frostSlow 基础公式一致，抗性和取整待核实 |
| PoisonSkill.duration | 偏移 8–26，data.getLevelParam(level, 1) + DEFAULT_DURATION；默认时长为 0 | 查配置、状态写入与时间转换，不能只凭 getter 判断单位 |
| Bullet.MAX_LIFE_FRAME / MAX_HEIGHT | 静态常量 50 / 5000 | 当前普通弹 50、炮弹默认 100；原版寿命条件需进一步核实 |
| Bullet.stepMove / fall | stepMove 偏移 22–35 增加 aliveStep，44–99 先 fall，若高度结果不大于 0 则检查 AOE、处理 miss、clear 并返回；fall 偏移 237–254 比较 aliveStep > MAX_LIFE_FRAME 并结合 isAlive；stepMove 437–507 在后续 move 后 checkHit | 50 帧不是已经证明的无条件删除阈值；需还原 fall 完整分支、落地、碰撞及同帧顺序后才调整炮弹寿命 |

Monster.defense 的方法体也已定位，但本次未完成该方法全部指令解析，不将其记作本轮新验证的公式。项目已有 [战斗模拟设计](../战斗模拟设计.md) 记录之前的防御公式校准。

## 核心类和待还原调用链

主要原版类位于 `com.kingdowin.TDSheep` 包。下列名称和方法从 ABC traits 解析而来，职责是下一步阅读方向，不代表已复原其完整语义。

| 类（包内相对路径） | 重点方法 |
| --- | --- |
| module.map.MapTimer | action, onFrame, startTimer, secondToFrame, frameToSecond |
| module.map.GameMap | startFight, endFight, getPathList, createFloorMap, createAirMap, createCostMap, getNearestTower, checkAllMonsterPath |
| module.map.Wave | initWave, getBoss, getRandomBoss, startWave, addWolf, initWolf, getNearestMonster, getNearestMonsterList |
| module.map.OptimizeAStar | find, getArounds, getScore, openNote, closeNote, getPath |
| module.unit.Monster | stepMove, checkMove, checkTeleport, hit, injured, defense, cure, dead, eventSkill, castSummon, castCloud, castCure, startRelive, startReincarnate |
| module.unit.Tower | damage, rate, range, refreshCD, ready, checkFire, fire, newBullet, transferSkillList |
| module.unit.Bullet | stepMove, fall, move, checkHit, hitMonster, checkAoe, aimAt, updateDir |
| module.status.BurnColdStatus | burn, cold, isBurn, isCold |
| module.skill | MonsterSkill、ResistanceSkill、PoisonSkill、BurnColdSkill、GuidedBulletSkill、AoeAttackSkill 等 |

当前正式实现位于 `defense-planner/src/simulation/battle.js`，评估和波次构造位于 `defense-planner/src/evaluation/stability.js`。原版含 OptimizeAStar，而当前路线使用四邻接 BFS；不能只凭类名断言两者路线一定不同。需比较代价、同分顺序、地空层、传送和动态重寻路。

## 可复现导出

推荐在拥有合法原版归档访问权的本地开发环境使用 [JPEXS FFDec](https://github.com/jindrapetrik/jpexs-decompiler/releases)，同时导出 AS3 与 P-code，记录工具版本和输入 SHA-256。命令依据 [官方 CLI 文档](https://github.com/jindrapetrik/jpexs-decompiler/wiki/Commandline-arguments)。以下为本地操作示例，FFDec jar 路径按实际安装调整；本轮环境缺少 FFDec，未执行这两条导出命令。

```powershell
$swf = "archive/flash-original/MainClass.swf"
Get-FileHash $swf -Algorithm SHA256
$ffdec = "C:/tools/ffdec/ffdec.jar"
$out = Join-Path $env:TEMP "sheep-flash-reconstruction"
java -jar $ffdec -format script:as -export script "$out/as3" $swf
java -jar $ffdec -format script:pcode -export script "$out/pcode" $swf
```

生成物留在本地临时目录，不将整个反编译源码或美术资源复制到正式运行时；在有权使用的范围内记录必要的行为摘要、方法定位和测试向量，以独立 JS 实现复现机制。反编译器的高级语言输出可能误还原控制流，涉及边界条件时对照 P-code。

## 后续 PR 顺序和验收

1. 还原 MapTimer.action 的完整调度与事件顺序，定位时间转换调用点，建立同帧边界回归。
2. 还原 GameMap/OptimizeAStar/Monster 路线规则，构造等长路径、地形、传送、分身和召唤反例；保持硬约束与搜索路线预处理同源。
3. 还原 Tower/Bullet/Monster 的索敌、冷却、弹道、碰撞和伤害，先处理原版常量 50 与现行炮弹 100 的差异，建立发射至落地、命中和寿命边界用例。
4. 按技能类与技能配置建立状态和主动技能实现，逐项对照冰火、毒、狂奔、群疗、护盾、重生等调用链。
5. 核实 Wave 与服务端输入边界，区分原版客户端实际执行的战斗与客户端收到的波次；随机 BOSS 生成与难度不能仅从客户端类名推定。
6. 复用 Battle Trace 和固定玩家阵进行事件级对照与完整样本回归；有条件时在隔离环境使用相同原始输入记录原版客户端事件。原版会话尚不可离线完整运行，不假定已具备可执行原版 oracle。

每个规则应保存原始文件标识、方法/常量位置、原版输入输出证据、现行实现、差异、测试和状态（已确认、待确认、近似或服务端未知）。先对照复原，后考虑搜索性能。不为了匹配玩家阵结果修改未核实的参数，不把仿真零漏率等同于原版稳定率。

本阶段仅增加研究证据文档；未修改代码、未执行项目回归，未验证原版与当前仿真逐帧一致。

## 第二阶段

见 [原版 Flash 战斗调度复原记录](Flash战斗调度复原记录.md)，包含可重复执行的字节码检查工具、调度相位、持续伤害及弹道证据。

## 空降与障碍物专题

见 [原版 Flash 空降、障碍物与烈焰熔炉诊断](Flash空降与障碍物复原记录.md)，含字节码参数证据及可复现的隔离差分实验。
