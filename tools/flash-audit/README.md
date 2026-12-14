# Flash 归档审计工具

本目录独立于阵容规划器。只读取已有归档，所有 SWF、AS3、P-code 和提取资源均留在仓库外。不把这些文件上传到 PR、站点或 CI 产物。结论见[客户端分析](../../docs/validation/flash-client/README.md)。

## 本地复现

在仓库根目录执行，示例环境为 Linux、Node 24.22.3、OpenJDK 21、Chromium 156。导出与索引只用 Node 标准库和 Java。FFDec 全量模式每个 JVM 允许最多 4 GiB 堆，按阶段串行。使用新建、私有、位于仓库外的目录，保留解压得到的 lib 等文件。

```bash
set -eu
umask 077
lab=$(mktemp -d)
echo "$lab"
cd tools/flash-audit
curl -fLsS https://github.com/jindrapetrik/jpexs-decompiler/releases/download/version26.6.0/ffdec_26.6.0.zip -o "$lab/ffdec.zip"
echo "91ca988d223ba111e0c73b70b2c4929e1d042083cae9c5be13bf605c5f5c2615  $lab/ffdec.zip" | sha256sum -c -
unzip -q "$lab/ffdec.zip" -d "$lab/ffdec"
node export.cjs "$lab/ffdec/ffdec.jar" "$lab/run1"
node index.cjs "$lab/run1"
node check.cjs "$lab/run1"
node catalog.cjs "$lab/run1" > "$lab/services.md"
diff -u ../../docs/validation/flash-client/services.md "$lab/services.md"
```

ZIP 摘要来自 [JPEXS 官方发行版](https://github.com/jindrapetrik/jpexs-decompiler/releases/tag/version26.6.0)。单独运行 `node export.cjs` 只核对清单。完整导出还检查 JAR、输入重名、进程状态和 FFDec 日志。输出目录已存在时会拒绝写入。失败后保留日志，重试用新目录。

- `raw/{TDSheepMain,MainClass,aux}/{as,pcode,assets}` 保存各类输出。aux 以唯一的 SWF 文件名分组，aux-input 是 187 个附属 SWF 的临时副本。原始 XML、MP3 直接按归档清单校验。提取图形、字体、位图、文本、符号映射、内嵌声音和二进制等，未渲染逐帧图集。
- `classes.json` 为逐文件的声明、导入和包限定 QName 引用。相同名称在不同 SWF 中分开保留。模块矩阵仅聚合指向主客户端已知脚本的引用。动态类名、反射、事件监听、匿名函数和默认包可能遗漏。
- `services.json` 为每个封装逐调用点的字段候选。脚本按 FFDec 26.6.0 的命名函数与字面量格式匹配，回查 P-code 名称。对战斗分支及三处确认框手工标注。不能推导完备类型、必填性、运行次数或服务端校验。切换归档或 FFDec 版本后需重新审计规则和覆盖断言。
- `assets.json` 记录导出资源路径和原始摘要，`summary.json` 记录统计。重新索引会更新这四个 JSON。check.cjs 检查覆盖、字段和 18 个方法的操作数，控制流须结合反汇编复核。

## 重复性与隔离运行

接续上面的 shell。compare.cjs 逐文件比对，字体差异只允许在内存副本中排除 TrueType 的创建时间、修改时间及相关校验字段，原始文件和摘要保持不变。

```bash
node export.cjs "$lab/ffdec/ffdec.jar" "$lab/run2"
node index.cjs "$lab/run2"
node check.cjs "$lab/run2"
node compare.cjs "$lab/run1" "$lab/run2"
npm ci --ignore-scripts --no-audit --no-fund
export CHROMIUM=/usr/bin/chromium
node ruffle.cjs
node shared-engine.cjs
```

浏览器测试单独使用本目录锁定的 Ruffle Web 与 Playwright Core。按需将 CHROMIUM 指向本机可执行文件。运行 Ruffle 前先校验输入。使用新离线浏览器上下文、虚拟域、禁用 Service Worker、外部脚本访问和外链，页面请求仅从本地允许列表响应，其余全部中止。禁止使用真实账号、会话或生产地址。网关被拦截时 Chromium 可能报告 ERR_BLOCKED_BY_CLIENT，测试另外要求请求方法、路径、请求体标记和本地资源均符合预期。该隔离限于浏览器和请求层，不是操作系统网络命名空间。shared-engine.cjs 通过临时本地 HTTP 服务加载 ESM 模块图，Node 与 Chromium 共用 shared-engine-browser.mjs 的战斗入口；浏览器只允许访问该本地服务，其他请求全部中止，不再把 ESM 当作经典脚本注入。

## 轻量回归

运行 `node --test tools/flash-audit/*.test.cjs`（仓库根目录）验证字段提取候选规则及原始 ABC 中启动和战斗生命周期的关键调用指令顺序（不证明所有分支都执行）；别名与跨方法数据流仍需人工分析。CI 只校验归档及合成样例，不上传反编译结果。完整导出、控制流核对及 Ruffle 验证仍按上文在授权的私有环境执行。

Ruffle 预期清单按初次记录的 23 项启动资源重建，等待全部资源得到本地响应及配置 POST；这仍不是资源解析完成或成功进入游戏的证明。清单强化后的浏览器测试须重新执行。
