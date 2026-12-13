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
| Tower.fire 1329–1336 | 成功 fire 重置整数冷却；本 PR 仍用当前主分支 deadline 近似，联合 #75 时改用整数剩余 |

本次不再将弹丸半径作为索敌宽度。使用当前坐标映射格子与现有通行半径（prepare 中负射程 -6 被统一除1000保存为 -.006，格数计算恢复为6）。保留合法旧目标，重选时严格格距，允许隐藏的地面狼（isFly 非下降高度）；同格允许成为目标但无方向时不出弹。回调依原版使用当前 target 的格方向，未成功 fire 不重置冷却，不重复普通资格检查。乌云暂停普通冷却并取消连击，使用既有正射程回调调度。保留原版普通 fire 调用后连击概率检查顺序。当前插入顺序仍近似原版 aliveList。

边界限制：暂保留旧 projectile lane 长度、起始 travel=.35、扫掠碰撞、多目标同帧命中、高度与隐藏资格；这些不属于本次索敌修复。原版负射程 Bullet.checkHit 144–204 调 getNearestMonster（允许隐藏、忽略高度），Tower.fire 682–688 从塔中心出弹，需另行取证 move/fall/clear 与贯穿命中上限后再校准，不能宣称整套波动塔弹丸已复原。手动集火及嘲讽优先级沿用现有模型；原版格坐标的地图边界、传送和手工地图出界近似仍需核对。与未合并 #75、#76 存在相同模块变更，须联合验证，不直接覆盖。

新增8项模型测试与1项字节码测试。隔离环境执行实际源码、数据及同步断言：新增模型旧1/8、新8/8，原有正射程连击、索敌模型10/10。字节码断言待原生执行；原生 Windows Node24 全量、同版本确定性和81阵容正式复测尚未执行。
