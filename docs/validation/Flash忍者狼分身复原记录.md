# Flash 忍者狼分身复原记录

基线 main `34b4149f237c9cd86f56fcfccfbaa618112c74cc`。实际读取 SWF 969585 字节，424 标签，413 ABC，解压长度与 Adler-32 校验通过，本轮未独立重算 SHA-256。

| 字节码 | 规则 |
| --- | --- |
| MirrorSkill.cinit 7–12 | DEFAULT_DISTANCE=750 子格 |
| Monster.eventSkill 816–822 / 836–902 | checkEvent 成功后速度归零，随机 floor(random×(num+1)) 为本体槽位；时长 secondToFrame 转 int |
| Monster.eventSkill 907–1029 / 1424–1428 | 保存 subPos 与 getRadians，先 clearAllMirror，再遍历 0..num，各槽沿方向偏移 750×(i-num/2)，非法位置回原点，本体占选中槽 |
| Monster.eventSkill 1067–1209 | 克隆 hpMax 与 hp 分别按本体值乘 hpRate，最低1；原版 int 字段截断；本体 findPath、分身 initMonster |
| Monster.eventSkill 1315–1487 | 每槽 hideHp/refreshHp、isAwayAim=true；本体 removeAllStatus |
| Tower.checkFire 内部闭包 method 79 偏移48–58 | 仅已持有的目标对象 isAwayAim 使锁定失效，不是清空全场锁定 |
| Monster.mouseClick 394–409 | 手动选中恢复 isAwayAim=false，再 allTowerAiming |
| Monster.stepMove 473–515 / invasion 17–35 | mirrorLife>0 且 aliveStep>mirrorLife 时 dead；分身到出口不算真实入侵 |
| Monster.clearAllMirror 96–136 | 遍历旧镜像调用 dead，遇 hp<0 提前返回，正常路径重置列表 |

本次补齐静态寻路模式的随机本体槽和沿移动方向摆位（动态已有类似位置逻辑），使用现有每狼 RNG 分流，不宣称复原全局 Math.random。静态按合法格、缩短偏移、回原点和既有 pathFromPoint 重建路线；仍为近似，尤其原版 getShiftSubPos 边界/递归、转向和静态插值与原版动态位置有差别。分身可再次施法并先移除旧存活镜像；模型死亡分身已被归零，不复刻原版负血量旧列表提前返回的特殊分支。时长用截断帧数，现有追加成员同帧遍历模型保持不变。镜像标记仅影响目标保持，手动选中可清标记，镜像与本体仍可被正常新索敌，其他狼锁定不受影响。未改连击保存目标、非分身技能和数据。完整 removeAllStatus 表、原版枚举及负射程锁定仍未校准。分身索引保持模型内部唯一，不改为原版 parent+i+100，避免数组索引冲突。

新模型回归静态/动态各3项：本体位置与截断寿命、旧分身清理顺序、无关目标锁定。原版字节码断言另1项，待原生执行。隔离 V8 使用实际源码、数据及同步断言适配器；新增模型旧0/6、新6/6；既有分身血量及到期、动态占路和反复重寻路相关4/4。Windows Node24 原生全量、当前同版本确定性门禁、客户端回放与81布局正式复测尚未完成，不宣称原版完全准确。

联合验收补充：已与波动塔格索敌、两帧连击和负射程弹丸实现放入同一集成分支，保留分身触发前后的既有连击目标、无关狼锁定和手动重新集火断言。原生 Windows Node 24 全量与同运行时确定性结果以本次集成 PR 的 CI 为准；静态位置及原版随机流近似仍未被消除。
