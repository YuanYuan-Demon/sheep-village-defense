'use strict';
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const path = require('node:path');
const test = require('node:test');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(file, 'utf8');
const local = file => path.resolve(root, file);
const run = (script, ...args) => execFileSync(process.execPath, [local('scripts/' + script), ...args], { cwd: root });
const assets = html => [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map(m => m[1]);

test('站点构建保留页面资源、Worker 和核心脚本的相对路径', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheep-site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run('stage-site.cjs', dir);
  const dist = path.join(dir, 'dist');
  const html = read(path.join(dist, 'index.html'));
  assert.match(html, /web\/site-search\.js/);
  assert.doesNotMatch(html, /browser-search\.js/);
  for (const name of assets(html)) assert.ok(fs.existsSync(path.join(dist, name)), name);
  const worker = path.join(dist, 'web/site-search-worker.js');
  const imports = read(worker).match(/importScripts\(([\s\S]*?)\);/)[1];
  for (const [, name] of imports.matchAll(/'([^']+)'/g)) assert.ok(fs.existsSync(path.resolve(path.dirname(worker), name)), name);
  // Run both browser load orders without Node's module or require.
  for (const files of [assets(html).filter(name => name.startsWith('src/')),
    [...imports.matchAll(/'([^']+)'/g)].map(m => path.resolve(path.dirname(worker), m[1]))]) {
    const context = vm.createContext({});
    for (const file of files) {
      vm.runInContext(read(path.resolve(dist, file)), context);
      if (context.Battle) break;
    }
    const plan = context.Battle.prepare({ width: 3, height: 1, terrain: [[31,10,32]], cells: {} });
    const result = context.Battle.simulate(plan, ['dahuil'], { score: 0, difficulty: 1, spacing: 1, pathMode: 'dynamic' });
    assert.equal(result.leaks, 1);
    assert.equal(result.pending, 0);
    const descent = context.Battle.simulate(plan, ['sujiangl'], { score: 0, difficulty: 1, spacing: 1, pathMode: 'dynamic' });
    assert.equal(descent.pending, 0);
    assert.equal(descent.leaks, 1);
  }
});

test('本地服务根入口与页面目录入口均可加载白名单资源', { timeout: 15000 }, async t => {
  const child = spawn(process.execPath, [local('server/serve.cjs'), '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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
  assert.equal((await fetch(new URL('server/serve.cjs', address))).status, 404);
});

test('浏览器 Worker 中存在 module shim 但没有 require 时仍使用浏览器依赖', () => {
  const context = vm.createContext({ module: { exports: {} } });
  for (const file of ['src/data/data.js', 'src/data/terrain-data.js', 'src/simulation/battle.js']) {
    vm.runInContext(read(local(file)), context, { filename: file });
  }
  assert.equal(typeof context.Battle?.simulate, 'function');
  assert.deepEqual(Object.keys(context.module.exports), []);
});

test('迁移后的评估入口可在独立 Node 进程加载全部求解依赖', () => {
  const code = [
    "const assert = require('node:assert/strict')",
    "const BattleData = require('./src/data/data.js')",
    "delete globalThis.BattleData",
    "const TerrainData = require('./src/data/terrain-data.js')",
    "delete globalThis.TerrainData",
    "const Battle = require('./src/simulation/battle.js')",
    "assert.equal(Battle.towers, BattleData.towers)",
    "delete globalThis.Battle",
    "const LayoutSolver = require('./src/optimizer/solver.js')",
    "assert.equal(typeof LayoutSolver.evolve, 'function')",
    "delete globalThis.LayoutSolver",
    "delete globalThis.SolverEvaluation",
    "delete globalThis.SolverNeighborhoods",
    "delete globalThis.SolverTopology",
    "delete globalThis.SolverSeeds",
    "const Stability = require('./src/evaluation/stability.js')",
    "assert.equal(typeof Stability.search, 'function')",
    "assert.equal(TerrainData, Stability.terrainData)",
  ].join(';');
  execFileSync(process.execPath, ['-e', code], { cwd: root, stdio: 'pipe' });
});
