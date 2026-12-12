# Flash 炮塔溅射候选集合复原

## 基线与证据

独立于未合并 #51，基于 main 135ba968fcdb38c75b3cad995dc623d2b907d046。重新读取 MainClass.swf blob 57e450e8a43452a430748296d014f379f2345258，969585 字节；复用正式 AVM2 解析器和隔离 V8 DEFLATE 适配器，CWS 解压长度和 Adler-32 校验通过，424 tags / 413 DoABC。未独立计算 SHA256，未运行原版客户端。

| 方法 | 方法体偏移与语义 |
| --- | --- |
| Bullet.checkAoe | 149–161: getMonsterList(subPos, radii, height, true)；195–207: hitMonster(wolf,nextEffectRate,true) |
| Wave.getMonsterList | 125–142: isInvincible(第四参数)；149–181: 若高度不是 int.MIN_VALUE，检查 isHeightFit；188–215: isInternally(point,range) 后 push；先收集数组再由调用者结算 |
| Monster.isHeightFit | 17–53: height <= projectileHeight <= height+monsterData.height，两端包含 |
| Monster.isInternally | 158–355: 负射程分支另有直线路径规则；365–412: 非负射程距离严格小于上界；默认最小距离 0 时不检查下界；默认 effectType "3" |
| Monster.distance | 45–63: 中心距离转 int，再减 width/3 后转 int |
| Monster.isInvincible | 17–74: 死亡、传送、无敌地形始终排除；87–113: STATUS_HIDE 时，参数 true 返回 false |
| Bullet.hitMonster | 31–81: m_hitList 去重后 Monster.hit；255–275: 将对象写入 m_hitList |
| Monster.hit | 184–194: 再检查 isInvincible；262–297: 依 isFly 乘攻击倍率；301–313: 按 defense 计算并转 int |
| Bullet.fall | 311–328: 高度小于零时写零，落地高度判定使用零 |
| AoeAttackSkill | radii 默认常量0，nextEffectRate 默认0、上限1；getter 分别读取配置参数0/1 |

## 实现边界

正式 splash 先收集满足实际高度区间和整数距离严格上界的候选，允许隐身、不按 airborne 直接过滤，排除死亡、现有地形无敌及直接命中对象，再依次调用既有 attack。当前数据中实际炮塔 AttackRate=[1,0]，因此空中候选不代表炮塔能够对飞行狼造成伤害；人工 airRate=1 仅验证几何候选。未改变 attack 中 airborne 与 isFly 的差异、状态倍率、传送状态、坐标量化、原版 aliveList 顺序、负射程穿透或完整 hitList 生命周期；现有单次碰撞后清理的炮弹只需排除 directHit。未将 Monster.hit 后续三千余字节的技能处理视为完整复原。

## 验证

在隔离 V8 以同一主分支数据、相同模型配置运行原有 13 项弹丸生命周期测试，13 项通过。对照人工 airRate=1 的双飞行狼样本：旧模型仅直击狼1（10 HP）；新模型额外溅射狼0（5 HP），直击对象不重复受伤。混合空地样本分别验证空中爆炸高度不匹配地面狼、落地爆炸不波及飞行狼。地面双狼落地样本的整数水平距离为320和299；半径299/300/320/321分别命中0/1/1/2只，均无未结算。新增三项轨迹回归和一项字节码证据测试。完整原生 CI、玩家阵复测、#51 组合差分及性能验证尚未完成；不得按这些人工输入推断实战胜率。两条 PR 独立，后续需对组合后的碰撞距离与溅射复测。

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method isInternally
node defense-planner/scripts/flash-combat-evidence.cjs --class Wave --method getMonsterList
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method isHeightFit
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method hitMonster
node --test defense-planner/tests/flash-splash-targets.test.cjs
```

## 独立分支 CI 复核

CI #183 Linux 全量 247 通过、1 失败，Windows 分片复现同一固定战斗断言失败。原版字节码及新增几何测试、求解器预算精调、呼噜噜消融均通过。隔离 V8 使用 cd4dee8 的实际代码和正式种子 3826732731 重跑烈焰熔炉随机样本3：漏狼 8→11，漏血 782132→837476，BOSS 漏狼仍1，盗墓老大仍直接漏出而非转生，初始279528、伤害220680、漏血58848，漏出帧1396→1529，pending=0。此次只更新该固定战斗的精确输出，保留血量收支、事件链、无未结算、种子和所有求解验收断言；未降低测试门槛。仍需复核新 CI，及与 #51 组合后的输出。

## 与已合并 #51 的组合复测

main a24a5ee（#51 squash 后）与 #52 同时启用。保留 #51 的样本7直接漏出、样本0/9转生事件链及香树镇血量收支、求解器验收。隔离 V8 同种子 3826732731：熔炉随机3 漏11、漏血938942，盗墓老大初始279528、伤害233955、漏血45573、1536帧直接漏出，pending=0。其他熔炉0/7/9、关底及香树关底的固定输出与 #51 一致；呼噜噜完整32/62/8、去冰32/49/8、去黄0/0/0，均无未结算。仅更新样本3精确输出，不调整通过阈值。合并前重新运行原生组合 CI。
