# Flash 波动塔索敌与连击复原记录

基线 main `34b4149f237c9cd86f56fcfccfbaa618112c74cc`。实际读取原版 MainClass.swf，969585 字节、424 标签、413 ABC，解压长度与 Adler-32 校验通过；本轮未独立重算 SHA-256。

| 字节码 | 机制 |
| --- | --- |
| Tower.checkFire 1329–1372 | 负射程走 Wave.getNearestGridMonster(pos, attackType, range, null, true)，允许隐藏狼 |
| Wave.getNearestGridMonster 158–215 / 248–452 | abs(range)、四方向可通行半径、isInvincible(allowHide) 与攻击类型 |
| Wave.getNearestGridMonster 490–911 / closure method 29 | 仅同行同列（也允许同格），按 Manhattan 整数格距、严格小于各方向半径 |
| Wave.getNearestGridMonster 914–954 | 严格小于最近距离才替换，平局保留先枚举对象 |
| GameMap.getDirRadiiList 76–147（其余方向同构） | 从1开始扫描 canWalk，停止于阻挡格或严格上限 |
| Monster.isInternally 158–350 / GameMap.checkThrough 53–151 | 保持旧目标按同格/同行列、格距严格小于 abs(range)，只检查中间格可走 |
| Tower.fire 591–793 | 负射程 getDir 使用 tower.target 而非函数传入目标；方向 -1 直接返回，不重置冷却；成功弹丸从塔 subPos 发出 |
| Tower.getDir 61–165 | 同行或同列选方向；同格和对角返回 -1 |
| Tower.checkFire 1436–1569 / castComboAttack 31–111 | 普通攻击后概率检查，连击回调两帧间隔；回调仍调用同一 fire |
| Tower.fire 1329–1336 | 成功 fire 重置整数冷却；当前 main 已包含 #75 的整数剩余计数。负射程方向无效时不重置；两帧连击回调使用当前 target，并在回调帧推进普通冷却 |

本次不再将弹丸半径作为索敌宽度。使用当前坐标映射格子与现有通行半径（prepare 中负射程 -6 被统一除1000保存为 -.006，格数计算恢复为6）。保留合法旧目标，重选时严格格距，允许隐藏的地面狼；同格允许成为目标但无方向时不出弹。负射程连击按原版 0.08s 调度为两帧回调，回调使用当前 tower.target，不重新进行普通目标资格判断；方向无效不发射且不重置冷却。乌云取消未执行连击并暂停普通冷却扣减。普通开火后仍按原版顺序检查连击概率。当前对象插入顺序仍近似原版 aliveList。

弹丸生命周期已与本记录联合实现：负射程弹从塔心发射，逐帧先检查当前格/射程、再移动、最后只查询一次最近目标；不做扫掠碰撞，也不在同帧连续命中多个对象。贯穿命中列表按对象去重，达到上限立即结束。地面攻击资格按 `wolf.flying` 排除真正飞行狼，不能使用同时涵盖下降状态的 `wolf.airborne`。具体弹丸规则见 [Flash 波动塔弹丸贯穿复原记录](Flash波动塔弹丸贯穿复原记录.md)。格坐标映射、对象枚举顺序、瞬态传送免疫及原版客户端逐帧仍待验证。

新增8项模型测试与1项字节码测试。隔离环境执行实际源码、数据及同步断言：新增模型旧1/8、新8/8，原有正射程连击、索敌模型10/10。字节码断言待原生执行；原生 Windows Node24 全量、同版本确定性和81阵容正式复测尚未执行。
