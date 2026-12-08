'use strict';

const fs = require('node:fs');
const path = require('node:path');

const checkout = process.argv[2];
if (!checkout) throw new Error('用法：node battle-calculator/stage-site.cjs <站点目录>');

const assets = [
  'style.css', 'data.js', 'terrain-data.js', 'battle.js', 'solver-topology.js',
  'solver-evaluation.js', 'solver-seeds.js', 'solver-neighborhoods.js',
  'solver-alns.js', 'solver.js', 'stability.js', 'site-search.js', 'site-search-worker.js', 'app.js',
];
const original = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const localSearch = '<script defer src="browser-search.js"></script>';
if (!original.includes(localSearch)) throw new Error('找不到需要替换的本地求解脚本入口。');

const dist = path.resolve(checkout, 'dist');
fs.mkdirSync(dist, { recursive: true });
for (const name of assets) fs.copyFileSync(path.join(__dirname, name), path.join(dist, name));
fs.writeFileSync(path.join(dist, 'index.html'), original.replace(localSearch, '<script defer src="site-search.js"></script>'));
