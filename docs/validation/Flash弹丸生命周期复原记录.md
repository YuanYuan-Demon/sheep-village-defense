# 原版 Flash 弹丸生命周期复原记录

## 证据范围

基线 PR #48 提交 5b49666a5343ffa0a0ce6439df281f4f35625a0b。重新通过 GitHub 读取 archive/flash-original/MainClass.swf（Git blob 57e450e8a43452a430748296d014f379f2345258），969585 字节，解析 424 SWF 标签及 413 DoABC。隔离 JS 使用正式解析器与解压/二进制适配器，未独立计算 SHA256，未运行原版客户端。原生取证测试继续校验归档身份。下列偏移为方法体内部字节位置。

| 方法 | 长度 | 直接字节码证据 |
| --- | ---: | --- |
| Bullet.initBullet | 86 | 77–80：aliveStep=0 |
| Bullet 构造函数 | 53 | 35–37：isAlive=true |
| Bullet.aimAt | 218 | 139–173：计算初始垂直速度；178–202：取 min(heightSpeed, -fallAccSpeed * MAX_LIFE_FRAME) |
| Bullet.fall | 376 | 63–189：负射程独立分支；197–232：超射程附加下坠；237–276：aliveStep>50 且 !isAlive 时再减 7 内部单位；281–366：基础加速度和高度 0–5000 限幅、超上界清除垂直速度 |
| Bullet.updateDir | 519 | 43–104：读取目标位置；108–169：ratio>=1 或 ratio=0 的特殊分支；190–228：有限射程的分数导引在目标死亡时设置 isAlive=false；398–478：age<=50 时根据 guideRatio 和距离修正高度、垂直速度 |
| Bullet.stepMove | 508 | 22–99：age++、fall、落地 checkAoe/miss/clear；413–441：导引加速及更新方向、水平移动；499–503：checkHit |
| Bullet.checkHit | 642 | 49–57：!isAlive 直接返回；262–278：直接命中后检查 AOE；后续穿透/弹射分支 |
| Bullet.checkAoe | 236 | 141–207：按半径和高度取目标列表、以溅射倍率调用 hitMonster |
| Bullet.hitMonster | 276 | 31–80：排除 m_hitList 已命中目标，再调用 Monster.hit |
| BaseUnit / Bullet traits | | height、heightSpeed、speed、range 为 int |

原版 MAX_LIFE_FRAME=50、MAX_HEIGHT=5000、FALL_ACC_SPEED_THRESHOLD=-7。归一化单位为每格 1000 内部单位，故新增阈值 -0.007、上界 5 格。

## 本次修改

仅修正现有正射程物理弹丸，保留负射程波动塔的独立近似。初始垂直速度限幅；落体后若高度超 5 格则置 5 并清空垂直速度，落地先溅射再删除。移除默认普通弹 50 帧、炮弹 100 帧的硬删除；显式 cannonLifetime 保留为旧模型诊断覆盖，不是正式规则。导引弹目标死亡后在分数导引分支失活，但继续飞行；失活且年龄超过 50 时增加 -0.007 下坠，失活禁用直接碰撞、不禁用落地溅射。导引高度修正和垂直速度乘数使用实际配置 ratio（黑散为 .25，而非此前固定 .3），并不再因目标隐身而跳过整个导引流程。直接命中仍保留原模型的隐身筛选。原数据中普通物理弹 fallAcc<0，零重力的穿透、闪电独立处理；原有战斗总帧安全上限不变。

仍未完整复原 int 坐标/速度量化、发射初始位置/焦点高度、塔与弹丸的枚举顺序、目标快照/复活引用语义、负射程墙格判定、getNearestMonster/getMonsterList 的资格与几何、AOE/穿透/弹射完整条件。新增 traceProjectiles 仅在显式开启时生成逐帧事件，不影响评分；目前不提供单弹唯一 ID。此次未改变塔伤害、狼属性、求解器或波次规则。

## 验证

隔离 JS 新增 6 项测试全部通过：普通弹超 50 帧飞行并在第 70 帧落地、初始速度及高度上限、失活导引弹第 51 帧额外下坠且第 59 帧落地、显式历史寿命覆盖、失活禁用直接碰撞、失活炮弹落地仍溅射。每项比对开启与关闭逐帧追踪的完整结果。新增原版字节码断言，原生 Node CI 尚未执行。

抽样运行原有技能、伤害和追踪专项 28 项，27 项通过，烈焰熔炉关底固定样本结束时间 25901→25939 帧，仍零漏、无未结算、最终击杀；更新该精确诊断基准，保留原有结果一致性、事件链与击杀断言。分项回退实验由于隔离加载器缺少求解依赖未完成，未确认具体是哪一项弹道修复导致 38 帧差异。

| 卡西村 | 普通/随机 BOSS/关底（固定 512/128/64 波） | 造价 |
| --- | --- | ---: |
| 精调起始阵，旧 | 503/126/64 | 21502 |
| 精调起始阵，新 | 502/127/64 | 21502 |
| E6 墙换 7 级无宝石散弹塔，新 | 511/128/64 | 21982 |

E6 候选仍只有普通波漏一狼（357 HP），三类未结算均为 0。两套阵的完整固定样本复测均已执行；更新精调起始阵精确值，不改变最终 511/512、128/128、64/64 目标，未写死候选。完整搜索、原生 CI、全地图复测及同硬件性能对照待完成。本轮非原版实战运行级验证。

## 复现

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method aimAt
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method fall
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method updateDir
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method stepMove
node defense-planner/scripts/flash-combat-evidence.cjs --class Bullet --method checkHit
node --test defense-planner/tests/flash-projectile-lifecycle.test.cjs defense-planner/tests/flash-combat-evidence.test.cjs
```
