# Flash 灵魂链接选取及伤害分摊复原

基线 main 68b9f97（#51–#53）；独立于 #54。复用归档 SWF 和原版 AVM2 解析器，CWS 969585 字节，解压长度与 Adler-32 校验通过，424 标签/413 DoABC。未运行原版客户端。

## 原版语义
- LinksSkill.range / shieldRate: 参数5/6。Monster.eventSkill 3434–3557: STATUS_LINKS、STATUS_LINKS_2 持续 duration*5，Wave.getMonsterList(subPos,range,int.MIN_VALUE,true)。原版 getMonsterList 使用 isInvincible(true)、高度哨兵和严格整数目标体宽距离；隐藏狼可选、无敌不可选。
- Monster.eventSkill 3601–3643：仅选择无 KIND_LINKS 且无 STATUS_LINKS_2 的狼。
- Monster.hit 886–925 检查 STATUS_LINKS_2 且无 KIND_LINKS；1053–1106 转移 max(floor(伤害*statusValue),1)，先从原始伤害减去该值。1120–1134 先 mTank.injured，再 1252 本体 injured。每次 injured 独立保证最低伤害1；承伤狼已死亡时 injured 提前返回。
- BaseUnit.statusDecay 1113–1204（STATUS_LINKS_2 case）检查 mTank.hp<=0，将 statusTime 置0。因此原版死亡后清理依赖状态衰减，不等同于本模型死亡/离场立即使 linkGeneration 失效。本轮不修改生命周期。原版 hit 分支无光/闪电分类门槛，但不同攻击入口尚需独立验证，保留当前模型 tower && !lightning && !flash 条件，不声称完整链接复原。原版同种状态堆叠、承伤者离场、复活、镜像技能字典还需查证。

## 改动与控制变量
目标使用严格整数距离，过滤已有链接、技能拥有者、无敌；保留隐藏可选。已有适用伤害类型下，先承伤狼，再原目标，每次分别最低1。未改 RNG、技能参数、持续时间和死亡清理。
人工调度固定 seed1：第103帧施加链接，整数距离1868，半径1868拒绝、1869接受；隐藏可选，无敌地块不选。原版伤害10、比例0.4：旧 trace 为本体6→承伤4；修复为承伤4→本体6。原伤害1或0.5：旧仅承伤1；修复为承伤1→本体1。100000 时承伤40000先死亡，本体60000仍结算。全部 pending=0。
原玩家阵同种子隔离差分：熔炉0/3/7/9、关底及呼噜噜完整/去冰/去黄与 main 相同。香树关底：链接事件12→15；漏狼3→4、漏血501369→256189，帧7768→8145，pending=0。武生狼初始200000、治疗385666、伤害448337、漏血137329（旧治疗300000、伤害404651、漏血95349）。更新该固定战斗断言，不降低任何求解器验收目标。6项模型专项、1项原版字节码证据；完整原生 CI、与 #54 组合复测、原版运行级校准及同机性能待完成。
