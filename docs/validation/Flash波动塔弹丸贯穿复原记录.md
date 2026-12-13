# Flash 波动塔弹丸生命周期与贯穿命中

基线 main 51c89fd5f797c08a972468db0bf5689d390070d0。读取原版 MainClass.swf Git blob 57e450e8a43452a430748296d014f379f2345258（969585 字节），CWS 解压长度及 Adler-32、424 个标签、413 个 ABC 均通过；本次未独立计算 SHA-256。使用仓库现有 AVM2 解析器复核下列方法。偏移均为方法体内字节偏移。

| 原版证据 | 实现 |
| --- | --- |
| Tower.fire 591–793 | 负射程分支直接写塔心、方向与原始弹速、初始化命中列表，跳过正射程 initBullet 和 sourceSubPos。因此不使用 0.35 格偏移。 |
| Bullet.fall 63–189 | 每帧移动前，距塔心严格大于 (abs(range)-0.5)×1000 时返回 0；非发射塔所在格且 GameMap.canWalk 为假也返回 0，否则直接返回高度，不进行正射程落体。 |
| Bullet.stepMove 22–99、437–503 | 弹龄增加，先 fall，再 move，再一次 checkHit；没有线段扫掠，越过射程或进入障碍格的当帧仍执行碰撞，下帧才结束。 |
| Bullet.checkHit 144–204、253–353 | 负射程传入当前位置、bulletData.radii、MIN_VALUE 高度、m_hitList、MIN_VALUE 最小距离、attackType、true；单次查询一个最近怪物，hitMonster 后检查贯穿数，未达上限直接 return。 |
| Wave.getNearestMonster 169–264、390–502；Monster.isInvincible 17–117 | 排除死亡、瞬移、无敌格，true 忽略隐身；MIN_VALUE 跳过高度检查；地面攻击排除飞行。使用两次截断的中心至体边距离、最大值含等号、等距保留第一个。 |
| Bullet.hitMonster 40–80、255–271；Monster.hit 184–194 | 命中列表排除重复，负射程把 ignoreHide 传入实际伤害资格判断，命中后追加对象。 |

本 PR 只改负射程弹丸，不合并尚未合并的波动塔索敌/连击 PR。保留现有 JS 怪物枚举顺序、坐标格映射、地面/飞行分类、贯穿数配置、静态/动态伤害结算和不同弹种处理顺序；它们尚未证明与 Flash 完全一致。障碍物检查复用已有 canWalk（含固定障碍物），不使用预计算索敌 lane 长度限制弹丸。traceProjectiles 支持波动弹逐帧状态及关联命中，正常路径不需要事件追踪。当前模型还没有独立瞬移免疫标志的完整校准。

新增 7 项受控仿真回归，实际 GitHub 源码与数据的隔离 V8 同步断言适配器执行 7/7 通过，逐项核对追踪和非追踪完整结果；另新增 2 项原版字节码断言（待原生 Node CI）。未运行原版 Flash 客户端、Windows 原生全量测试、81 份玩家阵或同机性能对照；未改固定样本期望值或降低验收门槛。此修复会改变旧求解器输出，若 CI 固定样本变化应单独核对事件链，不为通过测试而调整游戏参数。

复现：`node --test defense-planner/tests/flash-wave-projectile.test.cjs defense-planner/tests/flash-combat-evidence.test.cjs`。
