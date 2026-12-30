# 原版 Flash 战斗调度复原记录（第二阶段）

## 范围

原始文件仍为 archive/flash-original/MainClass.swf，Git blob 57e450e8a43452a430748296d014f379f2345258。通过 GitHub 读取 969585 字节 CWS，解压为 2123588 字节的数据体，解析 424 个 SWF 标签及 413 个 DoABC 标签。本轮新增可重复运行的 Node.js 只读检查工具，解析类、常量、方法体及指令边界，不依赖 FFDec，不执行原版游戏或网络请求。原版完整 AS3 高级语言反编译仍未完成。SHA-256 预期值来自归档清单，Node 工具运行时会独立重算。

本轮的原版方法体分析通过读取实际归档数据、在隔离 JS 环境执行解析器并以适配器提供解压和二进制读取完成；已完整解码 MapTimer.action（1069 字节/509 条指令，含调试指令）、BaseUnit.statusDecay（1630/708）、BaseUnit.removeStatus（972/420）、Monster.stepMove（2036/874）、Monster.eventSkill（4050/1603）、Monster.defense（325/141）、Tower.checkFire（1809/831）、Wave.addWolf（484/241）、Bullet.fall（376/184）。完整解码是指指令及分支边界均解析成功，不等于每个方法的完整语义已经复原。初次记录使用隔离环境。后续使用仓库中的原始文件和 Node.js 24.22.3 复查了状态时序及伤害入口。

## MapTimer.action 原版调度

以原版逻辑帧编号 f 表示；战斗逻辑时间单位为 40 ms。下表偏移均是方法体内部字节偏移。显示/新手引导流程不移植到仿真。

| 偏移 | 行为 |
| --- | --- |
| 121–166 | currentMap、wave 和 wave.isFight 有效才继续 |
| 218–247 | 非返回阶段且 f % unkennelDelayNum == 0 时调用 wave.addWolf；Wave.startWave 也会立即调用 addWolf |
| 250–291 | 非返回阶段、f % 10 == 0 且无气泡时检查危险提示 |
| 295–476 | 枚举 wave.aliveList；hp <= 0 且 liveNum <= 0 且无自爆状态则跳过 |
| 391–396 | 对当前狼先 stepMove |
| 400–434 | 非返回阶段、f % 5 == 0 时对该狼 statusDecay(f / 5) |
| 438–459 | 否则非返回阶段、f % 5 == 3 时对该狼 eventSkill |
| 477–574 | 非返回阶段逐塔 checkFire，f % 5 == 0 再对该塔 statusDecay(f / 5) |
| 577–842 | 非返回阶段依次检查 trapLib、barrierLib 中 Barrier、springLib、woodenBoxLib |
| 847–909 | 遍历 wave.bulletLib 并调用 Bullet.stepMove |
| 912–1068 | 枚举 mainEventDic，等待计数 <= 0 时执行回调后删除，否则将计数减 1 |

以上为直接方法调用顺序。列表枚举的新增/删除元素语义、回调间的依赖、状态计数的初始化和完成条件需要进一步核实。MapTimer.addEventDelay 偏移 44–53 将两个参数保存在以回调为键的字典项中；不能假定任意回调在插入后的同帧一定被访问。

### 当前仿真

[战斗主循环](../../defense-planner/src/simulation/battle.ts)逐狼移动，随后衰减状态或检查技能。存活单位每 5 帧的第 0 相位处理状态，第 3 相位检查主动技能。塔开火后处理塔的减速衰减，随后才轮到显式启用的火山和逐帧弹丸运动。复活、延迟回调、同帧枚举和未建模的陷阱仍有不确定性。

## BaseUnit.statusDecay

`MapTimer.action` 每 5 帧传入一次 `f / 5`。毒伤取计数模 5 为 0 的帧，即全局第 25、50、75 帧等。冰火默认取模 5 为 2 的帧，即第 10、35、60 帧等。

- **中毒来源**　`Monster.hit` 1765–1824 将毒倍率、弹丸伤害与效果倍率的乘积四舍五入，按技能持续时间添加状态。配置中的毒炮为 2 秒，毒哨、毒波和毒散为 4 秒，毒镶为 12 秒。
- **多层选择**　`BaseUnit.addStatus` 795、992 将毒分派到 463。504–587 对同强度取剩余时间的最大值，605–636 将异强度按数值降序排列。结算读取第 0 项。仿真在扣血时找最大值，较弱层仍独立到期。
- **先伤害后衰减**　`BaseUnit.statusDecay` 279–419 先乘抗性倍率，再转为整数，至少 1 才调用 `Monster.injured`。465 跳到通用衰减分支。1513–1547 逐层减 0.2 秒，剩余时间小于等于 0 时移除。到期帧若恰逢结算，仍由该层参与竞争。非扣血的状态帧也移除到期毒层。
- **燃烧**　524–695 先对超过阈值的灼烧值开平方，再乘抗性倍率并截断。745–789 处理阈值及衰减。毒和燃烧都不重新走 `Monster.hit` 的命中资格检查。`Monster.injured` 17–76 对活狼扣血，血量耗尽后进入死亡处理。已经生效的毒和燃烧在隐身期间或进入无敌地形后仍可结算。无敌地形仍拒绝新命中。

`statusTime` 和 `STATUS_TIME` 都是 Number。复用 [statusFrame](../../defense-planner/src/simulation/simulation-math.ts) 的逐次减法，保留浮点余量。第 0 帧命中的 2、4、12 秒毒分别在第 55、100、305 帧移除。第 20 帧命中的 2 秒毒会在第 25、50、75 帧扣血，最后一次扣血与移除同帧。命中时刻不同，结算次数也会不同。

见[字节码断言](../../defense-planner/tests/flash-combat-evidence.test.cjs)、[隐身和毒伤边界](../../defense-planner/tests/flash-periodic-damage.test.cjs)以及[实阵配对复测](烈焰熔炉144w校准.md)。

## Bullet.fall

本轮完整解码该方法；原版 BulletData.FALL_ACC_SPEED_THRESHOLD = -7（内部坐标单位），Bullet.MAX_LIFE_FRAME = 50，Bullet.MAX_HEIGHT = 5000。

- 负射程分支（63–189）：检查与来源单位距离、abs(range)-0.5、地图格能否通行及该格的塔是否为来源塔，决定返回 0 或当前高度。该分支提前返回，不进入下面的普通落体逻辑。
- 正射程/非负分支（197–232）：距离超过 range 时，heightSpeed += -7 * distance / range * 2。
- 237–276：当 aliveStep > 50 且 !isAlive 时，再令 heightSpeed += -7。
- 281–375：再应用子弹数据的 fallAccSpeed，累加高度并将高度限制在 0 到 5000；超过上界时将 heightSpeed 置 0。
- Bullet.stepMove 先执行 fall，返回高度 <= 0 时处理落地 AOE、miss 与 clear，再返回；否则继续导引、水平移动及碰撞。[当前弹道](../../defense-planner/src/simulation/projectiles.ts)按落体、导引、水平移动、碰撞的顺序推进，保留高度上限。普通弹不会在第 50 帧直接删除。炮弹寿命覆盖只供诊断使用。

## 重复取证与验证

仓库根目录使用 Node.js 24.22.3 执行。

```powershell
node defense-planner/scripts/flash-combat-evidence.ts --class MapTimer --method action
node defense-planner/scripts/flash-combat-evidence.ts --class BaseUnit --method addStatus
node defense-planner/scripts/flash-combat-evidence.ts --class BaseUnit --method statusDecay
node defense-planner/scripts/flash-combat-evidence.ts --class Monster --method injured
node defense-planner/scripts/flash-combat-evidence.ts --class Bullet --method checkHit
node defense-planner/scripts/flash-combat-evidence.ts --class Bullet --method fall
node --test defense-planner/tests/flash-combat-evidence.test.cjs defense-planner/tests/flash-periodic-damage.test.cjs
```

`--swf` 可指定归档，`--scope static` 选择静态方法。省略 `--method` 时输出该类的成员与常量。工具仅支持当前 AVM2 归档和已识别的指令，遇到未知指令、截断或非法分支会报错。以上证据来自静态检查和仿真回归，仍缺原版同局的逐帧录像。
