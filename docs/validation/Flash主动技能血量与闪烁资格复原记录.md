# Flash 主动技能血量门槛与闪烁路径资格复原

基线 main `ab1e473bba11feccdb1c74eeab0c758257443db3`。从 GitHub 读取 MainClass.swf 完整 969585 字节，424 SWF 标签、413 ABC，CWS 解压长度、Adler-32 校验通过；项目原 ABC 解析器，未独立重算 SHA-256。

| 原版方法 | 字节码 | 已确认规则 |
| --- | --- | --- |
| Monster.hpType | 17–49、53–79、83–109、113–122 | Number 比例；等于 1 为 FULL，严格大于 2/3 为 GREEN，再严格大于 1/3 为 YELLOW，否则 RED |
| BloodSlot / MonsterSkillData | 常量 traits | HP_GREEN_SCALE=2/3、HP_YELLOW_SCALE=1/3；RED/YELLOW/GREEN/FULL=1/2/3/4 |
| Monster.eventSkill | 599–635 | 普通阻塞时仍推进计时 |
| Monster.eventSkill | 2251–2303、2312、2451、2628–2631 | 未处于普通阻塞时，闪烁需有效 Path 对象、Array 且非空；失败直接继续枚举，不调用 checkEvent，也不推进该技能计时 |

修正 updateSkills 的 1/3 边界（旧版恰好 1/3 错归黄血），使用与原版相同的浮点除法比较。动态闪烁无路或没有未消费路径节点时，不消耗概率、冷却或产生空施法事件；普通阻塞分支仍优先推进计时。静态有效路径保持原行为。未实现原版全部 Path 生命周期、瞬态传送资格、胆怯/阻塞及技能字典枚举、分身重放（原版会清旧分身后重建），本次不改这些机制。

隔离 V8 运行实际数据、战斗与路径源码及同步 test/assert 适配器：新增 3 项旧版 1/3、修复后 3/3；血量用例覆盖 8 个精确边界/邻值。原有计时测试 7/7 两组均通过。新增原版指令断言未在原生 Node 执行。Windows 全量回归、跨 Node 确定性、正式玩家布局及客户端证据待补。远端 Actions 额度耗尽，不依赖远端验收。
