'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { analyzeGraph, resolvePaths } = require('./dependency-graph.cjs');
const { discoverTests } = require('./test-discovery.cjs');
const { selectPlan } = require('./impact.cjs');

const A = 'defense-planner/tests/a.test.cjs', B = 'defense-planner/tests/b.test.cjs';
const C = 'defense-planner/tests/c.test.cjs', U = 'defense-planner/tests/uncertain.test.cjs';
const M = 'defense-planner/scripts/m.cjs', N = 'defense-planner/scripts/n.js';
const D = 'data/tests/d.test.cjs', Q = 'tools/flash-audit/q.test.cjs', X = 'game-client/tools/x.test.mts';
function fixture(extra = {}) {
  const files = {
    [A]: "require('../scripts/m.cjs')",
    [B]: "require('./a.test.cjs')",
    [C]: "require('node:assert/strict')",
    [M]: "module.exports = require('./n.js')",
    [N]: "module.exports = 1",
    [D]: "require('node:test')", [Q]: "require('node:test')", [X]: "import 'node:test'",
    ...extra
  };
  const tracked = Object.keys(files);
  return { tracked, graph: analyzeGraph(tracked, file => files[file]) };
}
function plan(changed, extra = {}, options = {}) {
  const { tracked, graph } = fixture(extra);
  return selectPlan(changed, tracked, graph, options);
}
test('new test entries are discovered without a registry and unsupported locations fail closed', () => {
  const added = 'defense-planner/tests/new.test.cjs';
  const groups = discoverTests([added,A,D,Q,X,'archive/a.test.js','.github/scripts/a.test.cjs']);
  assert.deepEqual(groups.regression,[A,added]);
  assert.deepEqual(groups.data,[D]);
  assert.deepEqual(groups.audit,[Q]);
  assert.deepEqual(groups.client,[X]);
  assert.throws(() => discoverTests(['new-component/a.test.js']), /Unsupported test/);
  assert.throws(() => discoverTests(['defense-planner/tests/a.test.tsx']), /Unsupported test/);
  assert.deepEqual(plan([added],{ [added]: "require('node:test')" }).selected,[added]);
});
test('AST resolves CommonJS, ESM, re-exports, importScripts, globals and cycles', () => {
  const files = {
    [A]: "require('../scripts/m.cjs'); const value = globalThis.Value",
    [M]: "module.exports = require('./n.js')",
    [N]: "export * from './cycle.js'; globalThis.Value = 1",
    'defense-planner/scripts/cycle.js': "import './n.js'",
    'defense-planner/web/worker.js': "importScripts('../scripts/n.js')",
    'defense-planner/web/index.html': '<script src="worker.js"></script><link href="style.css">',
    'defense-planner/web/style.css': '',
    [X]: "import { x } from '../src/x.js'",
    'game-client/src/x.ts': 'export const x = 1'
  };
  const g = analyzeGraph(Object.keys(files), file => files[file]);
  for (const dep of [A,M,N,'defense-planner/scripts/cycle.js']) assert.ok(g.closure(A).dependencies.has(dep),dep);
  assert.ok(g.closure('defense-planner/web/index.html').dependencies.has(N));
  assert.ok(g.closure('defense-planner/web/index.html').dependencies.has('defense-planner/web/style.css'));
  assert.ok(g.closure(X).dependencies.has('game-client/src/x.ts'));
  assert.deepEqual([...g.closure(A).unknown],[]);
});
test('literal fixture paths are detected; opaque filesystem access remains conservative', () => {
  const f = 'data/wolves/camp.jsonl';
  const { graph } = fixture({
    [A]: "const fs=require('node:fs'); const path=require('node:path'); fs.readFileSync(path.join(__dirname,'../../data/wolves/camp.jsonl'));",
    [f]: '{}'
  });
  const c = graph.closure(A);
  assert.ok(c.dependencies.has(f));
  assert.ok(![...c.unknown].some(x => x.includes('file-io')));
});
test('unknown imports, indirect loaders, computed globals and parse errors are never proof of independence', () => {
  const { graph } = fixture({
    [U]: "const loader = require; loader(variable); import(name); globalThis[key]; require('./missing.cjs')",
    [C]: "const = ;"
  });
  assert.ok([...graph.closure(U).unknown].some(x => x.includes('dynamic-module')));
  assert.ok([...graph.closure(U).unknown].some(x => x.includes('indirect-loader')));
  assert.ok([...graph.closure(U).unknown].some(x => x.includes('computed-global')));
  assert.ok([...graph.closure(U).unknown].some(x => x.includes('unresolved-module')));
  assert.ok([...graph.closure(C).unknown].some(x => x.includes('parse-error')));
});
test('transitive source change selects actual dependents and keeps special jobs conservative', () => {
  const p = plan([N]);
  assert.equal(p.strategy,'graph-source');
  assert.deepEqual(p.affected,[A,B]);
  assert.deepEqual(p.matrix.include.flatMap(b => b.files).sort(),[A,B]);
  assert.equal(p.determinism,true);
  assert.equal(p.build,true);
  assert.equal(p.shadowRegressionCount,3);
});
test('test-only changes include reverse test dependencies and unresolved consumers', () => {
  const p = plan([A],{ [U]: "require(variable)" });
  assert.equal(p.strategy,'graph-test');
  assert.deepEqual(p.selected,[A,B,U]);
  assert.deepEqual(p.affected,[A,B]);
  assert.deepEqual(p.uncertain,[U]);
  assert.equal(p.determinism,false);
  assert.equal(p.build,false);
});
test('uncertain production consumers are selected even if no static edge reaches the changed source', () => {
  const p = plan([N],{ [U]: "const fs = require('node:fs'); fs.readFileSync(variable)" });
  assert.ok(p.selected.includes(U));
  assert.ok(!p.selected.includes(C));
  assert.equal(p.strategy,'graph-source');
  assert.ok(p.matrix.include.some(b => b.files.includes(U) && b.ffmpeg));
});
test('shared source, unknown, deleted, mixed and core-battle test changes fall back to all', () => {
  const battle = 'defense-planner/src/simulation/battle.js';
  const extra = { [battle]: 'globalThis.Battle = {}', [A]: "require('../src/simulation/battle.js')" };
  for (const [changed, reason] of [
    [[battle],'shared-or-infrastructure-input'], [[A],'core-battle-test'],
    [['unknown.txt'],'deleted-or-renamed-path'], [[A,N],'mixed-or-unknown-input'],
    [['.github/workflows/ci.yml'],'shared-or-infrastructure-input']
  ]) {
    const p = plan(changed, { ...extra, '.github/workflows/ci.yml': '' });
    assert.equal(p.strategy,'full-fallback',changed.join(','));
    assert.equal(p.fallback,reason);
    assert.equal(p.selected.length,6);
    assert.ok(p.determinism && p.data && p.audit && p.client && p.build);
  }
  assert.equal(plan(['defense-planner/scripts/new.cjs'],{
    'defense-planner/scripts/new.cjs':'module.exports = 0'
  }).fallback,'unproven-input');
});
test('manual full coverage, shadow comparison, prose and non-Node runner discovery', () => {
  const full = plan([],{}, { full:true });
  assert.equal(full.selected.length,6);
  assert.equal(full.selectedRegressionCount,3);
  assert.equal(full.matrix.include.flatMap(b => b.files).length,3);
  assert.equal(plan([N],{}, { mode:'shadow' }).selectedRegressionCount,3);
  assert.equal(plan(['README.md'],{'README.md':'# docs'}).regression,false);
  const data = plan([D]);
  assert.equal(data.data,true);
  assert.equal(data.regression,false);
  assert.equal(data.determinism,false);
  assert.equal(plan([Q]).audit,true);
  assert.equal(plan([X]).client,true);
});
test('media requirements propagate automatically without reducing native tests', () => {
  const p = plan([A],{ [A]: "require('../scripts/m.cjs')", [M]: "const exe='ffmpeg';" });
  assert.deepEqual(p.matrix.include,[{ id:'native-media', ffmpeg:true, files:[A,B] }]);
});
test('scope still uses exact base history and installs the pinned parser before analysis', () => {
  const workflow = fs.readFileSync(path.join(__dirname,'../workflows/ci.yml'),'utf8');
  const scope = workflow.split('\n  quick:\n',1)[0];
  assert.match(scope,/fetch-depth:\s*0/);
  assert.match(scope,/npm ci --prefix \.github\/ci-deps/);
  assert.match(scope,/CI_IMPACT_MODE: shadow/);
});

test('symbol binding distinguishes local window/global/self from runtime global objects',()=>{
  const {graph}=fixture({[A]:"function f(){let window=[]; const global=true; const self={ok:1}; window.push(global); return window.filter(Boolean).length+self.ok;} f();"});
  assert.equal(graph.closure(A).unknown.size,0);
  const actual=fixture({[A]:"globalThis.RealValue", [M]:"globalThis.RealValue=1"});
  assert.ok(actual.graph.closure(A).dependencies.has(M), JSON.stringify({
    consumer:[...actual.graph.nodes.get(A).globals], provider:[...actual.graph.nodes.get(M).provides],
    unknown:[...actual.graph.closure(A).unknown]
  }));
  const shadow=fixture({[A]:"function f(){const globalThis={RealValue:2};return globalThis.RealValue} f();",
    [M]:"globalThis.RealValue=1"});
  assert.ok(!shadow.graph.closure(A).dependencies.has(M));
});
test('literal and immutable const paths are resolved; dynamic reads and aliasing remain opaque',()=>{
  const asset='data/wolves/camp.jsonl';
  const prefix="const fs=require('node:fs');const path=require('node:path');const name='camp';const p=path.join(__dirname,'../../data/wolves',name+'.jsonl');";
  const known=fixture({[A]:prefix+"fs.readFileSync(p)",[asset]:'{}'}).graph.closure(A);
  assert.ok(known.dependencies.has(asset));
  assert.equal(known.unknown.size,0);
  for(const extra of ["fs.readFileSync(variable)","const alias=fs; alias.readFileSync(p)","fs.writeFileSync(p,'x')","fs.readFileSync=other"]) {
    const result=fixture({[A]:prefix+"fs.readFileSync(p);"+extra,[asset]:'{}'}).graph.closure(A);
    assert.ok([...result.unknown].some(reason=>reason.includes('file-io')),extra);
  }
});
test('dependency-cruiser output is normalized and missing roots fail closed',()=>{
  const {mapCruiseOutput}=require('./cruise-adapter.cjs');
  const root=process.cwd();
  const modules=mapCruiseOutput({modules:[{source:A,dependencies:[
    {module:'../scripts/m.cjs',resolved:M,couldNotResolve:false},
    {module:'node:fs',resolved:'fs',coreModule:true},
    {module:'./missing',couldNotResolve:true,resolved:'./missing'}
  ]}]},[A,B,M],root,[A,B]);
  assert.deepEqual([...modules.get(A).deps],[M]);
  assert.ok(modules.get(A).references.get('../scripts/m.cjs').has(M));
  assert.ok(modules.get(A).unknown.has('cruise-unresolved:./missing'));
  assert.ok(modules.get(B).unknown.has('cruise-missing-entry'));
  assert.throws(()=>mapCruiseOutput({},[A],root,[A]),/Invalid dependency-cruiser/);
});

test('dependency-cruiser public ESM API is importable from the isolated CI dependency prefix', async()=>{
  const {cruise}=await import('../ci-deps/cruise.mjs');
  assert.equal(typeof cruise,'function');
});
