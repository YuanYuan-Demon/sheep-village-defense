# 离线客户端研究 01 · 启动边界与本地状态

基线为 `34b4149`，输入来自仓库的怀旧版归档。可复现入口见[工具说明](../../../tools/flash-audit/README.md)，另见[116 个服务及字段](services.md)、[离线架构与验收计划](plan.md)。

**结论**　[R] 在断网的浏览器上下文中，启动器能读取主客户端和启动资源，同时尝试获取系统配置。[B] 进入主场景还依赖玩家与地图数据。现有 Flash 本地存储只发现偏好和广播时间。[P] 离线版应以本地玩家状态、配置和战斗结算作为首个开发目标。[U] 未获得任何原服响应，无法从客户端唯一确定发奖、进度或掉落算法。

## 证据口径

- **[B] 字节码**　以 FFDec P-code 的方法、常量、属性和分支定位。文中的类名省略 com.kingdowin.TDSheep。复核时按类名定位文件，再查方法内的 pushstring、getproperty、callproperty 等指令。AS3 为反编译重建文本。标为“静态候选”的字段来自重建表达式，不能由此认定为实际数据包。
- **[R] 实测**　注明运行对象、输入和观测终点。工具输出、原版启动与求解器运行分别记录。
- **[P] 推测或设计**　可替换的解释、产品选择或开发方案。
- **[U] 未知**　没有充分证据的服务端规则、平台行为和运行路径。

## [R] 输入与复现结果

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| MainClass.swf | 969585 | `428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44` |
| TDSheepMain.swf | 99847 | `ba2b41ba47639aadda75438314cf32698840ec79d4ec0a041ef2237c7b9bb07e` |

229 个清单条目的长度和 SHA-256 均匹配，包括 189 SWF、5 XML、35 MP3。这只能证明与当前归档一致。[U] 未取得发行方独立签名。

Linux、OpenJDK 21.0.13、FFDec 26.6.0 两次独立导出。每次主客户端 413 份、启动器 33 份、其余 187 个 SWF 共 1,768 份。共 2,214 对 AS3/P-code，逐一同名、非空，两次所有脚本均逐字节相等。188 个 SWF 导出脚本，loadingAD_001.swf 未导出脚本。含 TweenGroup 内额外的 ReverseProxy 声明，共 2,215 个类或接口声明，跨文件按脚本路径去重为 1,631 个名称。启动器的 33 个名称在主客户端均有同名项，其中 TDSheepMain 和 GlobalDataGetValue 重建文本有差异。分析入口采用启动器版本，业务调用统计只计主客户端。没有验证重编译等价性。

| 提取类型 | 文件数 |
| --- | ---: |
| 形状 / 变形形状 | 7,107 / 22 |
| 文本 / 图像 | 407 / 17 |
| 字体 / 符号映射 | 27 / 188 |

7,768 个文件中 7,741 个逐字节相等。27 个 TTF 仅 head 表的创建和修改时间及相关校验字段不同。compare.cjs 检查其余全部字节。原始摘要保留在本地。两次 classes.json、services.json、summary.json 一致。

## [B] 主客户端静态依赖

每行按源脚本对目标脚本的包限定 QName 引用去重，只列跨模块边。数字为引用关系数。类级引用、导入和附属 SWF 归属见生成的 classes.json。事件、字符串查找、共享 ApplicationDomain 下同名定义的实际解析顺序未被穷举。

| 模块 | 脚本 | 主要职责 | 跨模块引用 |
| --- | ---: | --- | --- |
| main | 4 | 引导与动态加载 | ado 10、rpc 3、module 4、test 2、ui 4、command 1、events 1、utils 3 |
| ado | 6 | 全局数据和配置转换 | command 4、rpc 1、utils 1 |
| command | 53 | 地图、单位、道具等数据和管理器 | ado 26、module 26、ui 3、utils 10、rpc 1、main 2 |
| module | 195 | 规则、地图、战斗、任务和面板逻辑 | ui 446、utils 317、ado 290、command 181、rpc 87、test 48、events 31、sound 12、main 10 |
| ui | 114 | 舞台、面板与地图显示层 | utils 191、module 182、ado 133、command 50、rpc 25、events 14、test 10、main 6 |
| rpc | 6 | 通信、回调、XML 与本地偏好 | ado 9、test 4、events 3、module 3、ui 3、utils 1、sound 1 |
| events | 3 | 事件与分发器 | 未见跨模块静态边 |
| sound | 3 | 音乐和音效 | ado 3、rpc 1、test 1、utils 1 |
| utils | 25 | 显示工具与补间 | ado 5、ui 1 |
| test | 4 | 调试显示和按键等运行路径 | module 24、ui 17、command 14、ado 8、utils 6、rpc 6、main 3、events 2 |

[P] module 与 ui 大量互相调用。按功能划分纯状态与显示接口，避免照搬这组环依赖。test 包含运行时调用，不能单凭名称删去其行为。

## 初始化与远程依赖

**[B] 启动顺序**

1. TDSheepMain.init 从加载参数取资源根、语言、平台和会话，建立通信对象。initLoadingPNG、initLoadingSWF 加载广告和语言相关界面。
2. InitLoad.onInitXML_complete 发起两条异步路径。loadXMLData 按表逆序读 XML，非国际分支跳过 index 大于 1 的项。loadSWFData 再按表逆序装入共享域，记录 index 为 1 的主 MovieClip。另一条 initServiceData 调用 sys.get_config。
3. re_selectSysInfo 读取 data.building.tower、wall、bullet、version_ctrl、ploy 等，调用 user.get。re_initUserInfo 从 data 构建 UserData，读取 properties、slaves、mix_gem、每日礼物与顶层 task。若 wolfs_unlock_lv 为真值，先请求 user.get_camp，re_camp 在有数据时继续，否则初始化路径可直达 user.get_umap。地图回调把 data 写入当前地图。
4. InitLoad.startGame 将两路完成计数。计数等于 2 且尚未启动时调用主 MovieClip.init。MainClass.init 交给 MainSwitch，MainClass.startGame 注册字体、创建舞台并初始化引导。

**[B] 客户端协议边界**

RemotingConnect 使用 NetConnection 与 AMF3，入口名 http_api。SendAndSelect.sendAndSelectService 以 gateway_key、method、params、json 组织参数，RpcStaticCall.JSON_TAG 在该入口为字符串 false。公共 params 包含 actionID、pf、xc_publish。仅 ACTION_1002 封装启用自动补 uid，部分业务也会显式给出 uid。actionID 是关联单次回调的标识，和 ACTION_1001 等方法常量分开处理。

reCheckFun 读取 server_now（Date）、method、params.actionID 与 return_code。找到挂起项且返回码为 0 时，先调用回调，再派发 BROADCAST_ALL，否则走 ERROR_BROADCAST，正常处理结束删除挂起项。空对象和特定引导状态可提前返回。业务回调还会读 data、回显的 params 以及顶层 task。不能将客户端读字段列表视为服务端必填表。

GuideCall.getReturnData 在引导分支查 GuideData，存在本地模拟返回。sendAndSelectService 对 ACTION_1038 和 ACTION_1002 有例外。[U] 未验证引导可脱离启动会话独立运行。InterfaceJS 还涉及网页支付和社交调用，这些能力不属于本次离线实测。

**[B] 服务覆盖**　保留全部 116 个常量与封装，包括 11 个 ACTTON 拼写。113 个封装在主客户端有 177 处直接调用。store.score_exchange_property、dmap.get_rewards、dmap.format_dmap_gifts 未见直接调用，动态调用未知。完整索引分开列出常量、业务键和回调读取候选。未发起任何真实服务请求。

## [B] 行为追踪与 [U] 服务端缺口

以下为静态读取。未在原版会话中实际运行这些业务。

| 功能与定位 | 客户端可复核行为 [B] | 未知 [U] |
| --- | --- | --- |
| 战斗 GameMap.startFight、MapTimer.action | 检查波次就绪、临时物和路径，启动波次。逻辑基准 40 ms。怪物移动后按计数模 5 的相位衰减或触发技能，再处理塔、陷阱、障碍、弹丸及延迟回调。返回阶段有分支。详见[战斗调度记录](../Flash战斗调度复原记录.md) | 原服波次生成、随机种子及结算复算 |
| 结算 GameMap.endFight、passFight、nextWave | 普通图 umap.pk_wolfs 传 sign，按条件附消耗、漏狼数及列表等。跳过路径另发 pass。回调读 data.umap 的 score、status、unlimited_award、wolfs。梦境使用 data.dmap，读取 buildings、gold、dp、killed_sum、exp 等。营地另有分支 | 跨波积分、失败惩罚、掉落分布和校验规则 |
| 建造 Tower、Trap、Wall.sendBuild | 普通图 umap.create_building 使用 place、bid、btype，塔另含 slave_ids。防守图和梦境各有封装。Tower.startBuild 从零级开始，读 data.done_time 并处理显示货币 | 权威耗时、价格校验与并发占格 |
| 升级 Tower.sendUpgrade、startUpgrade | 普通图传 place、slave_ids、rise_lev。回调读 params.rise_lev 和 data.done_time，后者按 Date 处理，有空值回退 | 加速、取消、跨设备时间冲突 |
| 宝石 Tower.startGem、ToolsPanelFun.group_resultFun | 镶嵌按 place 和 gem_id，回调扣新宝石、返旧宝石。合成调用 user.mixtrue_gem，结果处理扣三加一，getMixGemGold 计算 base + min(次数,max) × val | 服务端成功率、次数重置和上限策略 |
| 背包 ToolsUIListFun.re_use_giftbag | 玩家 properties 用于初始化。礼包传 bag_id、bag_name，返回 data 有值时按类型展示并减库存。卡片另传 card_id、card_name | 堆叠、溢出、礼包抽取及补偿 |
| 奖励 BaseTask.taskComplete、openReward | 检查 needLevel，发送 name、node。成功回调推进任务，用 taskData.reward 展示奖励。登录、在线、活动各有独立封装 | 任务有效性、重复领取和跨日边界 |
| 解锁 GameMapPanelFun.check_isUse、check_isPass、GameMap.loadWave | 遍历 pass_by，在 pass_mids 中逐一查找，并检查 need_lev。局部结果初值为 false，空前置列表不能直接推为满足。当前普通自有地图分数达上限时存在切换首领列表的路径 | 初始地图特例、胜利写回 pass_mids 的时机与新图发放 |
| 存档 ShareSave.init、load、save、saveBroadcast | SharedObject 的 save 对象读写 sound、music、speedup、broadcast，加速还受等级限制。登录读取的财产、地图和建筑未见在这里落盘 | 服务端存储结构、同步、回档与迁移机制 |

## [R] 验证记录与限制

- Ruffle Web 0.8.0、Playwright Core 1.66.0、Chromium 156.0.8078.79。无网络命名空间权限，采用浏览器离线上下文与请求白名单。首次在收到 POST 时过早停止，另一次在资源加载中超时。改用 Canvas 并等待地形资源后通过。23 个本地归档文件得到响应，包括启动器、广告、加载界面、4 个 XML、主客户端与 15 个界面资源。另加载播放器 JS 和 WASM。唯一拦截项为 POST /gateway/，请求体含 http_api 和 sys.get_config。仅匹配字节标记，未伪造返回。未验证登录、实际入场或原版战斗。
- Node 24.22.3 与上述离线 Chromium 使用同一求解器源码和预设地图，依次送入 dahuil、xiaohuil。两端 simulate 与 playBattle 的最终对象一致，445 帧，击败 2、漏过 0、待结算 0。只证明此样例的共享执行能力。
- 数据测试 9/9，站点构建通过。CI 轻量文件加 flash-*.test.cjs 和 battle-*.test.cjs 共 254/254，跳过 0。额外启动的 Linux 全套回归在搜索用例期间会话中断，无最终汇总。Windows Node 24 完整验收以 PR CI 为准。
