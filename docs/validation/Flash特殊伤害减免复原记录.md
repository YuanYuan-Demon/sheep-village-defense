# Flash 特殊伤害减免 STRSMOOTH 复原记录

## 原版证据
基线 main 68b9f9740ae59b1853c45476bd20c9e28f8411d4，#51–#53 已合并。读取 archive/flash-original/MainClass.swf，969585 字节，复用仓库 AVM2 解析器和隔离 V8 DEFLATE 适配器，校验解压长度与 Adler-32，424 tags、413 DoABC；未运行 Flash 客户端或独立重算 SHA256。

| 方法 / 方法体偏移 | 证据 |
| --- | --- |
| ResistanceSkill.getResist 13–38 | 默认用技能等级，getLevelParam(level,0) |
| ResistanceSkill.getMaxHP 13–38 | 默认用技能等级，getLevelParam(level,1) |
| Monster.initMonster 262–306 | STRSMOOTH 技能实例的 maxHP = getMaxHP()，非狼的生命上限 |
| Monster.hit 700–883 | 若技能存在且 maxHP>0，减免 min(max(floor(已暴击整数伤害*getResist()),1),maxHP) |
| Monster.hit 886–1252 | 其后才链接分摊及 injured |
| Monster.injured 31–52 | 最低实际伤害1 |
| Tower.fire 377–390、Bullet.hitMonster 73–80 | 两条攻击路径均调用 Monster.hit |
| Trap.attackEffect 183–190、302–309 | 这两处分支直接调用 injured，不经过 hit |

原始 other.jsonl：Invincible_Z1 [0.99,250000]，Strsmooth_Z1 [0.7,2000]。逐一检查 camp、frontline、random-bosses、nightmare-bosses、stage-bosses，只有 frontline 的 dio 引用 Invincible_Z1，等级1；没有狼引用 Strsmooth_Z1。当前生成地图未直接列出 dio（不排除未来或间接阵容）。技能名“无敌”并不表示完全免伤。生成器将 strsmooth 纳入已建模 trait，生成文件仅对应 dio 一条记录变化，原始数据不改。隔离环境按实际生成器字段顺序构造这一条变更，完整原生生成/完整数据检查交 CI 验证。

## 公式与差分
baseHit=trunc(damage*multiplier/defense)，先完成暴击 ceil，再减免，沿用现有最低伤害及链接分摊处理。仅针对有 tower 的直接/溅射攻击入口；不将该减伤混入燃烧、毒伤或无 tower 的诅咒结算。后续链接最小伤害的原版调用顺序尚未复原。

固定人工单击（真实 dio 数据、difficulty=1000、combatSeed=1），同一输入的新旧观测：

| 条件 | 旧伤害 | 修正 |
| --- | ---: | ---: |
| dio 常规攻击100 | 100 | 1 |
| dio 光攻击100（模型 light=101） | 10100 | 101 |
| dio 光攻击3000 | 303000 | 53000 |
| dio 常规攻击1 | 1 | 1 |
| dio 常规攻击100、暴击2倍 | 200 | 2 |
| 人工大灰狼注入硬化皮肤，常规攻击10000 | 10000 | 8000 |

同一 dio 火毒组合首个直伤100→1，后续燃烧4/3/2、毒伤20/20不变，所有上述样本 pending=0。测试用 flash 与其他属性人工组合仅用于隔离，不代表真实建塔配置。完整原生 CI、原版运行级校准及性能复测待完成。

## 下一项：灵魂链接证据（本 PR 不修改）

LinksSkill.range 与 shieldRate 分别取技能参数5/6。Monster.eventSkill 3434–3557 创建 STATUS_LINKS / STATUS_LINKS_2，duration*5，调用 Wave.getMonsterList(subPos,range,int.MIN_VALUE,true)，允许隐藏目标、无高度约束，使用原版严格整数范围（含体宽）。3601–3643 只选择无 KIND_LINKS 且无 STATUS_LINKS_2 的狼。当前模型只排除自己及已有 liveLink，使用中心连续距离和包含边界。
Monster.hit 886–925 检查 STATUS_LINKS_2 和无 KIND_LINKS；1053–1106 分摊 max(floor(damage*statusValue),1)，不以总伤害再钳位；1120–1134 对 mTank 先 injured，1252 对被攻击狼 injured。没有在此分支检查闪电/光塔类型。当前模型反序扣血且过滤 lightning/flash，可能与真实行为不同；需要结合 STATUS_LINKS 生命周期、死亡与离场、原版直接伤害路径等进一步独立验证，不能在本 PR 顺手修改。
