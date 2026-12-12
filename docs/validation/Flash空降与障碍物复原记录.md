# 原版 Flash 空降、障碍物与烈焰熔炉诊断

基线 main `206ad175c045d75f106a758845386b709cdfa2b0`，原版 `archive/flash-original/MainClass.swf` blob `57e450e8a43452a430748296d014f379f2345258`。本轮实际读取二进制，使用 #43 的解析器和隔离 JS 二进制/解压适配器；CWS 解压长度和 Adler-32 校验成功，424 标签、413 DoABC。SHA-256 由现有 Node 回归测试独立计算，隔离运行未独立重算。以下是字节码语义，不是完整 AS3 或原版实战。

## 已确认规则

| 方法 | 方法体偏移或参数 | 证据 |
| --- | --- | --- |
| Position.getRingPosList | 135–154 | Point.length >= min 且 <= max，欧氏圆环，不是路径步数 |
| GameMap.getDisPos | 83、150、199–214 | 先取圆环，isEffective 过滤地图内非黑洞格，再均匀选择；允许初始格有建筑 |
| Position.getRandomPos | 45–88 | 每轴独立 U(-amount,+amount) |
| GameMap.getNearestSubPos | 默认半径 4；99、103、161、183、204 | 圆形邻域，按候选格中心到原始子坐标的欧氏距离排序，canWalk 且无传送阵，最近子坐标；无候选则 null |
| Position.getNearestSubPosInPos | 默认边缘偏移 400 | 与原始格同轴保留子坐标，否则目标格中心向原始格方向偏移 400 |
| Monster.setFlyHeight | 427、511、666–719、775–823 | 单出口先直接取点；无点再随机出口并验证到所有出口的最小距离。随机位置参数 400，最近落点后 findPath；失败调用 getPathPos(pathLength,true,-0.2) 再扰动 |
| GameMap.getPathPos | 141、257、279、300、314–480、496–604 | 创建临时检查图及 costMap，随机入口，MAP_CHECK 寻路；从出口方向的初始下标 length-pathLength，再加 length*(-0.2)*(0.75+random()/2)，round 并夹紧到 [0,length]。边界下标等于 length 时的运行行为未确认 |
| GameMap.canWalk | 默认 checkTemp=false；68、85、102、119、134 | 地形、塔、墙、Barrier、可选 tempLib；未检查狼占用 |
| GameMap.addBarrier / Barrier.updateBarrier | 54、73、102 / 81 | 多格注册，updateBarrier 在未注册时调用 addBarrier |
| Monster.checkShift | 455 | 位移完成调用 startMove |

因此没有源码证据支持布阵工具中的45%左下配额或空降狼彼此占位排斥。普通最近落脚点并非 canAirborne，不能自动加入排除出口等额外限制。

## 火山障碍物证据与缺口

原始配置 data/maps/barriers.json 定义大火山 zhangai_huoshan2 3×3、小火山 zhangai_huoshan1 2×2，均为 Barrier。m0E 原始地形表含17个12号格，恰好形成 F3:H5、D7:E8、I7:J8 三个区域；12号地形本身允许步行。独立障碍物层符合原版通行检查，但原始 m0E.swf 不在当前归档，地图实例注册及可移除性未直接确认。实验只阻挡该阵容这17格，不全局更改12号地形。

## 诊断实验

`node defense-planner/scripts/furnace-airborne-diagnostic.cjs --samples 16`

脚本只读，四个隔离 VM，正式复测采样器不变。使用相同144w阵、进度1799、固定波次与战斗种子。每组16普通+16随机BOSS。圆环选点用现有独立落点LCG，非 Flash Math.random 同序列；每轴0.4格扰动用于排序，实际移动仍从格中心开始（未模拟连续子坐标）、BFS及技能调度未修改。失败兜底为现行静态路线近似（本轮196次圆环选点每组均未触发），未复原 MAP_CHECK A*；仅支持该单出口地图。没有引入火山伤害/封塔或手动集火。不要用于正式验收。

| 方案 | 普通波 零漏/16 | 普通累计漏 | 普通速降漏/104 | 普通速降左下 | 普通剩余路径均值 | 随机BOSS 零漏/16 | 随机累计漏 | 随机BOSS漏 | 随机速降漏/92 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 原始 | 0 | 120 | 79 | 0 | 7.8846 | 0 | 81 | 16 | 45 |
| 仅障碍 | 0 | 80 | 79 | 0 | 7.9615 | 0 | 72 | 16 | 56 |
| 仅圆环 | 0 | 108 | 62 | 52 | 12.8173 | 0 | 61 | 16 | 27 |
| 同时 | 15 | 1 | 0 | 53 | 31.1154 | 0 | 16 | 16 | 0 |

各组 pending=0；仅圆环/同时的196次落点尝试均无兜底，同时组普通路径24–38步，普通落点移动37/104，随机BOSS移动36/92。普通路径从19步变35步。隔离 V8 执行128次实测；不声称原版准确率或512/128全量正式通过。脚本及字节码测试由 PR CI 验证；脚本以严格源码标记拒绝不匹配版本，不用于长期正式算法。

下一步补地图实例证据（m0E.swf、原版会话的 barrier 数据或可信录像）、逐项实现障碍物数据层与连续落点/动态寻路、回归完整样本；随机BOSS仍每波漏1只，需另查机制。不依据通过率反推参数。

## 第三阶段：单独可测的几何模块与补充证据

- 新增 scripts/flash-airborne-geometry.cjs：纯几何圆环、独立轴扰动、最近可走格及连续子坐标修正。通过回调接收有效地形、通行及传送阵判定，不含地图硬编码、狼占位或象限配额；同距排序采用 JS 稳定 x-major 枚举，原版完全相等时的排序未确认。诊断继续按格中心模拟，不声称已实现原版连续移动或多出口调度。
- 重新读取用户上传的 BV1TEad6nErK-p1-frame-000005.webp（1920×1080），SHA-256 f070e8253b98cb992f4d313bd7b57d1da49be244f453e50bf949e27ffc8ae34e 与 portable analysis 第5帧一致；截图能看见一大两小三座火山，与原始地形块和配置尺寸吻合，未验证 barrierLib 注册。未向 GitHub 上传用户截图。
- 主仓库、固定子模块和归档来源 Jefflier/baowei-yangcun 的指定提交均未找到 m0E.swf；原始资源域名在本次执行环境 DNS 解析失败。地图实例仍需原文件或原版会话数据。
- PR 原先两处失败：第二次 random 调用偏移为77而非75；Monster.checkShift 存在 return 后不可达 jump 到方法结尾。只允许无入边/异常入口且紧跟终止指令的无条件尾部跳转，其他非法分支仍拒绝，补充反例。
- 单独扩展复测可运行 `node defense-planner/scripts/furnace-airborne-diagnostic.cjs --variant euclidean+barrier --mode ordinary --samples 512` 和 `--mode randomBoss --samples 128`。均为诊断，不等于正式评估。

本轮隔离 JS 几何单测4项通过，复跑前三个样本共24战，各组漏狼数与原诊断一致。正式引擎未改。Node 原生 CI 状态需单独查看。

## #44 合并后的基线复核

主分支 `50218c85714bf111e4994506a1fb8cf8234f2a0f`（持续伤害整数结算与预算精调）已更新。本轮重新读取该版本战斗、采样器、数据和原阵容，在隔离 V8 中运行四组各16普通+16随机BOSS，共128战；上表的零漏、累计漏、BOSS漏、速降漏、落点、路径与未结算汇总全部一致。普通波累计漏依次120/80/108/1；随机BOSS依次81/72/61/16。历史64+64联合实验仍标记为旧基线，未在新基线重跑。非原生 Node 或原版实战，等待本分支完整 CI。正式引擎与求解器不在本 PR 修改范围。
