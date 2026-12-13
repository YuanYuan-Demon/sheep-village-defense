# 原版 Flash 主动技能计时复原记录

## 范围与取证

基线：PR #45，6b7c555ee7790f9fcebfd5babbd54e4c01ec7555。使用仓库原始归档 archive/flash-original/MainClass.swf，Git blob 57e450e8a43452a430748296d014f379f2345258。通过 GitHub 连接器实际读取 969585 字节，解压并解析 424 个 SWF 标签及 413 个 ABC 标签。隔离 JS 使用正式取证脚本的解析器及二进制/解压适配器，未独立计算 SHA256，未执行原版客户端。原生 Node 取证测试继续校验归档 SHA256。下列偏移为方法体内部字节位置。

| 类 / 方法 | 字节长度 | 原版证据 |
| --- | ---: | --- |
| MonsterEventSkill.init | 27 | 10–21：预热和冷却计数分别置 0，traits 均为 int |
| MonsterEventSkill.warmupAndCooldown | 87 | 10–46：计数小于 warmup*5 时递增并返回 false；50–81：冷却大于 0 时递减并返回 false；85–86：否则返回 true |
| MonsterEventSkill.canEvent | 78 | 22–77：检查 monster 存在及 hpType 是否在 eventType 数组内 |
| MonsterEventSkill.checkEvent | 106 | 11–25：先计时，再检查资格；32–43：Math.random() <= chances；50–58：成功时赋值 cooldown*5 至 int；63–100：发言并返回 true |
| Monster.eventSkill | 4050 | 271–312：无复活次数的死亡狼、resHeight>0 提前返回；410–526：死亡、沉默、眩晕、施法状态、传送阻止施法；599–635：阻塞或 castEvent 非空时仍调用 warmupAndCooldown；678、779、4035–4038：瞬发技能处理后继续枚举；1945–1951：乌云分支存在仅推进计时的路径 |
| Monster.startRelive | 406 | 138–177：恢复 HP 后递减 liveNum，等待复活期间仍有剩余次数 |
| Monster.resHeight | 69 | 空降技能存在或 heightSpeed 非零时返回 height，否则返回 0 |
| MapTimer.secondToFrame | 24 | 13–23：秒数乘 1000 再除 mainRate；本轮不改变施法回调 |

原版 Monster.eventSkill 还检查地图/波次、返回阶段、aliveList 类型、分身与 statuses；本轮使用模拟器现有对应生命周期。Monster.hpType 使用 BloodSlot 的血量比例阈值，本轮不改血量区间。126 个现行数据狼种含配置型主动技能，其中 shoumu8 的预热为 1.5 秒，必须注意非整数 tick 阈值。

## 实现

移除每技能绝对 ready 帧，改为每次技能相位 f%5=3 推进独立 int 计数。预热比较 Number 阈值，冷却赋值向零截断。计数更新到阈值或 0 的当次检查仍不触发。施法资格受阻时推进计时但不消费技能概率；成功瞬发后继续处理后续技能；前摇回调尚未完成或移动锁未解除时仅推进后续计数。当前复活等待队列中的可复活尸体也按事件相位推进计数，不施法，不把已漏出狼重新视为待复活。

保留原有配置数组顺序和每狼确定性随机流（比较边界改为 <=）、血量区间、恐惧及特殊召唤的模型限制、既有空降和死亡队列近似。乌云选敌门槛、原版字典枚举顺序、原版随机序列以及传送状态尚待进一步核实，不能把局部计时复原当作全技能等价。

## 验证

新增 7 项模型测试：非整数预热、冷却归零边界、不同出场相位、多个瞬发技能、眩晕阻塞、前摇阻塞、等待复活。另加原版字节码指令断言。固定相位 f=3 开始时，1.5 秒预热在 f=43 首次触发；0.2 秒冷却技能的触发序列为 3、13、23、33；原模型为 3、8、13、18。隔离测试不等同于原生 Node CI。

同样本、种子、阵容的差分验证：

| 布局/测试 | PR #45 | 本 PR |
| --- | --- | --- |
| 卡西村精调起始阵（21502 银），512/128/64 | 503/127/64 | 503/126/64 |
| 卡西村 E6 墙改 7 级无宝石散弹塔（21982 银），512/128/64 | 511/128/64 | 511/128/64 |
| 呼噜噜村完整阵，32/64/8 | 32/63/8 | 32/62/8 |
| 呼噜噜村移除三个冰控塔，32/64/8 | 32/50/8 | 32/48/8 |
| 呼噜噜村移除黄塔，32/64/8 | 0/0/0 | 0/0/0 |
| 香树镇关底样本 0，漏狼/漏血 | 3 / 166025 | 2 / 86621 |

上述报告均无未结算。卡西村 21982 银候选完整复测仍仅普通波漏 1 狼（357 HP），只是可行性见证，未写死至求解器；原验收通过数与样本数保持不变，完整端到端搜索待 CI。香树镇同一武生狼初始 HP 200000，治疗 180000→240000，受伤 376399→368936，漏出 HP 3601→71064，严格核对收支。漏狼总数减少不代表该个体更接近原版。烈焰熔炉关底固定样本仍在 25901 帧自然零漏结束，随机 BOSS 样本 0 与 7 的原有父子链/直接漏出断言保持通过。

## 复现

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class MonsterEventSkill --method warmupAndCooldown
node defense-planner/scripts/flash-combat-evidence.cjs --class MonsterEventSkill --method checkEvent
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method eventSkill
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method startRelive
node --test defense-planner/tests/flash-combat-evidence.test.cjs defense-planner/tests/flash-skill-counters.test.cjs
```

分支依赖尚未合并的 #45，不能把 #45 已通过的 CI 视为本 PR 通过；需同步到合并后的 main 并重新运行全部原生回归。未完成原版运行级校准、全地图复测或同硬件性能基准。

## 后续校准：乌云选敌、概率门槛与回调目标

基线 main `ab1e473bba11feccdb1c74eeab0c758257443db3`。通过 GitHub 重新读取归档 MainClass.swf 的 969585 字节（blob 57e450e8a43452a430748296d014f379f2345258），校验 CWS 解压长度及 Adler-32，使用仓库正式 ABC 解析器复核。未独立重算 SHA-256；新增原生证据测试仍使用现有归档 SHA 校验。

| 方法 | 指令证据 | 规则 |
| --- | --- | --- |
| Monster.eventSkill | 1701–1738、1759、1768、1947 | 先按范围、非乌云状态、半平均塔实力选目标；无目标仅推进计数，不调用 checkEvent |
| Monster.eventSkill | 1779–1796 | startCast 参数数组为 CloudSkill 和选中的 Tower |
| Monster.castCloud | 37–83、109–131 | 从参数取同一 Tower 并 addStatus，不按回调位置重选 |
| GameMap.getNearestTower | 184–216、248–265、280–294、337–346 | 实力上下限含边界，排除已有乌云；整数距离严格小于才替换，最终范围含边界 |
| Tower.distance | 49–66 | 欧氏中心距离转 int，再减 TOWER_WIDTH/2（350 子格），再转 int |

修正前即使无塔仍消耗技能概率、冷却并进入移动锁；回调时才搜索，导致两狼同时选择同一塔的第二个回调被错误丢弃。修正后先计时再筛选目标（仅当计时允许时执行无副作用的搜索），保留每狼 RNG 和现有塔枚举/实力计算。前摇保留目标引用，回调不重新筛选已被封锁的塔。cast-start 对乌云额外记录 tower 字段；未改变封锁状态合并、持续时间相位、死亡自爆、塔库动态建拆、全局随机流与其他技能。

隔离 V8 直接执行正式 data.js、battle.js 和专项测试，使用同步 test/assert 适配器（非原生 Node）：旧版既有 7/7 通过、新增 5/5 失败；修正后 12/12 通过。覆盖无目标概率流、双狼同塔回调、无目标期间预热、含整数范围边界、封锁期间冷却及恢复。原版指令断言已补充；原生 Node 证据测试、Windows 完整回归、双版本确定性、全量玩家布局配对复测及真实客户端录像校准未执行。不得以此认定全部主动技能已复原。
