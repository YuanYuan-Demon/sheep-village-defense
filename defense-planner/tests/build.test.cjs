'use strict';
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(file, 'utf8');
const local = file => path.resolve(root, file);
const run = (script, ...args) => execFileSync(process.execPath, [local('scripts/' + script), ...args], { cwd: root });
const assets = html => [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map(m => m[1]);

test('站点构建使用 ESM 页面入口并保留模块依赖路径', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheep-site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run('stage-site.ts', dir);
  const dist = path.join(dir, 'dist');
  const html = read(path.join(dist, 'index.html'));
  assert.match(html, /<script type="module" src="web\/app\.js"><\/script>/);
  assert.doesNotMatch(html, /browser-search\.js/);
  for (const name of assets(html)) assert.ok(fs.existsSync(path.join(dist, name)), name);
  const modules = [
    'web/app.js', 'web/plan-state.js', 'web/plan-storage.js', 'web/board-editor.js', 'web/map-picker.js', 'web/report-view.js', 'web/boss-playback.js', 'web/search-controller.js', 'web/board-view.js', 'web/gem-ui.js', 'web/building-ui.js', 'web/cell-editor.js', 'web/scenario-form.js', 'web/plan-io.js', 'web/site-search.js', 'web/site-search-worker.js',
    'src/data/data.js', 'src/data/terrain-data.js',
    'src/simulation/flash-astar.js', 'src/simulation/path-reservations.js',
    'src/simulation/flash-airborne-geometry.js', 'src/simulation/grid-geometry.js', 'src/simulation/terrain.js', 'src/simulation/route-graph.js', 'src/simulation/tower-attributes.js', 'src/simulation/simulation-math.js', 'src/simulation/shift-motion.js', 'src/simulation/dynamic-paths.js', 'src/simulation/damage-status.js', 'src/simulation/wolf-lifecycle.js', 'src/simulation/volcano-effects.js', 'src/simulation/wolf-skills.js', 'src/simulation/tower-combat.js', 'src/simulation/projectiles.js', 'src/simulation/battle-path-helpers.js', 'src/simulation/battle-progress.js', 'src/simulation/battle.js',
    'src/optimizer/solver-topology.js', 'src/optimizer/solver-threats.js', 'src/optimizer/solver-evaluation.js',
    'src/optimizer/solver-seeds.js', 'src/optimizer/resource-neighborhoods.js', 'src/optimizer/solver-reinforcement.js', 'src/optimizer/solver-neighborhoods.js',
    'src/optimizer/solver-alns.js', 'src/optimizer/solver-alns-policy.js',
    'src/optimizer/solver.js', 'src/evaluation/limits.js', 'src/evaluation/wave-sampling.js', 'src/evaluation/board-constraints.js', 'src/evaluation/evaluation-stats.js', 'src/evaluation/formal-review.js', 'src/evaluation/refinement-screening.js', 'src/evaluation/defense-tiebreak.js', 'src/evaluation/search-orchestration.js', 'src/evaluation/defense-objective.js', 'src/evaluation/stability.js',
  ];
  for (const file of modules) assert.ok(fs.existsSync(path.join(dist, file)), file);
  for (const file of modules) {
    const source = read(path.join(dist, file));
    assert.doesNotMatch(source, /(?:from\s+|import\s*\()\s*['"][^'"]+\.ts['"]/, file);
    const imports = [...source.matchAll(/(?:from\s+|import\s*|new URL\()\s*['"]([^'"]+)['"]/g)]
      .map(match => match[1]).filter(specifier => specifier.startsWith('.'));
    for (const specifier of imports) {
      const target = path.resolve(dist, path.dirname(file), specifier);
      assert.ok(fs.existsSync(target), file + ' -> ' + specifier);
    }
  }
});

test('本地服务根入口与页面目录入口均可加载白名单资源', { timeout: 15000 }, async t => {
  const child = spawn(process.execPath, [local('server/serve.ts'), '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const address = await new Promise((resolve, reject) => {
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk;
      const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) resolve(match[0]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('服务提前退出：' + code)));
    child.stderr.on('data', chunk => { if (chunk.length) reject(new Error(String(chunk))); });
  });
  for (const entry of ['', 'web/index.html']) {
    const url = new URL(entry, address);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    for (const name of assets(await response.text())) {
      const asset = await fetch(new URL(name, url));
      assert.equal(asset.status, 200, name);
      await asset.arrayBuffer();
    }
  }
  const moduleAssets = [
    'web/app.js', 'web/plan-state.js', 'web/plan-storage.js', 'web/board-editor.js', 'web/map-picker.js', 'web/report-view.js', 'web/boss-playback.js', 'web/search-controller.js', 'web/board-view.js', 'web/gem-ui.js', 'web/building-ui.js', 'web/cell-editor.js', 'web/scenario-form.js', 'web/plan-io.js', 'web/browser-search.js',
    'src/data/data.js', 'src/data/terrain-data.js',
    'src/simulation/flash-astar.js', 'src/simulation/path-reservations.js',
    'src/simulation/flash-airborne-geometry.js', 'src/simulation/grid-geometry.js', 'src/simulation/terrain.js', 'src/simulation/route-graph.js', 'src/simulation/tower-attributes.js', 'src/simulation/simulation-math.js', 'src/simulation/shift-motion.js', 'src/simulation/dynamic-paths.js', 'src/simulation/damage-status.js', 'src/simulation/wolf-lifecycle.js', 'src/simulation/volcano-effects.js', 'src/simulation/wolf-skills.js', 'src/simulation/tower-combat.js', 'src/simulation/projectiles.js', 'src/simulation/battle-path-helpers.js', 'src/simulation/battle-progress.js', 'src/simulation/battle.js',
    'src/optimizer/solver-topology.js', 'src/optimizer/solver-threats.js', 'src/optimizer/solver-evaluation.js',
    'src/optimizer/solver-seeds.js', 'src/optimizer/resource-neighborhoods.js', 'src/optimizer/solver-reinforcement.js', 'src/optimizer/solver-neighborhoods.js',
    'src/optimizer/solver-alns.js', 'src/optimizer/solver-alns-policy.js',
    'src/optimizer/solver.js', 'src/evaluation/limits.js', 'src/evaluation/wave-sampling.js', 'src/evaluation/board-constraints.js', 'src/evaluation/evaluation-stats.js', 'src/evaluation/formal-review.js', 'src/evaluation/refinement-screening.js', 'src/evaluation/defense-tiebreak.js', 'src/evaluation/search-orchestration.js', 'src/evaluation/defense-objective.js', 'src/evaluation/stability.js',
  ];
  for (const name of moduleAssets) {
    const asset = await fetch(new URL(name, address));
    assert.equal(asset.status, 200, name);
    await asset.arrayBuffer();
  }
  assert.equal((await fetch(new URL('server/serve.ts', address))).status, 404);
});

test('核心模块可直接 ESM 导入且不发布 globalThis 模块别名', async () => {
  const [data, battle, stability] = await Promise.all([
    import('../src/data/data.js'),
    import('../src/simulation/battle.ts'),
    import('../src/evaluation/stability.ts'),
  ]);
  assert.equal(battle.default.towers, data.default.towers);
  const geometry = await import('../src/simulation/grid-geometry.ts');
  for (const name of ['directions', 'cellKey', 'position', 'faces', 'outside']) {
    assert.equal(battle.default[name], geometry[name], name);
  }
  assert.equal(typeof stability.default.search, 'function');
  assert.equal(globalThis.BattleData, undefined);
  assert.equal(globalThis.TerrainData, undefined);
  assert.equal(globalThis.Battle, undefined);
  assert.equal(globalThis.Stability, undefined);
});

test('迁移后的评估入口可在独立 Node 进程加载全部求解依赖', () => {
  const code = [
    "const assert = require('node:assert/strict')",
    "const BattleData = require('./src/data/data.js')",
    "delete globalThis.BattleData",
    "const TerrainData = require('./src/data/terrain-data.js')",
    "delete globalThis.TerrainData",
    "const Battle = require('./src/simulation/battle.ts')",
    "assert.equal(Battle.towers, BattleData.towers)",
    "delete globalThis.Battle",
    "const LayoutSolver = require('./src/optimizer/solver.ts')",
    "assert.equal(typeof LayoutSolver.evolve, 'function')",
    "delete globalThis.LayoutSolver",
    "delete globalThis.SolverEvaluation",
    "delete globalThis.SolverNeighborhoods",
    "delete globalThis.SolverTopology",
    "delete globalThis.SolverSeeds",
    "const Stability = require('./src/evaluation/stability.ts')",
    "assert.equal(typeof Stability.search, 'function')",
    "assert.equal(TerrainData, Stability.terrainData)",
  ].join(';');
  execFileSync(process.execPath, ['-e', code], { cwd: root, stdio: 'pipe' });
});

test('planner entry has only a strict TypeScript source and emits browser JavaScript',()=>{
  assert.equal(fs.existsSync(path.join(__dirname,'../web/app.js')),false);
  assert.equal(fs.existsSync(path.join(__dirname,'../web/app.ts')),true);
  const {readBrowserModule}=require('../scripts/browser-module.ts');
  const emitted=readBrowserModule(path.join(__dirname,'../web/app.js')).toString();
  assert.match(emitted,/createScenarioForm/);
  assert.match(emitted,/createPlanIO/);
  assert.doesNotMatch(emitted,/from ['"][^'"]+\.ts['"]/);
});

test('browser asset catalog keeps local transport separate from site worker and never exposes source files',()=>{
  const {localAssets,siteAssets}=require('../scripts/browser-assets.ts');
  const local=localAssets();
  assert.equal(local.get('app.js'),'web/app.js');
  assert.equal(local.get('web/app.js'),'web/app.js');
  assert.equal(local.get('browser-search.js'),'web/browser-search.js');
  assert.equal(local.has('web/site-search-worker.js'),false);
  assert.ok(siteAssets.includes('web/site-search-worker.js'));
  assert.ok(!siteAssets.includes('web/browser-search.js'));
  assert.equal(new Set(siteAssets).size,siteAssets.length);
  assert.ok([...local.keys(),...siteAssets].every(name=>!/\.(?:ts|cjs)$/.test(name)));
  for(const name of siteAssets.filter(name=>name.startsWith('src/')))
    assert.equal(local.get(name),name);
});

test('editor and HTTP request validation do not initialize the battle or optimization engines',()=>{
  const code = [
    "const assert = require('node:assert/strict')",
    "const { registerHooks } = require('node:module')",
    "const loaded = []",
    "registerHooks({resolve(specifier,context,next){const result=next(specifier,context);loaded.push(result.url);return result}})",
    "for(const name of ['plan-state','board-editor','building-ui','board-view','cell-editor','gem-ui']) require('./web/'+name+'.ts')",
    "require('./server/search-request.ts')",
    "assert.ok(loaded.some(url=>url.endsWith('/src/evaluation/limits.ts')))",
    "assert.ok(loaded.some(url=>url.endsWith('/src/simulation/terrain.ts')))",
    "assert.deepEqual(loaded.filter(url=>/\\/(?:battle\\.ts|stability\\.ts|formal-review\\.ts|search-orchestration\\.ts|optimizer\\/)/.test(url)),[])"
  ].join(';');
  execFileSync(process.execPath,['-e',code],{cwd:root,stdio:'pipe'});
});

test('trace collection has no runtime dependency on evaluation or search',()=>{
  const code = [
    "const assert = require('node:assert/strict')",
    "const { registerHooks } = require('node:module')",
    "const loaded = []",
    "registerHooks({resolve(specifier,context,next){const result=next(specifier,context);loaded.push(result.url);return result}})",
    "const trace = require('./src/simulation/battle-trace.ts')",
    "assert.equal(typeof trace.traceWave,'function')",
    "assert.ok(loaded.some(url=>url.endsWith('/src/simulation/battle.ts')))",
    "assert.deepEqual(loaded.filter(url=>/\\/src\\/(?:evaluation|optimizer)\\//.test(url)),[])"
  ].join(';');
  execFileSync(process.execPath,['-e',code],{cwd:root,stdio:'pipe'});
});

test('plan persistence, scenario forms, reports and boss playback do not initialize the optimizer',()=>{
  for (const name of ['plan-storage','scenario-form','report-view','boss-playback']) {
    const code = [
      "const assert = require('node:assert/strict')",
      "const { registerHooks } = require('node:module')",
      "const loaded = []",
      "registerHooks({resolve(specifier,context,next){const result=next(specifier,context);loaded.push(result.url);return result}})",
      "require('./web/" + name + ".ts')",
      "assert.ok(loaded.some(url=>url.endsWith('/src/evaluation/board-constraints.ts')))",
      "assert.deepEqual(loaded.filter(url=>/\\/(?:stability\\.ts|search-orchestration\\.ts|optimizer\\/)/.test(url)),[])"
    ].join(';');
    execFileSync(process.execPath,['-e',code],{cwd:root,stdio:'pipe'});
  }
});
