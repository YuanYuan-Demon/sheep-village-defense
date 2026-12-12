# Flash 直接伤害与暴击取整复原

## 输入与证据

基线 main 135ba968fcdb38c75b3cad995dc623d2b907d046，独立于未合并的 #51/#52。重新读取归档 MainClass.swf（blob 57e450e8a43452a430748296d014f379f2345258），969585 字节，复用现有 AVM2 解析器及隔离 V8 二进制/DEFLATE 适配器，校验 CWS 解压长度与 Adler-32，424 标签、413 DoABC；未独立重算 SHA256 或运行原版客户端。

| 原版方法及方法体偏移 | 语义 |
| --- | --- |
| Monster.hit 184–194 | 调用 isInvincible，提前退出 |
| Monster.hit 198–297 | 若有 AttackRateSkill，按 isFly 分支乘 airRate 或 floorRate |
| Monster.isFly 10–28 | 当前 height > 0，而非固定狼种的飞行属性 |
| Monster.hit 301–313 | int(bullet.damage * effectRate / defense)，先转 int |
| Monster.hit 382–507 | 先找抗暴击，缺失才找弱暴击；乘 1-getResist，Math.random() <= chances |
| Monster.hit 514–531 | 暴击后伤害 int(ceil(已整数化伤害 * damageEffectRate)) |
| Monster.hit 593–604 | 暴击状态倍率另算 effectRate *= 1+buffEffectRate |
| CritSkill.chances 8–49 | 基础暴击概率 0.1 加配置参数0乘技能等级，限制 0..1 |
| CritSkill.damageEffectRate 8–34 | 1+0.5+配置参数1乘技能等级 |
| Monster.hit 700–883 | STRSMOOTH 分支：maxHP > 0 时，扣除 min(max(floor(伤害*getResist()),1),maxHP) |
| Monster.hit 886–1181 | 链接分摊先调用承伤狼 injured，再走本体 injured 1252 |
| Monster.injured 17–52 | 已死亡返回；伤害小于等于1时置1，然后扣血 |
| Monster.defense 176–192、294–319 | 状态减防、护盾及0.1下界 |

STRSMOOTH 的配置见 data/wolves/skills/other.jsonl：Invincible_Z1=[0.99,250000]（无敌）、Strsmooth_Z1=[0.7,2000]（硬化皮肤）。当前前线 dio（迪奥·布狼度）引用前者，生成数据保留在 otherSkills，未建模。仍需追查 ResistanceSkill.maxHP/getResist 及与链接、最低伤害的组合。本轮不添加该技能，也不把名称解释为绝对免伤。

## 实现

保留现有随机流、概率比较、状态施加顺序、攻击资格、最低伤害及链接政策。仅将直接伤害改为先对基础伤害向零截断，然后暴击向上取整，最后沿用 Math.max(1,...)。原版最低伤害实际发生在 injured 内，当前模型链接前钳位仍属近似；不同时改动。暴击概率的 <= 边界、概率上限以及完整原版 RNG 均待独立校准。当前 gem 数据中黄色宝石的概率未达到上限；不声称整体伤害流程复原完成。

## 隔离差分

固定人工单击配置、同一真实大灰狼、无未结算（flash+crit 人工组合只为隔离取整，不是实际黄塔配置）：

| 输入伤害 / 攻击倍率 / 暴击倍率 | main | 本轮 |
| --- | --- | --- |
| 3 / 1 / 1.8 | 5 | 6 |
| 3.9 / 1 / 1.8 | 7 | 6 |
| 9 / 0.5 / 2 | 9 | 8 |
| 0.5 / 1 / 4 | 2 | 1 |
| 3.9 / 1 / 不暴击 | 3 | 3 |

真实玩家阵同种子隔离运行对比 main 与本修改：烈焰熔炉随机样本0/3/7漏狼4/8/3、漏血1029086/782132/996577，关底25939帧零漏；香树关底漏2、漏血223823；呼噜噜全阵32/63/8、去冰32/49/8、去黄0/0/0，样本量32/64/8。上述两个版本这些观测值均一致，未结算0。未因此推断所有含黄宝石的阵容不变。新增4项模型测试和1项字节码测试；完整原生 CI、正式全地图复测、组合 #51/#52、同机性能与原版运行级校准待验证。

```sh
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method hit
node defense-planner/scripts/flash-combat-evidence.cjs --class Monster --method injured
node defense-planner/scripts/flash-combat-evidence.cjs --class CritSkill --method damageEffectRate
node --test defense-planner/tests/flash-critical-damage.test.cjs
```

## 与 #51、#52 合并后的组合验证

#51 a24a5ee、#52 0db768f 均已 squash 合并，后者原生组合 CI #191 通过。合并前的隔离三项组合复测：21 项模型专项通过，原生 SWF 专项未在隔离适配器中执行；熔炉随机0/3/7/9 漏5/11/5/1、漏血1169407/938942/122186/917562；关底25939帧零漏，香树关底漏3、漏血501369；呼噜噜完整32/62/8、去冰32/49/8、去黄0/0/0，未结算均0，与 #51+#52 组合观测一致。此次同步最新 main，保留原有回归断言，合并前运行原生三项组合 CI。
