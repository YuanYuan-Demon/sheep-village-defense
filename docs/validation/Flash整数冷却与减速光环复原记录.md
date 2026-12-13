# Flash 整数冷却与减速光环复原记录

基线 main `34b4149f237c9cd86f56fcfccfbaa618112c74cc`。从归档 MainClass.swf（969585 字节、424 标签、413 ABC）解压复核长度与 Adler-32，读取实际 ABC；本轮未重新独立计算 SHA-256。

| 证据 | 偏移 | 机制 |
| --- | --- | --- |
| BaseBuilding.cinit | 7–44 | RATE_TIME=100000，CHECK_RATE=40，COOLDOWN_NUM=2500 |
| Tower.rate | 97–202 | 宝石可替换基础速率，乘倍率后 round，再乘支援倍率 ceil |
| ChangeRateSkill.rateRate/rate | 16–43 / 16–26 | 参数0+参数1×技能等级+1；参数2为替换基础速率 |
| Tower.fire / checkFire | 1329–1336 / 363–576 | 开火重置整数计数，回调同帧扣减；优先 COLD、COLD_SLOWF、SPEED_UP、普通，计数≤0才允许索敌 |
| Monster.stepMove / startSlowf | 1290–1366 / 218–288 | 普通移动前尝试施加；Monster.distance≤技能范围且没有既有光环时赋值 1-resist |
| BaseUnit.statusDecay | 871–1113 | 每个已有塔状态检查 aliveList 的光环狼，Tower.distance≤范围即可保留；没有才移除，不重算强度 |
| MapTimer.action | 528–559 | 塔先 checkFire，后在5帧相位 statusDecay |

本次用每塔整数剩余计数替代 frame deadline；正式准备的炮塔每次射击重置2500，诊断用 cooldown 帧数显式覆盖仍可用。原有 phase 仅保留为初始延时。负射程塔使用同一整数冷却，原有额外射击1帧近似暂保留。乌云暂停回调与扣减。空闲冷却归零，不累积欠账。初次光环使用狼体宽/3的整数边缘，保留判定使用塔半宽350；同塔不覆盖或叠加强度，即使后来更强。移除在该塔开火后，不在当前帧抢先恢复。追踪增加 slowf-start/end。死亡待结算成员依当前 dying 队列近似 aliveList，下降/传送/死亡原版精细时序仍未完整复原。火山诊断封塔插桩改为跳过新 checkTowerFire，保持原诊断非正式属性。

例：炮塔攻速30，普通间隔84帧；固定40%减速有效扣减18，需139帧；固定1%减速扣减29.7，AS3 将扣减后的剩余量截断，因此正计数实际每帧减少30，不应先截断29.7。弱10%先到、强40%后到时，已施加的27有效速率保留，需93帧。

冷地/反应炉不冒充已完成：BarrierData.$COLDSPEED 初始1；Barrier.checkFire 829–864 读取反应炉 valueList[5]，现有 zhangai_fanyinglu 数据为0.5，尚缺实际地图实例和完整 STATUS_COLD/STATUS_SPEED_UP 生命周期。本次不凭空启用。原版整体枚举、初始相位、负射程额外射击和客户端录像校准仍待完成。

验证：隔离 V8 使用实际数据和同步断言，新模型6项旧1/6、新6/6，既有连击/乌云模型5/5；原搜索同强度光环的首三次射击及离开后20帧间隔保持通过。新增原版字节码回归1项待原生执行。未执行 Windows Node24 全量回归或81份阵容正式复测，不宣称准确性完成。历史精确战斗快照可能变化，须逐项控制变量复核而不是盲改预期。
