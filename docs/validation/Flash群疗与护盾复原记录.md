# Flash 群疗与护盾复原记录

基线 main `ab1e473bba11feccdb1c74eeab0c758257443db3`。独立于 PR #68 的乌云修复。通过 GitHub 重新读取 MainClass.swf（blob 57e450e8a43452a430748296d014f379f2345258，969585 字节、424 SWF 标签、413 ABC），CWS 解压长度与 Adler-32 校验通过；使用项目原 ABC 解析器，未独立计算 SHA-256。

| 原版方法 | 字节码偏移 | 已确认规则 |
| --- | --- | --- |
| Monster.castCure | 111–127、175–191 | 回调时按范围取列表、无高度筛选、允许隐身；maxHP × cureRate 传给 cure(int) |
| Monster.cure | 24–34、38–69 | 死亡直接返回；整数恢复至少 1；最终 HP 不超过 maxHP |
| Monster.castShield | 99–117、154–170、220–291、308–359 | 非正射程直接自盾；正射程同列表查询，排除已有盾，选择最低 HP 比例（严格小于才替换），无候选自盾 |
| Wave.getMonsterList | 132–142、149–185、195–201 | 先检查 isInvincible(true)，int.MIN_VALUE 时跳过高度，最后检查 isInternally |
| Monster.isInvincible | 17–44、48–74、78–112 | 死亡、传送、无敌地形不可选中，true 参数允许隐身 |
| Monster.isInternally / distance | 365–380 / 45–63 | 非负半径按两次 int 截断的体边距严格小于射程 |

实现共用 inFriendlySkillRange，复用已有灵魂链接体宽判定。群疗修正范围、无敌地形资格、最低恢复；护盾修正范围、无敌地形资格、有效盾存在判定及非正射程自盾。保留既有回调调度、护盾状态衰减/合并、瞬态传送近似、原模型遍历顺序；不改变原版没有取证的数值和随机流。负射程的原版轴向特殊范围不属于目前配置群疗、链接的范围（未实现）。

隔离 V8 使用实际 data.js、battle.js、相关源码和同步 test/assert 适配器：旧版新增 6 项中 5 项失败、1 项通过；修正后 6/6。原有灵魂链接模型测试 7/7、技能计时 7/7、search.test 中护士群疗与前摇打断两项 2/2 均通过。新增原版指令断言未在原生 Node 运行。未完成 Windows 原生全量回归、跨版本确定性、正式玩家阵复测、原版客户端回放。远端 Actions 额度耗尽，提交跳过 CI；不降低本地验收要求。
