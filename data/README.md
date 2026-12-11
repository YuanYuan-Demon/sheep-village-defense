# 保卫羊村怀旧服数据源

塔、宝石、狼及其关联配置来自玩家维护的「保卫羊村小工具」公开仓库。地形网格及地块规则提取自怀旧服镜像保存的原版 Flash 文件。`manifest.json` 记录数据条数和来源。

## 数据目录

| 路径 | 内容 |
| --- | --- |
| [towers/](towers/) | 5 种塔的前线、竞技场防线与噩梦配置，以及技能、技能包和子弹。 |
| [gems/catalog.jsonl](gems/catalog.jsonl) | 6 色 × 5 阶宝石、价格、合成关系和 150 个镶嵌组合。 |
| [wolves/](wolves/) | 225 条狼记录，按前线、关底 Boss、随机 Boss、噩梦 Boss、大本营存放。另含 221 项狼技能和 69 张狼卡。 |
| [wolves/camp-rules.json](wolves/camp-rules.json) | 完整大本营配置：战力、经验、图腾消耗、技能互斥、等级和竞技场等。 |
| [wolves/items.jsonl](wolves/items.jsonl) | 95 条狼道具：87 本技能书定义、4 种图腾和 4 种经验书。 |
| [maps/](maps/) | 前线地图与出没名单、波次频数、噩梦地图设置与逐波名单。 |
| [maps/terrain.jsonl](maps/terrain.jsonl) | 45 张前线图与 2 张防线图的原始地形网格、SWF 坐标和逐图来源。 |
| [maps/terrain-types.json](maps/terrain-types.json) | 原版客户端定义的 29 种地块编号及其建造、通行等判定。 |
| [other/skill-packages.jsonl](other/skill-packages.jsonl) | 塔和宝石未引用的 45 个其他原始技能包。 |
| [rules.json](rules.json) | 狼的模式难度、宝石合成参数和噩梦选项。 |
| [towers/walls.json](towers/walls.json) | 前线和噩梦墙体。 |
| [maps/barriers.json](maps/barriers.json) | 13 条障碍物及效果。 |
| [items/catalog.json](items/catalog.json) | 82 条普通卡片/宝箱/礼包等配置、20 条陷阱道具配置。 |
| [items/exchanges.json](items/exchanges.json) | 48 个兑换目标及其原始配方。 |
| [progression/](progression/) | 奖励、任务、引导、苦工。 |
| [other/events.json](other/events.json) | 活动与抽奖配置。 |
| [other/system-settings.json](other/system-settings.json) | 60 项尚未在 rules.json 中收录的通用系统配置。 |
| [other/client-config.json](other/client-config.json) | 广播、消息、返回码、版本和客户端开关。 |
| [manifest.json](manifest.json) | 文件索引、字段约定、来源定位和已知缺口。 |

## 检索与关联

JSONL 为 UTF-8 编码，每行一个完整 JSON 对象。`id` 是原配置键，`display_name` 可用于搜中文名，同名记录按 ID 区分。`data` 保留原字段、数值、单位、数组顺序和缺省字段。狼的分类、`movement` 和宝石的 `color`、`tier_name` 供查找使用。塔和地图的 ID 在不同模式可复用，比较时带上模式。

- **宝石在某座塔上的作用**。在 `gems/catalog.jsonl` 找到宝石，读取 `data.sp[塔 ID]`，其中 `id` 指向 `towers/skill-packages.jsonl`，`lv` 是技能包应用等级。再用包内 `data.skills` 各项的 ID 查 `towers/skills.jsonl`。例如红宝石碎片 `hong1` 在哨塔 `shaota` 的组合。
- **塔的面板与模式**。前线与竞技场防线共用 `towers/frontline-and-arena.jsonl`。竞技场防线读取 `camp_price`、`camp_build_cost`、`camp_build_val`。噩梦用 `towers/nightmare.jsonl`。`skill` 与 `skillLv` 是内置技能包及其等级，`bId` 是基础子弹 ID。遇到替换子弹的技能，按该技能的参数继续查 `towers/projectiles.jsonl`。
- **某只狼的技能**。到 `wolves/` 搜中文名或 ID，读取 `data.skills` 中的 `skid` 和 `lev`。再从 `wolves/skills/` 按技能 ID 查 `data.levels`，配置中的第一级对应数组索引 0。狼卡的 `data.wid` 指向狼 ID。
- **在哪张图遇到某只狼**。查 `maps/frontline.jsonl` 的 `wolf_proportion`、`random_boss` 和 `boss`。前两种名单每项的首个值是累计概率阈值，下一项的单项权重由相邻阈值相减得到，首项从 0 起算。`random_boss` 后两列依次是原始血量倍率和掉落。噩梦在 `maps/nightmare-waves.jsonl` 中按地图 ID 查 `data.wolf` 和 `data.boss`，键是波次，同一波里的重复 ID 表示多只。
- **查看某张图的地形**。在 `maps/terrain.jsonl` 按地图 ID 查 `data.landformIdMap`，用 `[行][列]` 从左上角以 0 为起点索引。`rows` 和 `columns` 取自网格尺寸，`startX`、`startY`、`endX` 和 `endY` 保留 SWF 类中的原值。单格编号可查 `terrain-types.json` 的 `types`，其中 31 是出狼口，32 是羊村入口，41–46 是传送阵的三组成对编号。

在项目根目录运行下面的命令可查同名狼或一个指定 ID。

```powershell
rg -n --glob '*.jsonl' '冰霜恶狼' data/wolves
rg -n 'D_bsel' data/maps
rg -n '"id":"m2A"' data/maps/terrain.jsonl
```

## 数值口径

- `damage`、`build_cost`、`build_val`、`hp_factor` 的 `a`、`b`、`c` 是二次式的系数，按 `a + b × 等级 + c × 等级²` 代入。基础塔攻击力用游戏代码的 `Math.round` 和最低值 0。狼的最大血量先乘当场血量倍率，再向下取整，最低为 1。
- 塔的 `rate` 是原配置值。基础攻频换算为每秒 `Math.round(rate × 10) ÷ 100` 次，查询镶嵌或状态效果时要纳入相应技能。正 `range` 以千分之一格计，负 `range` 用于波动塔的直线射程。
- 狼的 `defense` 保留原值，用途待确认。Flash 客户端伤害公式使用由战斗状态计算的 `Monster.defense`，无状态时取 1。 [战斗模拟设计](../docs/战斗模拟设计.md#影响布阵的结算)
- 配置中的 `本地化键^文字` 仍在 `data` 中保留。噩梦地图记录借用相同 ID 的前线中文名作为 `display_name`，以便搜索。

## 狼队养成数据

- `camp-rules.json` 的 `data.skill_grade_score[等级类别][技能等级]` 为战力倍率，例如 `A/6` 为 1.08，`X2/1` 为 0.9，`Z7/1` 为 4。不要将不同弱点技能统一为 0.95。
- `data.skill_lvup_spend[等级类别][当前技能等级].tame` 为升下一级所需图腾，键为 `items.jsonl` 中的道具 ID。初、中、高级分别使用 A、B、C 类；每类从 1 升到 10 累计消耗 55 个本级图腾和 25 个下一级图腾。空对象和未配置类别保留原样，不代表可以免费升级。
- `items.jsonl` 中 `tt_A/tt_B/tt_C/tt_D` 依次是木质、石质、黄金、琥珀图腾；`data.skid` 指向狼技能，`data.experience` 是经验书面值。原价格仅表示配置价格，不保证当前商城供应。
- `data.wolf_worth_factor` 保留原数组 `[2,0.5,0.065]`；结合玩家攻略，单狼战力按血量 × 移速 × 0.065 × 各技能倍率计算，队伍战力为单狼战力平方和的平方根。法师狼截图（5417 血、15 移速、Z7 与 X2）可校验 19014 战力；再加 6 级初级闪烁和 1 级初级抗冰为 20740（按四舍五入估算，未验证游戏全量取整规则）。
- `pk_arena_succ_factor` / `pk_arena_failed_factor` 为 0.12 / 0.06；`conflict_skill_kind` 为技能类别互斥组；`wolf_lv_max` 为配置值 70，其他等级限制字段保留原值。匹配阈值 `arena_step` 原数组延伸至 290521080，不能仅凭配置断言怀旧服实际生效档位。
- 配置不证明单狼经验如何分配、遗忘技能返还流程及所有等级限制的实际应用方式。这些规则仍需游戏实测；不把玩家经验或前线狼属性推断混入原始数据。

提取与检查（在仓库根目录，Node.js 20+；提取需要已初始化子模块）：

```bash
node data/scripts/extract-wolf-growth.cjs
node --test data/tests/wolf-growth.test.cjs
```

本次提取的两个配置子树在清单所指上游固定提交和主仓库固定子模块提交中内容一致。

## 完整配置覆盖与复现

四份已固定版本的上游 JSON（`sys_config.json`、`dream_config.json`、`dream_waves.json`、`wavegen_freq.json`）均纳入结构化数据覆盖范围。原有 JSONL 表保留不变；补充数据以分组 JSON 形式保存，每段包含 `source`、`json_pointer`、`data`。同一来源路径只保存一次，空表、时间对象、累计概率、数组顺序、原始价格及活动配置均原样保留。

- 普通道具：`items/catalog.json` 的 `card.data` 和 `snarp.data` 保留原始道具 ID；宝石、狼卡和狼道具仍在原来的专用文件中。
- 兑换、任务和奖励中可能引用历史道具或活动；保留引用不等于确认当前可兑换、可领取或仍开放。
- 通用系统字段含玩家经验、等级、力量、拜访、间谍狼、随机 Boss、苦工、赠礼及活动等；字段的具体服务端算法不能仅凭配置名称断定。
- 本地化资源 `src/assets/string_cn.xml` 与现有 [原始归档](../archive/flash-original/xmlFile/string_cn.xml) 文本一致，不重复保存。

在根目录执行（Node.js 20+，提取及全量源数据比对需初始化子模块）：

```bash
node data/scripts/extract-wolf-growth.cjs
node data/scripts/extract-extra-config.cjs
node --test data/tests/*.test.cjs
```

覆盖测试使用清单重建四份原始 JSON，检查记录数、重复/重叠路径，并在子模块存在时逐字段比较；未初始化子模块时仍检查整理文件的结构及重复路径，但明确跳过原始数据等值检查。该检查覆盖配置文件本身，不包括 Flash 中的程序逻辑、服务端未公开配置或实时游戏状态。

## 已知缺口

- 坦克尔村（`m8C`）的关底名单第 7 项引用 `rufeil`，同版 `wolfs` 没有属性定义。原 ID 保留在 `maps/frontline.jsonl`，精确位置见 `manifest.json`。
- 钓鱼岛（`m0Y`）有噩梦波次记录，同版 `dream_config.dmaps` 没有该地图的独立设置。
- 塔技能 Bul003 和 Bul009 分别引用 bullet003 和 bullet009，同版子弹表缺少这两条定义。塔和宝石当前使用的技能包不涉及这两项。

## 来源

项目中的 Vue 数据工具通过 [维护 Fork](https://github.com/YuanYuan-Demon/tdsheepvillage-view) 子模块引用；原始游戏数据的来源与固定提交仍按下面的上游记录保留。

- [保卫羊村小工具固定提交](https://github.com/QuadnucYard/tdsheepvillage-view/tree/4184867ce7c47696e288f30aeaa8b5f203c70561)
- [塔属性与计算代码](https://github.com/QuadnucYard/tdsheepvillage-view/blob/4184867ce7c47696e288f30aeaa8b5f203c70561/src/tdsheep/module/unit/Tower.ts) · [配置字段与攻速换算](https://github.com/QuadnucYard/tdsheepvillage-view/blob/4184867ce7c47696e288f30aeaa8b5f203c70561/src/tdsheep/command/unit.ts) · [狼属性与血量计算代码](https://github.com/QuadnucYard/tdsheepvillage-view/blob/4184867ce7c47696e288f30aeaa8b5f203c70561/src/tdsheep/module/unit/Monster.ts)
- 地图记录的 `source` 保存地图 SWF 的下载地址、导出类名、字节数和 SHA-256。地块规则取自主客户端的 `LandformData` 常量和判定方法。[卡西村 SWF](https://tdsheep.tdsheepvillage.com/static/images/swf/gameUI/dynamic/m2A.swf) · [主客户端 SWF](https://tdsheep.tdsheepvillage.com/static/images/swf/MainClass.swf)

