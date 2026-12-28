# Flash 火山与转生机制复原记录

> 正式引擎已按原版构造路径修正转生体生命倍率，按全局状态帧结算转生，并在地形图上处理飞行转地面的挤位。火山主动效果仍仅用于隔离实验。详见[烈焰熔炉 144w 校准](烈焰熔炉144w校准.md)。下文保留当时基线与实验记录。

## 范围
原版 SWF blob 57e450e8a43452a430748296d014f379f2345258，沿用 #46 已验证的字节码检查器。本轮重新读取实际归档，通过隔离 JS 解压适配器验证 CWS 长度及 Adler-32、413 个 DoABC。原生 SHA-256 和回归由 CI 验证；未运行原版战斗。实验基线为 main 206ad175c045d75f106a758845386b709cdfa2b0 的战斗代码，叠加 #46 的诊断几何与假定障碍物。#44/#45 尚未合并，未重复其持续伤害与调度修复。所有偏移为方法体字节偏移。

## 火山、反应炉、核电厂
Barrier.checkFire (1522 字节) 先扣除 buildingData.rate，冷却 <=0 后按 kindId 分支：
- KIND_VOLCANIC（266–557）：getNearestMonsterList(subPos,range)；对每只狼取 min(hpMax*value[0],value[1])，平方后构造 BurnColdStatus，再加 MonsterStatus(STATUS_DARK,2)。getNearestTowerList 后写 TowerStatus(STATUS_CLOUD,value[2])。不直接调用 injured。
- KIND_REACTOR（561–955）：写 STATUS_SLOW(value[0],value[1])、负冰火状态 -value[2]，lastSpeed=0，可选直接 injured(value[3])；对塔写 STATUS_COLD(value[4])，BarrierData.$COLDSPEED=value[5]。本轮未模拟。
- KIND_POWERPLANT（959–1225）：正 value[0] 直接 injured，对塔写 STATUS_SPEED_UP(value[1],value[2])。本轮未模拟。
- 结束时冷却重置 COOLDOWN_NUM (1514–1516)。BaseBuilding.cinit (9、24、43、44)：100000/40=2500；BuildingData 构造 277–283 round(rate*10)。小火山 rate=1.5 -> 167帧(6.68秒)，大火山 rate=1 -> 250帧(10秒)。GameMap.startFight 823 刷新 Barrier CD。原版逻辑帧编号与本模型首帧仍可能相差一帧。
- 状态构造参数为 statusTime（秒）和 statusValue，BurnColdStatus 为永久状态并随冰火相位衰减。BaseUnit.STATUS_TIME=.2；statusDecay 1509–1520 每次扣 .2。BaseUnit.addStatus 647–681 冰火叠加，云/暗状态取时间最大值。BaseUnit.autoFilter 82–116 使用 darkFilter/darkGlow；已扫描的 STATUS_DARK 其他引用为显示逻辑和状态施加，未发现控制或减防证据，不将其当致盲、沉默或眩晕。
- BaseUnit.addStatus 263 对 STATUS_CLOUD 调 Tower.rest；rest 清 STATUS_READY 和 castEvent；Tower.checkFire 150–155 在未 ready 时直接返回，冷却冻结。BaseUnit.removeStatus 712 调 ready。
- Wave.getNearestMonsterList 默认 [-2147483648,-2147483648,"3",false]，不限定高度和空地类型；isInvincible(false) 排除死亡、传送、无敌地形和隐身。距离 Monster.distance 先整数化中心距离再减 width/3 转 int，严格 < range；Tower.distance 类似减 350 (TOWER_WIDTH/2)。getNearestTowerList 173 同样严格 < range。

## 转生
Monster.dead 785–788 使用 ReincarnateSkill.REINCARNATE_TIME=5，构造转生状态；BaseUnit.removeStatus 681 到期调用 startReincarnate。startReincarnate 248–258 只向 Monster 构造传 ID 和父级 level；其默认参数 [1,1,0,null,null]，第三参数 hpRate 默认1（构造 165–166）。refreshLevel 14–53 的成长多项式再乘 hpRate 和地图 unkennelSoloDifficulty。当前模型 spawnNear 继承父 multiplier；在本轮样本中用 waveHP 近似原版单口倍率，不能从该公式推断所有服务端难度规则。转生子单位 index=父index+i，沿当前方向的横向偏移调用 getShiftSubPos，MirrorSkill.DEFAULT_DISTANCE=750。父能飞且子不能飞时 initMonsterSkills 后 jostle；jostle 31 获取最近子坐标，若无合法点则 injured(hp)，否则向目标位置添加 shift 事件，时间=位移长度/1000。原版 initMonster 初始化 hp=hpMax 和 startMove；当前 pathFromPoint 是格级近似，未实现持续挤出和原版 A*，不能因调整倍率就称转生复原。

## 隔离实验
`node defense-planner/scripts/furnace-volcano-diagnostic.ts --samples 16`

固定 #46 联合方案、同一16个正式随机BOSS波（10天空萝莉、6盗墓老大）。每组仅追加表中机制，共80次。障碍物中心为已推定3个矩形的中心；火山周期从模型 frame=0 开始计，严格距离使用整数截断近似；按现有仿真冰火结算，封塔暂停冷却并取消 extraShots，固定帧期限而非完整原版状态调度；未模拟传送中的免疫、连续坐标/移动、STATUS_DARK的表现或原版塔就绪动画。未改正式引擎，也未加入 #44/#45。火山实例注册仍缺直接地图文件证据。

| 方案 | 零漏/16 | 累计漏 | BOSS漏 | 天空萝莉漏出血量合计 | 盗墓老大漏出血量合计 | 燃烧施加 | 封塔施加 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线 | 0 | 16 | 16 | 8542673 | 3414604 | 0 | 0 |
| 仅转生倍率 | 0 | 16 | 16 | 7671833 | 3414604 | 0 | 0 |
| 仅燃烧 | 1 | 16 | 15 | 7004619 | 3294201 | 510 | 0 |
| 燃烧+封塔 | 0 | 19 | 16 | 7901564 | 3072366 | 511 | 758 |
| 燃烧+封塔+转生倍率 | 0 | 19 | 16 | 7030724 | 3072366 | 511 | 758 |

全部 pending=0，每组92只初始速降狼均未漏出。基线10只转生初始HP 967599–1257879，倍率诊断均967599。仅燃烧组漏9只天空萝莉、6盗墓老大、1山贼狼；联合封塔组漏10天空萝莉、6盗墓老大、3山贼狼。燃烧和封塔共同作用并不保证提升胜率；剩余BOSS问题需独立验证 jostle、动态路径、隐身、击退、弹道和伤害。以上是实际隔离运行，不是原版运行、全量正式复测或正式稳定率。脚本保持严格源代码标记，拒绝不匹配的引擎版本。

## #44 合并后的基线复核

主分支 `50218c85714bf111e4994506a1fb8cf8234f2a0f`。五组各16个随机BOSS波全部重新运行（80战，隔离 V8），零漏数、累计漏、BOSS漏、燃烧/封塔施加次数、转生初始HP和速降漏数与原表一致，全部 pending=0。因持续伤害取整改动，漏出血量有微小差异，以下为新基线结果，旧表保留为历史对照。

| 方案 | 天空萝莉漏出HP合计 | 盗墓老大漏出HP合计 |
| --- | ---: | ---: |
| 基线 | 8542673 | 3414604 |
| 仅转生倍率 | 7671833 | 3414604 |
| 仅燃烧 | 7004441 | 3294020 |
| 燃烧+封塔 | 7901420 | 3072182 |
| 燃烧+封塔+转生倍率 | 7030580 | 3072182 |

保持原实验限制，#45 未纳入。未执行正式全量玩家阵复测；原生完整 CI 待确认。同步 #46 分支仅保留本 PR 独立差异，不覆盖主分支生产修改。

## #45、#46 合并后的基线复核

主分支 `98b4ce71b83fdef66acf1f391674bfd9f5bff644`（#46 已 squash 合并，包含 #45 逐狼调度修复）。同步提交 `0cf4ff8fe8c3f15b74752e27f201efb2cb32be38` 保留本 PR 五个独立变更路径，未覆盖主分支有效修改。读取该提交实际脚本、战斗、采样器、数据、配置及阵容，以最小 fs/path/vm 适配器在隔离 V8 复跑原脚本，五组各16场随机BOSS，共80战，种子、阵容、样本数及诊断机制不变。

| 方案 | 零漏/16 | 累计漏 | BOSS漏 | 天空萝莉漏出HP合计 | 盗墓老大漏出HP合计 | 燃烧施加 | 封塔施加 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线 | 0 | 16 | 16 | 8215625 | 3751847 | 0 | 0 |
| 仅转生倍率 | 0 | 16 | 16 | 7344785 | 3751847 | 0 | 0 |
| 仅燃烧 | 0 | 17 | 16 | 7941594 | 3333219 | 520 | 0 |
| 燃烧+封塔 | 0 | 18 | 16 | 7277701 | 3468000 | 514 | 750 |
| 燃烧+封塔+转生倍率 | 0 | 18 | 16 | 6409661 | 3468000 | 514 | 750 |

全部 pending=0，每组92只初始速降狼均未漏出，落点兜底0次。基线及未调整倍率组10只转生初始HP 967599–1257879；调整倍率组均967599。仅燃烧组额外漏1只山贼狼，含封塔两组各额外漏2只；所有组仍漏10天空萝莉、6盗墓老大。与 #44 基线相比，仅燃烧零漏从1/16变0/16，联合封塔累计漏从19变18；BOSS剩余HP与状态施加次数改变。联合空降/障碍基线仍与 #46 最新随机BOSS实验的16漏、16 BOSS漏、0速降漏一致。转生倍率调整降低天空萝莉漏出血量，但未改善通关数；不可据此确立原版难度倍率。所有组首个正式样本仍1漏、1 BOSS漏、0 pending、0速降漏，已有诊断回归的相关断言无需降级。历史结果保留；本轮不是原生 Node 或原版游戏验证，不属于正式稳定性验收。原版地图实例、连续位置、A*、状态期限与实际运行仍未验证。完整原生 PR CI 待确认。

## Windows CI 换行符兼容修复

原生 CI 48931737204 的 Windows 3/4 分片在跨行 `fireTowers(frame); / moveBullets(frame);` 严格标记处失败（35/36 通过）。对实际引擎源码只改变 LF/CRLF，旧插桩在 CRLF 下复现同一错误。修复仅在火山插桩入口将 CRLF 转为 LF，不修改磁盘文件、引擎、随机采样或严格唯一匹配要求。新增实际引擎源码 LF/CRLF 插桩一致性、标记缺失和重复拒绝回归。隔离 V8 复跑旧 LF、新 LF、新 CRLF 各80战（240战），完整结果逐字段一致，与上表汇总一致。尚待新提交原生 CI；不是原版游戏验证。
