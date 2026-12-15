'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readBrowserModule } = require('./browser-module.cjs');
const root = path.resolve(__dirname, '..');
const dist = path.resolve(process.argv[2] || root, 'dist');
const assets = [
  'web/style.css', 'web/app.js', 'web/plan-state.js', 'web/plan-storage.js', 'web/board-editor.js', 'web/map-picker.js', 'web/report-view.js', 'web/boss-playback.js', 'web/search-controller.js', 'web/board-view.js', 'web/gem-ui.js', 'web/building-ui.js', 'web/cell-editor.js', 'web/scenario-form.js', 'web/plan-io.js', 'web/site-search.js', 'web/site-search-worker.js',
  'src/data/data.js', 'src/data/terrain-data.js', 'src/simulation/flash-astar.js',
  'src/simulation/path-reservations.js', 'src/simulation/flash-airborne-geometry.js', 'src/simulation/grid-geometry.js', 'src/simulation/terrain.js', 'src/simulation/route-graph.js', 'src/simulation/tower-attributes.js', 'src/simulation/simulation-math.js', 'src/simulation/dynamic-paths.js', 'src/simulation/damage-status.js', 'src/simulation/wolf-lifecycle.js', 'src/simulation/wolf-skills.js', 'src/simulation/tower-combat.js', 'src/simulation/projectiles.js', 'src/simulation/battle-path-helpers.js', 'src/simulation/battle-progress.js', 'src/simulation/battle.js',
  'src/optimizer/solver-topology.js', 'src/optimizer/solver-evaluation.js',
  'src/optimizer/solver-seeds.js', 'src/optimizer/resource-neighborhoods.js', 'src/optimizer/solver-neighborhoods.js',
  'src/optimizer/solver-alns.js', 'src/optimizer/solver-alns-policy.js', 'src/optimizer/solver.js', 'src/evaluation/wave-sampling.js', 'src/evaluation/board-constraints.js', 'src/evaluation/evaluation-stats.js', 'src/evaluation/formal-review.js', 'src/evaluation/search-orchestration.js', 'src/evaluation/defense-objective.js', 'src/evaluation/stability.js',
];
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
