# Flash 正射程弹丸的发射、飞行和碰撞

## 正射程弹丸的整数轨迹

原版字段、方法签名和指令来自仓库归档的 `MainClass.swf`，文件摘要见下文。以下记录适用于正射程普通弹和炮弹。负射程波动塔沿用独立的贯穿逻辑。

| 证据 | 写入时机及单位 |
| --- | --- |
| `Tower.fire` 840–925、992–1120 | 塔心至目标的距离先向零取整，再算近距离减速及导引初速倍率。水平速度写入 `Bullet.speed:int` 后才用于计算飞行时间。初始垂直速度写入 `heightSpeed:int`，随后施加上限。 |
| `Bullet.initBullet` 37–63、`BaseUnit.subPos` 写入方法 17–32 | 每格 1,000 子格。塔心加上发射偏移后，绝对坐标分别写入 `subPosX:int` 和 `subPosY:int`。 |
| `Bullet.stepMove` 413–438、`Bullet.move` 10–37 | 导引加速写入整数速度。方向角为 `Number`。横纵速度的两个 getter 都返回 `int`，每帧先分别截断两个分量再累加坐标。小数不带入下一帧。 |
| `Bullet.fall` 197–306、`Bullet.updateDir` 377–478 | 超射程附加下坠、重力、导引分别写回整数速度或高度。导引按原版角度归一化与最短转向计算。落地帧不再水平移动。 |
| `Monster.distance` 24–69、`Monster.isHeightFit` 17–52 | 直击与溅射使用同一子格坐标及闭合高度区间。体缘距离先截断中心距，再扣除三分之一狼宽并截断。直击含半径边缘，溅射排除边缘。 |

例如塔心 (2000, 2000) 向 (1000, 1000) 发射速度 150 的普通弹，水平初速为 106，偏移后坐标为 (1752, 1752)。每帧两个方向各减 74，首帧到达 (1678, 1678)。先把浮点位移加到坐标再截断会少一个子格。

仿真只在瞄准与碰撞时将狼位置转换成子格。静态路径插值、`Monster.lastSpeed:Number` 对应的速度平滑、塔的索敌和控制参数不变。追踪事件依旧以格为单位。原版字段和指令可通过[证据测试](../../defense-planner/tests/flash-combat-evidence.test.cjs)核对，[运动用例](../../defense-planner/tests/projectiles.test.cjs)覆盖负向斜射、超射程、导引和零速度。参见[烈焰熔炉复测](烈焰熔炉144w校准.md)。这些结果用于比较模型版本，尚缺同局原版录像逐帧对照。

## 历史记录与输入

在 #48 的本地工作树上整合 #49（604108a）的弹丸部分。核对远端 main（061ed7a）和本次修改的已有文件，Git blob 一致。#50（6622563）是另一套重叠实现，未叠加。两份 PR 对死亡目标的有限射程分支都有相同误读，且基于较早的 #48 提交。合入时须保留主线的空降证据测试与技能时钟测试。

用项目的 AVM2 解析器读取 `archive/flash-original/MainClass.swf`，SHA-256 为 `428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44`，424 个标签，413 个 DoABC。以下偏移均为方法体内的字节偏移。对应测试见 [字节码](../../defense-planner/tests/flash-combat-evidence.test.cjs) 和 [轨迹](../../defense-planner/tests/flash-projectile-lifecycle.test.cjs)。

## 关键分支

| 方法及偏移 | 观察与仿真实现 |
| --- | --- |
| Tower.fire 84–89、840–925、992–1120、1126–1139 | 用塔心到目标的距离计算水平速度和初始垂直速度，向上速度上限为负的落体加速度乘 50。把塔射程写给弹丸，随后调用 initBullet。 |
| Bullet.initBullet 37–63、77–80 | 先在塔心按目标和散射角定向，再取 sourceSubPos，弹龄清零。 |
| Bullet.sourceSubPos 35–55、70–110、207–252，TowerData.isMagicTower 8–14 | 每格 1000 单位，塔宽 700。落体加速度严格小于 −7 时从塔心出发。其余按方向偏移半塔宽，镶嵌塔 xiangqianta 先将宽度减半。因此三种偏移分别为 0、0.35、0.175 格。 |
| Bullet.stepMove 22–99、413–441、499–503 | 先增加弹龄，再落体。落地当帧先检查溅射并清理。未落地才执行导引加速、方向更新、水平移动、命中检测。 |
| Bullet.fall 197–232、237–276、281–366 | 超射程附加下坠。仅失活且弹龄大于 50 时额外下坠 7 单位。高度超过 5000 时设为 5000，垂直速度归零。移除默认 50/100 帧硬删除，显式 cannonLifetime 仅供历史对照。 |
| Bullet.updateDir 108–169、190–230 | 比例至少为 1 时完全转向，等于 0 时跳过修正。其余情况下，目标死亡时，偏移 215 的 ifnlt 仅在射程不小于 int.MAX_VALUE 时跳至 223。有限射程在 222 返回，保持原方向和碰撞资格。只有最大整数射程才走到 226–228 写入失活标志。 |
| Bullet.updateDir 377–478、Bullet.checkHit 49–57 | 分数导引在前 50 帧按实际比例修正高度与垂直速度。失活只阻止直接碰撞，仍能触发落地溅射。最大射程使用人工边界用例，未认定常规塔有这种配置。 |

目标死亡的回归用例让第二只狼在第 25 帧出现。有限射程弹丸在弹龄 26 时直接命中第二只狼。另测最大整数射程前一个内部单位和最大值本身，防止只检查 isAlive 写入而漏掉提前返回。开启 `traceProjectiles: true` 并提供 `onEvent` 时，用单场内唯一的 `projectile` 关联逐帧状态和碰撞。逐帧事件的 `target` 保留发射目标，命中事件的 `wolf` 是实际命中对象。追踪与普通模式逐例对比完整结果。

## 固定样本与单项回退

Windows，Node.js 24.22.3。沿用正式种子、原有采样数和自动精调验收门槛。

| 实验 | 结果 |
| --- | --- |
| 卡西村起始阵 21502 银 | 普通、随机 BOSS、关底分别为 503/512、126/128、64/64，未结算 0。 |
| 卡西村 E6 换 7 级无宝石散弹塔，21982 银 | 511/512、128/128、64/64，普通波漏 1 只、剩余 357 HP，未结算 0。另跑自动预算精调测试，保留原胜场、预算和路径约束。 |
| 呼噜噜村 64802 银 | 全阵 32/32、63/64、8/8。D4、D6、J4 换墙后 32/32、49/64、8/8。仅 D5 换墙三类胜场均为 0。三组未结算均为 0。 |
| 烈焰熔炉关底 | 第 7623 帧剩余 5886564 HP，第 25939 帧击杀。单独取消高度封顶和清零后恢复 5885726 HP、第 25901 帧击杀。分别还原旧发射点、旧寿命、旧初速上限处理或旧导引条件均保持 25939 帧。 |
| 烈焰熔炉随机 BOSS | 仅恢复旧发射点时，样本 0 仍直接漏出，样本 7 转生后漏出。新发射点下，两组分别于第 1203、1712 帧触发死亡，子狼分别在第 1513、1865 帧漏出。保留两个种子核对事件顺序和血量，另用样本 3 覆盖直接漏出。 |
| 香树镇关底 | 单独恢复旧发射点时武生狼漏出血量为 71064。新轨迹下初始 200000、治疗 300000、扣血 388210、漏出 111790。两次均漏 2 只 BOSS。 |

## 与 #47 的交叉验证

将 #47（cd54418）的 5 个文件在隔离目录与新旧两版 battle.js 分别组合，执行 `node defense-planner/scripts/furnace-volcano-diagnostic.cjs --samples 16`。沿用该 PR 的欧氏空降与障碍物实验。新弹道与 #47 的 6 项专项测试全部通过。两版各 80 场，所有组未结算和速降漏狼均为 0。

| 方案 | 原弹道胜场 / 累计漏狼 | 新弹道胜场 / 累计漏狼 |
| --- | --- | --- |
| 基线 | 0 / 16 | 0 / 19 |
| 仅转生倍率 | 0 / 16 | 0 / 19 |
| 仅燃烧 | 0 / 17 | 2 / 15 |
| 燃烧和封塔 | 0 / 18 | 0 / 19 |
| 燃烧、封塔和转生倍率 | 0 / 18 | 0 / 19 |

以上差异说明诊断对弹道版本敏感。每组只有 16 场，无法验证原版技能组合或难度倍率。本次未将 #47 的实验代码写入正式引擎。

## 复现与边界

```powershell
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method updateDir
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method sourceSubPos
node defense-planner/scripts/flash-combat-evidence.cjs --class Tower --method fire
node --test defense-planner/tests/flash*.test.cjs defense-planner/tests/battle-trace.test.cjs
npm --prefix defense-planner test
```

已追到 Wave.getNearestMonster 169–264、390–502 和 Monster.distance 24–69。后者在求长度后、扣除三分之一狼宽后各做一次整数转换。本节早期实验仍用浮点坐标。当前弹道的取整顺序见文首。负射程穿透、完整命中列表与枚举顺序、溅射资格、闪电和转生引用仍需单独对照。没有运行原版客户端实战，文中的数值为 JS 回归样本。


## 早期实验中的直接碰撞距离边界

基线 main 135ba968fcdb38c75b3cad995dc623d2b907d046。重新通过 GitHub 读取原始 SWF blob 57e450e8a43452a430748296d014f379f2345258（969585 字节），以现有 AVM2 解析器和隔离 V8 的二进制/DEFLATE 适配器解析，验证 CWS 解压长度、Adler-32、424 个 SWF 标签及 413 个 DoABC；本轮未独立计算 SHA-256，未执行原版客户端。

* Monster.distance 45–63：Point.length 转 int，减 monsterData.width/3，再转 int。不能用浮点距离减浮点半径直接比较。AS3 int 在本地图数值范围内向零截断。
* Wave.getNearestMonster 390–502：仅在距离严格小于当前最佳且严格大于最小距离时替换目标；最后距离大于最大距离才返回 null。因此最大距离包含等号、同距保留首个枚举对象。
* Bullet.checkHit 208–249：正射程弹丸将 bulletData.radii、height、m_hitList、int.MIN_VALUE、attackType 传入 getNearestMonster。
* Wave.getNearestMonsterList 359–515：最大距离和最小距离均为严格比较。Bullet.checkAoe 141–161 则调用不同的 getMonsterList，传入 subPos、radii、height、true，不能直接套用 getNearestMonsterList 的边界。

该阶段只修改普通弹及炮弹直接碰撞的距离计算与比较单位。把现有浮点格坐标的中心距离换为千分格，依次做两次截断；项目已有 projectileRadius 来源为整数 radii / 1000，因此用 round 恢复整数配置，避免二进制浮点误差。保留现有碰撞资格、塔索敌、溅射、负射程穿透、坐标轨迹及单位枚举顺序，未假定这些机制已经与原版等价。现有 activeWolves 顺序只保证模型内首个等距对象保留，并非已证明原版 aliveList 顺序一致。

隔离 V8 执行修改后的 battle.js 和当前 data.js：原有 13 项弹丸生命周期测试均通过（使用同步断言/测试适配器，非原生 Node 测试运行器）。新增四个边界输入对照：旧浮点模型均在弹龄 2 命中，新模型 y=1.0005、1.0008 时在弹龄 1 命中，y=1.0012、1.0015 时仍在弹龄 2 命中。新增两项字节码证据测试，原生 SWF 哈希和完整 Node CI、正式玩家阵回归及同机性能仍待验证；不降低原验收门槛。本节数值仅适用于当时的浮点轨迹。当前边界回归保留全部四个输入，并补充横向塔坐标为 0、纵坐标为 0.998 和 0.999 的两个用例，分别在弹龄 1 和 2 命中。

复现：

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method distance
node defense-planner/scripts/flash-combat-evidence.cjs --class Wave --method getNearestMonster
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method checkHit
node --test defense-planner/tests/flash-projectile-lifecycle.test.cjs defense-planner/tests/flash-combat-evidence.test.cjs
```

### #51 原生 CI 差异与固定样本复核

初始提交 8bc92e4，CI #178 Linux 完整回归 241 通过、6 失败；Windows 分片复现相同六个失败。新增字节码和弹丸专项测试通过。失败是旧的固定模型输出断言，尚不能据此判断原版精度。用相同仓库数据、同样本与种子的隔离 V8 对照 main 135ba96 和 #51：

| 样本 | main 漏狼 / 漏血 | #51 漏狼 / 漏血 |
| --- | --- | --- |
| 熔炉随机 3 | 8 / 782132 | 9 / 753928 |
| 熔炉随机 0 | 4 / 1029086 | 5 / 1169407 |
| 熔炉随机 7 | 3 / 996577 | 5 / 122186 |
| 香树关底 0 | 2 / 223823 | 3 / 501369 |

全部自然结算，pending=0。熔炉随机 3 的盗墓老大仍直接漏出（1396 帧，121663 HP）；随机 0 的转生链仍在 1203/1330/1330/1492 帧，子狼 967599 初始 HP、75811 伤害、891788 漏血；随机 7 的盗墓老大改为 1736 帧直接漏出（215022 初始 HP、203992 伤害、11030 漏血），不是转生。保留该种子直接漏出断言，并追加随机 9（992513336）转生链，1356/1485/1485/1570 帧、967599 初始 HP、50037 伤害、917562 漏血，确保两条转生测试仍存在。香树武生狼 200000+300000-404651=95349，新增漏出的 BOSS 为 ybklr_AX；保持血量收支和事件链断言。呼噜噜全阵 32/62/8、去冰 32/49/8、去黄 0/0/0，样本量不变、未结算均为 0，保留消融对照。卡西 21502 银起始阵为 504/512、127/128、64/64；E6 无宝石七级散弹塔 21982 银候选实测为 511/512、128/128、64/64，pending=0。它是可行性见证，不写死进求解器；精调自动搜索的隔离执行超时，继续保留原 511/128/64 门槛及预算、路线、样本量、无未结算断言，由新 CI 验证。以上是 JS 固定样本结果，不是原版通关结果。
