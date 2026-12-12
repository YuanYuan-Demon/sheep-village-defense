# 原版 Flash 地形通行规则复原

基线 main `41028b5`。直接读取归档 MainClass.swf（969585 bytes，CWS 解压长度及 Adler-32 校验通过，424 标签、413 ABC；隔离适配器未重算 SHA-256）。

## 字节码证据

| 原版方法 | 字节偏移 | 结论 |
|---|---|---|
| LandformData.canWalk / canFly | 32–458、538 | 两套白名单；60 LEVEL_POISON 均不在其中，21 LEVEL_INVINCIBLE 只在 canWalk |
| LandformData.canBuild | 28–143 | 60 仍可建，建造和通行是独立属性 |
| GameMap.canWalk | 34/68/85/102/119/134/142 | 地图内、地形可走、无塔/墙/Barrier，检查模式可查 tempLib；不检查狼占位或 Trap |
| GameMap.canFly | 27/61 | 地图内且地形可飞，不检查塔/墙/Barrier |
| GameMap.createFloorMap / createAirMap | 147 / 134 | 分别使用 canWalk(x,y,checkTemp) 与 canFly(x,y) |
| GameMap.canBuild | 61/78/95/112/129/144 | 原版还检查已占用、Trap、tempLib；本项目 canBuild 是编辑/布局位置资格，非游戏运行时建造命令 |
| OptimizeAStar.getArounds / checkPtWithinRange | 228/300/372/444；89–97 | 普通四邻居只检查图布尔值和 closed，不按传送带方向限制 |
| Monster.stepMove | 1967/1971/2003/2017/2027 | 非飞行狼移动后查询 isConveyer，再调用 startConveyer；不是单向 A* |
| GameMap.getDirRadiiList | 101/177/253/329 | 四向波动范围使用 canWalk，不能用 LandformData.canThrough 替代 |

## 修改

从 data/maps/terrain-types.json 生成 BattleData.terrainTypes，删除战斗内重复的三份硬编码集合，地面/飞行路线、图、空降有效地形、建造资格使用统一数据。B.canWalk 改为含建筑与显式 barrier 占用的实际地面判定，路线图复用同一 helper；B.canFly 只检查地形。波动塔范围由同一地面通行规则决定（原版 getDirRadiiList），原有距离换算保持不变。保留 canBuild 位置资格语义，因为已有建筑仍需通过编辑/候选合法性检查。未实现 tempLib、Trap 的运行时操作。传送带保留四邻居通行，实际 startConveyer 独立留待移动阶段。历史烈焰熔炉诊断只更新严格插桩标记，保持其仅改路线的实验语义，不把假设写入正式地图。

## 隔离复测

同一 V8 环境读取 main 及拟修改源码，45 张空图的 BFS 地/空完整路径一致（图中允许节点本身已有变化）。三份受影响真实玩家阵普通波样本0，修正前后静态与动态共12战，无 pending：

| 阵容 | 静态漏狼前/后 | 动态漏狼前/后 | 动态帧数前/后 |
|---|---:|---:|---:|
| 麦恩矿山46w |0/0|0/0|3225/3225|
| 拉瓦锡镇114w |0/0|0/1|2901/2902|
| 拉瓦锡镇66w |2/2|2/2|3876/3367|

三份静态完整结果相同；动态 114w 新漏 21495 HP，66w 漏血 346354→268436。不会因漏狼增加撤销已取证规则。仅机制样本，非稳定率验收。新增全地形矩阵、占用、动态无路、传送带图、波动范围及原版指令回归。原生 Windows/Linux 全量回归、真实 build-data 再生成、受影响阵容扩大样本仍待执行。生成 data.js 的修改仅追加与 generator 同序列化的 terrainTypes，尚未原生重跑生成器。
