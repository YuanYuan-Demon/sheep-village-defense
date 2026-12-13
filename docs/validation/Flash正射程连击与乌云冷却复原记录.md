# Flash 正射程连击与乌云冷却复原

基线 main `ab1e473bba11feccdb1c74eeab0c758257443db3`。重新从 GitHub 读取 MainClass.swf 969585 字节、424 SWF 标签、413 ABC。CWS 解压长度及 Adler-32 校验通过，使用项目原 ABC 解析器，未独立重算 SHA-256。

| 原版方法 | 字节码 | 规则 |
| --- | --- | --- |
| ComboAttackSkill.DEFAULT_RATE / MapTimer.secondToFrame | .08 / 13–23 | 80ms 在 40ms 逻辑帧下转 int 2 |
| Tower.startCast | 31–58 | 参数数组附加 round(secondToFrame/2)=1 的计数 |
| Tower.checkFire | 242–363、546–576 | 先检查回调，正计数先减一；回调触发后同帧处理普通冷却 |
| Tower.castComboAttack | 31–111 | 保存原 Monster、直接 fire、不重新索敌，余量减一并继续回调 |
| Tower.checkFire | 150–155、1505–1565 | 未 ready 直接返回；普通射击才抽取连击概率及保存目标 |
| Tower.fire | 1329–1336 | 开火重置 m_cooldownNum |
| BaseUnit.addStatus / Tower.rest | 240–270、376–392 / 17–33 | 乌云使塔休息，清 castEvent 并停用 checkFire |

正射程塔的连击由独立回调驱动，间隔 2 帧，保留初次射击的目标对象，不重抽连击概率，不复制散射/分裂行为；回调可在目标死亡或隐身后发出普通弹。保留当前 frame-based 冷却模型，回调帧计入一次正常冷却。正射程塔乌云期间冻结尚未完成的普通冷却并取消回调，维持现有封锁到期帧。fire 回调追加 combo:true 便于追踪。负射程波动塔的方向选择与连击调用依赖其单独原版规则，本 PR 不改。整数攻速计数、冷地与 slowf 状态强度、状态衰减相位、目标清理及 RNG 仍需复原。

隔离 V8 使用实际数据及同步测试适配器：新增 5 项旧版 0/5，修复后 5/5；已有相关模型 60/60，合计 65/65。未执行原生 Node 字节码断言、Windows 完整回归、跨版本确定性、正式玩家阵或客户端录像验收。提交跳过 Actions。
