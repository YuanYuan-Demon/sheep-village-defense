import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBrowserModule } from './browser-module.ts';
import { siteAssets as assets } from './browser-assets.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(process.argv[2] || root, 'dist');
for (const name of assets) {
  const target = path.join(dist, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, readBrowserModule(path.join(root, name)));
}
const appPath = path.join(dist, 'web/app.js');
const app = fs.readFileSync(appPath, 'utf8');
const localSearch = "from './browser-search.js'";
if (!app.includes(localSearch)) throw new Error('找不到需要替换的本地搜索模块入口。');
fs.writeFileSync(appPath, app.replace(localSearch, "from './site-search.js'"));
const original = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const html = original.replace(/(src|href)="(style\.css|app\.js)"/g, '$1="web/$2"');
fs.writeFileSync(path.join(dist, 'index.html'), html);
console.log('站点构建完成：' + dist);
