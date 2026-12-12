# 原版 Flash 战斗调度复原记录（第二阶段）

## 范围

原始文件仍为 archive/flash-original/MainClass.swf，Git blob 57e450e8a43452a430748296d014f379f2345258。通过 GitHub 读取 969585 字节 CWS，解压为 2123588 字节的数据体，解析 424 个 SWF 标签及 413 个 DoABC 标签。本轮新增可重复运行的 Node.js 只读检查工具，解析类、常量、方法体及指令边界，不依赖 FFDec，不执行原版游戏或网络请求。原版完整 AS3 高级语言反编译仍未完成。SHA-256 预期值来自归档清单，Node 工具运行时会独立重算。

本轮的原版方法体分析通过读取实际归档数据、在隔离 JS 环境执行解析器并以适配器提供解压和二进制读取完成；已完整解码 MapTimer.action（1069 字节/509 条指令，含调试指令）、BaseUnit.statusDecay（1630/708）、BaseUnit.removeStatus（972/420）、Monster.stepMove（2036/874）、Monster.eventSkill（4050/1603）、Monster.defense（325/141）、Tower.checkFire（1809/831）、Wave.addWolf（484/241）、Bullet.fall（376/184）。完整解码是指指令及分支边界均解析成功，不等于每个方法的完整语义已经复原。当前环境无法直接访问仓库原始二进制的本地文件，Node 原生执行与项目完整回归交给 CI；不要将隔离环境验证记作 Node 测试通过。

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

### 与正式 JS 仿真的差异

当前 defense-planner/src/simulation/battle.js 的 battleFrames 依次调用 settleDeaths、settleStatuses、castSkills、moveWolves、交互集火、fireTowers、moveBullets、movePiercingBullets。updateSkills 仅在 frame % 5 == 0 时执行技能检查及部分前摇完成。

- 原版逐狼移动后再处理状态或技能；当前按全体狼的状态、技能、移动分阶段执行。影响位置、先后次序和技能目标。不能只交换三个全局循环就称已复原。
- 原版 eventSkill 相位 f % 5 == 3，与当前检查相位 0 不同；相差三个逻辑帧（120 ms），不代表每次实际触发时间一定差 120 ms。应分离技能发起、状态到期和回调完成。
- 原版对塔先尝试开火再处理塔状态，当前部分状态在开火前计算；具体塔状态规则仍要核对。
- 死亡狼仍可能因复活次数或自爆状态参与原版枚举，现行 dying 队列不能直接照搬 aliveList。特殊地形单位、延迟回调和返回阶段也不能从主循环中省略后宣称完整一致。

## BaseUnit.statusDecay

MapTimer 每五帧调用 statusDecay(f / 5)，因此毒伤分支（235–241）的局部计数 % 5 == 0 等价于全局 f % 25 == 0；冰火分支（473–479）的局部计数 % 5 == 2 等价于全局 f % 25 == 10。当前两种持续伤害的默认相位一致，但发生在移动之前而非之后。

- 毒伤（279–419）：读取对应状态数组第 0 项的 statusValue；优先取得抗毒技能，否则取得弱毒技能；无对应技能时抗性值为 0。将 statusValue * (1 - resist) 转为 int，整数结果 >= 1 才调用 injured。状态数组的排序、合并及到期顺序仍需核实，不能从第 0 项直接推断最强层规则。
- 燃烧（524–695）：当 statusValue > THRESHOLD_VALUE 时，读取 burn（即开平方），乘 (1 - resist) 后 convert_i，整数结果 >= 1 才调用 injured；无对应抗火/弱火时 resist=0。随后还有阈值判断及乘 DECAY_RATE 的分支（745–789）。
- 当前 JS 使用 floor(sqrt(burn)) * fire，再通过 attack 对伤害向下取整且最低为 1；毒伤也经 attack，可能把不足 1 的正数伤害变为 1。与原版先乘抗性倍率、再整数化且低于 1 不扣血的顺序存在明确差异。例如 burn=24、倍率 0.9 时，原版整数伤害为 4，当前公式为 3；毒强度 2、倍率 0.4 时原版不调用 injured，当前 attack 可能扣 1。以上是公式级对照，不是原版实战录像或整波实测。修改前还要确认 Monster.injured 是否存在后续状态、死亡或免疫交互。
- BaseUnit.removeStatus 包含技能和死亡回调等行为，不能将状态到期全都简单替换为 frame >= until。

## Bullet.fall

本轮完整解码该方法；原版 BulletData.FALL_ACC_SPEED_THRESHOLD = -7（内部坐标单位），Bullet.MAX_LIFE_FRAME = 50，Bullet.MAX_HEIGHT = 5000。

- 负射程分支（63–189）：检查与来源单位距离、abs(range)-0.5、地图格能否通行及该格的塔是否为来源塔，决定返回 0 或当前高度。该分支提前返回，不进入下面的普通落体逻辑。
- 正射程/非负分支（197–232）：距离超过 range 时，heightSpeed += -7 * distance / range * 2。
- 237–276：当 aliveStep > 50 且 !isAlive 时，再令 heightSpeed += -7。
- 281–375：再应用子弹数据的 fallAccSpeed，累加高度并将高度限制在 0 到 5000；超过上界时将 heightSpeed 置 0。
- Bullet.stepMove 先执行 fall，返回高度 <= 0 时处理落地 AOE、miss 与 clear，再返回；否则继续导引、水平移动及碰撞。当前模型超射程的 -0.014 * distance/range 与 1000 内部单位缩放的数值一致，但仍以普通弹 50、炮弹 100 的 age 上限直接删除弹丸，且未实现上述高度上限。原版 isAlive 的含义及写入位置需要追踪，不直接替换寿命常量或删除安全上限。

## 重复取证与验证

仓库根目录，Node.js 20+，无 npm 依赖：

```powershell
node defense-planner/scripts/flash-combat-evidence.cjs --class MapTimer --method action
node defense-planner/scripts/flash-combat-evidence.cjs --class BaseUnit --method statusDecay
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method fall
node defense-planner/scripts/flash-combat-evidence.cjs --class BulletData
node --test defense-planner/tests/flash-combat-evidence.test.cjs
```

支持 --swf 指定归档、--scope static 指定静态方法；省略 --method 时输出该类的 traits 和常量。未知 opcode、截断和不合法的分支目标明确报错，不静默跳过。该工具仅针对当前 AVM2 CWS/FWS 格式及已支持的指令，不是通用 Flash 反编译器。不将生成的反汇编文本或完整 AS3 写入仓库。

下一步按独立 PR 实现：先建立逐狼调度与同帧边界测试，明确状态和技能回调语义；再校准持续伤害取整和弹丸落体行为；保留正式评估与交互仿真同源，固定波次与种子执行差分回归。本 PR 不改变正式战斗、波次、搜索或验收口径；未完成原版运行级验证。
