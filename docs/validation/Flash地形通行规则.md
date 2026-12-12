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

## 传送带运行时移动

原版 `Monster.startConveyer` 45/56/61/72：默认 10 子格，GlobalData.$_conveyer_speed > 0 时覆盖。InitLoad.re_selectSysInfo 181/184/187 从 system_simple.conveyer_speed 读取。固定子模块 180693b 的 sys_config.json 实际值为 12，接入数据生成器（未原生重生成）。

Monster.stepMove 1936/1947 传送成功直接返回；1958 正常移动后 1967/1971 排除飞行，2003/2027 触发传送带。startConveyer 104 转换下一路径点到子格；右/左/上/下分别在 154/168、211/233、276/298、341/355 判断方向和严格距离，只有轴向有符号差距满足 0 < gap < speed 才在 178/243/308/365 先 shiftPathPoint，再以固定 speed 移动对应坐标（192/257/322/379），不检查另一轴，也不持续施加额外速度。

动态模式正常移动后接入该行为，使用原有连续格坐标（12 子格=.012 格），逐点归还 charm，记录 conveyer 事件。普通传送、闪烁、飞行及逆向不触发。不修改 A* 四邻居或静态战斗基线。原版整数子格量化、特殊状态下完整 stepMove 顺序及相等边界的跨运行时浮点行为仍需后续还原。无可用下一节点时防御性返回，未声称原版异常行为一致。

合成四方向各 1 地面+1 飞行：地面第53帧在距节点约9.33子格时归还并额外移动12子格，飞行第68帧正常归还，无重复归还、全部结算；逆向未触发。新增两条动态回归和一条原版字节码回归，原生验收待执行。

### 传送带修正后的代表性复测（e0ec6cd）

实际提交在隔离 V8 适配器执行地形5、动态寻路22、障碍3，共30/30通过。4张传送带地图分别取普通/随机 BOSS/关底 BOSS 各首样本，同一输入对比 a6f5f78 与 e0ec6cd 的静态和动态，共48战；静态完整结果12/12一致，动态漏狼/帧数/pending 12/12一致，全部结算，未出现 conveyer 事件。

| 阵容 | 普通漏 | 随机BOSS漏（总漏狼） | 关底总漏 | 普通前16波 conveyer 次数 | 普通前16波传送带节点归还数（含飞行） |
|---|---:|---:|---:|---:|---:|
| 克勒蒙村234w |0|0|0|0|935|
| 佛里特镇69w |1|1|1|0|1282|
| 泰威尔镇92w |2|1|1|0|780|
| 香树镇914w |4|4|2|0|555|

扩大为普通前16固定样本/图（64战）均结算、无 conveyer 事件。对其中前4样本/图额外插桩只记录触发判断，不改变物理，观察到四图分别 14812、16019、10717、8834 次地面传送带检查，合计50382次轴向有符号差距均为负，故按原版严格条件不触发。此结果不能证明其他布局或原版所有传送带都不生效；合成同向/逆向测试专门覆盖了该分支。未根据真实阵容结果强制加速或减速。新增字节码断言尚未原生执行，完整构建、双 Node 确定性与全量回归仍待验收。

## MAP_CHECK 共享代价表重置

直接复核 GameMap.getPathPos 141/142/259 创建含临时占用检查的 floorMap；275/279 替换 OptimizeAStar 单例的 costMap；300 复用 teleportLib；477/480 通过临时 Monster 执行 MAP_CHECK。Monster.setPath 59/62 跳过检查路径扣款；现存怪物路径未被清理。Monster.shiftPathPoint 43/63/82 与 clearPath 92/112/131 都访问单例的当前 costMap，因此重置前的路径节点在之后仍按 charm 归还，可能产生原版负代价残留。

动态空降兜底不再使用与真实战斗隔离的空表，改为 resetCosts 保留路径所有权、仅清空当前费用。单独记录最后一次重置时旧路径未来归还的净值；波末必须无路径所有者，且实际残值与该净值完全相等，不能用直接清空掩盖记账缺陷。保留现有极端 int 溢出保护（尚未复现 AS3 溢出）。新增 path-cost-reset/residual 诊断事件。旧 checkOnly 通用预览保持无副作用；仅有明确原版调用证据的空降 getPathPos 执行此重置。固定布局暂无 tempLib，MAP_CHECK 仍采用实际地面图。原版单例传送规则后续生命周期及战中临时建筑仍待核对。

三狼固定直线用例，第二只空降触发兜底：规划代价从 300/210/325 修正为 300/200/310；原有路径完整保留，三狼都正常结算，波末 B1/C1/D1 各 -5；下一波重新初始化。新增双重置、地空共享、原版指令和战斗回归。

## 胆怯回退及 MAP_CHECK 传送规则

全局扫描含 teleportRule 的原版 ABC，发现战斗规则写入点为 GameMap.startFight 909/912 和 OptimizeAStar.setMap(MAP_CHECK) 162/164；普通 FLOOR/AIR 不恢复，Teleport.nextEndPos 34 读取单例当前值。故 MAP_CHECK 后本波沿用 FOLLOWED，原有传送缓存不因此刷新。

Monster.returnMove(false) 340 读取平滑 speed，804 popReachedPathPoint 将已走节点插回 path（24 pop/54 unshift），没有访问 costMap；状态结束可直接继续原路径，历史耗尽 839 giveWay(false) 移除胆怯再 startMove。动态地形地图保留 reached 历史（周期 findPath 不清），回退节点插回不扣 charm，随后归还产生原版残差；波末所有权和残差仍严格核对。手工虚拟棋盘沿用旧退回逻辑。反向传送暂保留有界重寻路近似，未宣称完整还原。

固定恐惧用例：B1 在54帧正常归还，77帧插回，92帧再次归还，状态结束无重寻路，波末仅 B1:-5 合法残差。新增 MAP_CHECK 后随机转轮转回归、原版断言及账本组合测试。修正此前测试直接比较 trace 对象漏掉 sequence 的断言错误（不降低语义约束）。

## 完整传送与反向传送指令复核（纠正 #63 的默认出口时序）

Monster.stepMove 1936 checkTeleport 在 checkMove 前执行；checkTeleport 55 按当前取整格找入口，229 判断首节点距离严格小于速度，246 teleport，255 shiftPathPoint。原版 Monster.teleport 71 只改位置；地图规则为 DEFAULT 时 311 跳过全部路径修改。因此 255 归还的是仍在 path[0] 的入口，出口由下一移动帧 checkMove 归还，而不是当帧归还。此前 #63 对 246/255 的解释有误，本次纠正，固定双狼 99/100 帧分别还入口/出口，第二狼代价回到515（不是510）。

非 DEFAULT 读取 GameMapData.teleportRule（不是 MAP_CHECK 修改后的 A* 单例规则），先 push 原位置到 reachedPath，336 有扣款地插入实际出口以锚定 findPath，345 清旧路重算，再355有扣款插入实际出口，调用方 shift 归还。unshiftPathPoint 65 subtract/79 unshift 与 popReachedPathPoint 无扣款区分。动态按真实前置检查和临时节点顺序执行；普通 checkMove 不人为增加跨点传送判断。原版 startMove 30 push 当前格，不清历史，重寻路只保留历史。returnMove 724 反向传送后 733 popReachedPathPoint，默认反向样本 F1/C1 在151/152回插，不穿越中间黑洞，波末两格各-5。非默认反向也执行同一临时插入逻辑；极端无路异常仍用未结算表示。先前文档关于反向传送近似、默认同帧出口归还的描述以本节为准。

## 落地重寻路、飞转地挤位和击退叠加

Monster.stepMove 852/859/868 落地将 height 归零，jostle 后 startMove，同帧继续 checkShift/正常移动；startReincarnate 341/361/373 飞行父体转生非飞行子体时执行 jostle。jostle 使用 getNearestSubPos（最近合法地面子格、排除入口传送），失败调用 injured(hp)，位移时长为距离子格/1000 秒，MapTimer.secondToFrame 返回 int。addShiftEvent 累加位移、取较长剩余时长；checkShift 当前 canAirborne 时将每帧位移经 int gridToVector 再取合法点，非法格直接位移，结束 startMove；getShiftSubPos 依据实际 isFly（height>0）而非飞行技能。动态地形地图接线，静态保持不变。飞行转生子体不再瞬移到合法格，保留原位置后逐帧挤出；暂用现有 A* 对不可通行起点返回无路，原版 A* 起点例外和全子格 int 精度仍需处理。无证据的初始空降兜底失败仍保留未结算，不假造落点。更新火山诊断严格源标记。

合成飞行父体在 B1 障碍上死亡，转生时子体保留原位置，13 帧挤向 C1 边缘后寻路，完整结算（1漏、0 pending、父体正常死亡）。落地重新预订及击退 int 方向分量回归更新。
