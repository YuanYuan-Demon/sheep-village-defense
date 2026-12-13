# 巴罗村 HTML5 离线原型

独立工程，通过相对路径引用同一仓库的 defense-planner 源文件。只在有权使用归档的本地环境运行。不要发布 public/art、dist、浏览器缓存、原版音画、完整反编译结果或包含它们的安装包。资源转换不改变授权范围。

## 本地运行

已测试 Linux、Node 24.22.3、Java 21、FFmpeg 7.1.5、JPEXS FFDec 26.6.0。游戏运行时使用 Phaser 3、浏览器存储和 Web Worker。Java 和 FFmpeg 只在生成素材时需要。

在仓库根目录执行。已有校验过的 FFDec 26.6.0 时可直接设置 FFDEC_JAR 指向其完整发行包中的 ffdec.jar，跳过下载。确保 java 和 ffmpeg 在 PATH 中。

```bash
set -e
lab=$(mktemp -d)
curl -fLsS https://github.com/jindrapetrik/jpexs-decompiler/releases/download/version26.6.0/ffdec_26.6.0.zip -o "$lab/ffdec.zip"
echo "91ca988d223ba111e0c73b70b2c4929e1d042083cae9c5be13bf605c5f5c2615  $lab/ffdec.zip" | sha256sum -c -
unzip -q "$lab/ffdec.zip" -d "$lab/ffdec"
export FFDEC_JAR="$lab/ffdec/ffdec.jar"
cd game-client
npm ci
npm run assets
npm run dev
```

转换脚本校验 JAR 和实际用到的归档文件，先在临时目录生成，再校验完整清单及摘要后替换资源目录；构建也校验清单。用 FFDec 生成指定 MovieClip 的帧，再用 Sharp 生成 WebP 背景、塔和三方向狼群图集。FFmpeg 生成六个本地音效。临时文件完成后清理。完整归档审计和 AS3/P-code 导出另见 [PR #79](https://github.com/YuanYuan-Demon/sheep-village-defense/pull/79)，本工程不依赖其分支。

## 构建与验证

在 game-client 目录执行。浏览器测试会自行启动本机预览服务，默认使用 Playwright 安装的 Chromium（先执行 `npx playwright-core install chromium`），可以通过 CHROMIUM 指向其他 Chromium 可执行文件。

```bash
npm run build
npm test
npm run preview
```

离线功能限生产构建。使用 localhost 或 HTTPS 完整访问一次，等待 Service Worker 安装并接管页面，然后可在同一浏览器、同一来源重载。使用浏览器提供的安装功能添加至主屏幕。不能直接双击 dist/index.html。清理站点数据会删除进度和离线文件。Capacitor 目前只提供核心依赖、CLI 和 webDir 配置，未生成原生工程或签名安装包。

## 战斗回放

Worker 按批推进共享战斗生成器，主线程低水位请求下一批；暂停时不再拉取，撤回终止线程且不结算。`node --test tools/replay-stream.test.mts` 可独立验证批边界和共享引擎结果一致性。现阶段没有长波次实测性能结论。

## 操作

- 选择下方塔卡，再点绿色空格。点已有塔可查看参考射程、升 5 级或拆除。不能封死入口至村口的通路。
- 点击推荐布阵可试算候选，确认后才会替换布局。出战后可暂停、切换速度、撤回。零漏狼时进入下一波。
- 进度自动存到浏览器 IndexedDB；采用版本检查，跨标签页冲突时须刷新，禁止静默覆盖。战斗中刷新会回到出战前的布阵。问号菜单可以重置本局。
- 规则证据和当前限制见[阶段验证记录](VALIDATION.md)。

CI 使用 `node tools/test-art.mjs` 生成合成测试素材（拒绝覆盖现有素材），不发布构建产物。`node --test tools/rules.test.mts` 测试存档结构和资源清单。存档兼容版本变化时须显式迁移。长回放分批传输及原生存储后端留待后续独立阶段。
