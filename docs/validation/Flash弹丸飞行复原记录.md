# 原版 Flash 弹丸飞行复原记录

## 取证与范围

基线为 PR #48 同步主分支后的 5b49666a5343ffa0a0ce6439df281f4f35625a0b。原版 archive/flash-original/MainClass.swf，Git blob 57e450e8a43452a430748296d014f379f2345258。实际读取 969585 字节归档，解析 424 个 SWF 标签与 413 个 ABC 标签；使用仓库取证脚本及隔离 JS 二进制/解压适配器，未在本环境独立计算 SHA256、未运行 Flash 客户端。原生取证测试仍独立校验归档 SHA256。

| 原版方法 | 字节码证据（方法体内部偏移） |
| --- | --- |
| Bullet 构造函数 | 35–37：isAlive=true |
| Bullet.initBullet | 48–55：初始导引；77–80：aliveStep=0 |
| Bullet.stepMove（508 字节） | 22–35 递增 aliveStep；44–99 先 fall，落地时 checkAoe、无命中时 miss、clear 并返回；360–433 导引加速与 updateDir；437–441 移动；499–503 checkHit |
| Bullet.fall（376 字节） | 63–189 负射程特有规则；197–232 超出正射程增加向下加速度；237–276 aliveStep>50 且 !isAlive 增加 -7；281–328 叠加 fallAccSpeed、更新高度、负高度归零；337–366 高于 MAX_HEIGHT 则高度封顶、heightSpeed=0 |
| Bullet.updateDir（519 字节） | 108–159 ratio>=1 直接瞄准；166–169 ratio=0 跳过导引；190–228 其余导引情形若目标 HP<=0 且 range<int.MAX_VALUE 则 isAlive=false；233–393 跨角度边界插值；398–478 aliveStep>50 时修正高度及垂直速度，比例使用 guideRatio |
| Bullet.checkHit（642 字节） | 49–57 !isAlive 直接返回；144–249 按射程类型选择带高度条件的 getNearestMonster；262–278 直接命中再 checkAoe；随后检查贯穿/弹跳 |
| Bullet.checkAoe（236 字节） | 54–86 AOE 技能条件；141–210 根据半径、高度及 true 参数取得目标列表，再以技能倍率 hitMonster |
| Tower.fire | 1057–1120 初始高度速度使用抛物线估算并限制为不大于 -fallAccSpeed*50 |
| Monster.focusHeight（27 字节） | 10–26 使用 monsterData.height/2 + height |

Bullet.MAX_HEIGHT=5000，MAX_LIFE_FRAME=50，BulletData.FALL_ACC_SPEED_THRESHOLD=-7。BaseUnit.height、Bullet.heightSpeed、speed、range 为 int，当前模型仍使用浮点格坐标和速度，暂未复原每次属性赋值的整数转换。

## 本轮实现边界

仅修改普通正射程弹丸。初始垂直速度封顶，fall 阶段限制高度到 [0,5] 格，落地先于水平移动与碰撞。50 帧是原版条件性加速度与导引高度修正的阈值，不是无条件寿命。默认不再以 50/100 帧强删；显式炮弹 cannonLifetime 参数保留旧诊断覆盖，不作为原版规则。导引目标死亡时标记失活并禁止直接碰撞；使用原配置 guideRatio，超过 50 帧才应用高度修正。失活且没有当前模型 AOE 效果的非炮塔弹丸立即从仿真队列删除，记录 projectile-inactive，不假装已经落地。这是求解器跳过无战斗效果视觉轨迹的优化，非原版显示行为。隔离实验确认持续追踪尸体可导致失活弹长期在空中徘徊；当前非炮塔失活弹无后续战斗影响。保留现有炮塔 AOE 分支、波动塔独立穿透实现、碰撞筛选、塔索敌、同帧弹丸遍历顺序、速度/位置浮点近似及全波安全上限。未复原全部原版 AOE、技能与整数坐标行为，不得宣称完整弹丸等价。

## 回归与风险

5 项新增弹丸模型测试修复前 1/5、修复后 5/5，均隔离 JS；另加实际归档的原生字节码指令断言，尚待 CI。固定受控样例：普通弹第 79 次飞行检查自然落地；炮弹高度封顶样例第 42 次检查落地；导引弹第 64 次检查命中；同帧目标死亡使导引弹失活且不伤及后续狼；显式旧寿命覆盖仍可复现诊断。测试比较开启/关闭追踪的完整战斗结果。

保持正式种子、阵容及样本数的隔离复测：

| 布局/测试 | #48 基线 | 当前修复 |
| --- | --- | --- |
| 卡西村精调起始阵，21502 银，512/128/64 | 503/126/64 | 502/127/64 |
| 卡西村 E6 墙换 7 级无宝石散弹塔，21982 银，512/128/64 | 511/128/64 | 510/128/64 |
| 呼噜噜村完整挂机阵，32/64/8 | 32/62/8 | 32/64/8 |
| 呼噜噜村去冰控塔，32/64/8 | 32/48/8 | 32/48/8 |
| 呼噜噜村去黄塔，32/64/8 | 0/0/0 | 0/0/0 |
| 烈焰熔炉随机样本 0，总漏狼/漏血 | 6 / 197363 | 6 / 197355 |
| 烈焰熔炉随机样本 7，转生子体漏出帧 | 1849 | 1848 |

全部上述样本无未结算。烈焰熔炉样本 0 原 BOSS 仍为 1215 帧本体漏出 8778 HP；样本 7 父子事件链、身份、出生 HP 与漏出 HP 不变，位置微调。香树镇原固定关底血量收支测试保持通过。更新实测诊断值，不改变验收通过数和样本数。卡西村现有 21982 银候选普通波在索引 162、266 失败，漏血合计 422；单点候选扫描未找到达到全部原标准的方案，双步组合扫描在隔离环境超时。尚不能判断完整求解器是否达标，也不宣称不存在可行解。保留 >=511/512、128/128、64/64 与预算约束；不降低标准、不写死候选。此前专项抽查 21 项，18 项通过、3 项为上述已复测的精确诊断值差异；更新断言后待原生复验。全量回归、同机性能对照、原版实战校准均未完成。

## 重复取证

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method fall
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method updateDir
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method stepMove
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method checkHit
node defense-planner/scripts/flash-combat-evidence.cjs --class Tower --method fire
node --test defense-planner/tests/flash-projectile-flight.test.cjs defense-planner/tests/flash-combat-evidence.test.cjs
```

本 PR 先作为草稿，依赖尚未合并的 #48；同步主分支后进行原生 CI。下一步优先调查预算内精调回归，并继续核实碰撞、AOE 高度和整数坐标规则。
