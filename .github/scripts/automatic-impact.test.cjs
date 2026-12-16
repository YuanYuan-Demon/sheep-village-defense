'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selectPlan}=require('./automatic-impact.cjs');
const {analyzeGraph}=require('./dependency-graph.cjs');
const A='defense-planner/tests/new.test.cjs',B='defense-planner/tests/consumer.test.cjs',
  C='defense-planner/tests/independent.test.cjs',U='defense-planner/tests/opaque.test.cjs',
  D='data/tests/opaque.test.cjs',D2='data/tests/other.test.cjs',
  E='tools/flash-audit/fixture.test.cjs',F='game-client/tools/fixture.test.mts',
  M='defense-planner/src/simulation/grid-geometry.ts',K='defense-planner/src/simulation/battle.ts',
  N='defense-planner/tests/media.test.cjs',T='defense-planner/tests/core.test.cjs';
const sources={[A]:"require('node:test')",[B]:"require('./new.test.cjs')",[C]:"require('../src/simulation/grid-geometry.ts')",
  [U]:"require(name)",[D]:"require('node:fs')",[D2]:"require('node:test')",[E]:"require('node:test')",
  [F]:"import 'node:test'",[M]:"export const x=1",[K]:"export const x=1",[N]:"const executable='ffmpeg'",
  [T]:"require('../src/simulation/battle.ts')"};
const tracked=[...Object.keys(sources),'docs/readme.md','.github/workflows/ci.yml','game-client/src/main.ts'];
const graph=analyzeGraph(tracked,file=>sources[file]??'');
const plan=(changed,options={})=>selectPlan(changed,tracked,graph,options);
test('new unregistered test selects itself, reverse consumers and every opaque root',()=>{
  const p=plan([A]);
  assert.equal(p.strategy,'graph-test');
  assert.deepEqual(p.affected,[A,B].sort());
  assert.deepEqual(p.uncertain,[D,U].sort());
  assert.deepEqual(p.selected,[A,B,U,D,D2].sort());
  assert.equal(p.selectedRegressionCount,3);
  assert.equal(p.data,true);assert.equal(p.quick,true);
  assert.equal(p.audit,false);assert.equal(p.client,false);assert.equal(p.build,false);assert.equal(p.determinism,false);
  assert.ok(p.matrix.include.some(b=>b.files.includes(U)&&b.ffmpeg));
  assert.ok(!p.selected.includes(C));
});
test('multiple new test changes union without manual suite metadata',()=>{
  const p=plan([A,C]);
  assert.deepEqual(p.affected,[A,B,C].sort());
  assert.ok(p.selected.includes(A)&&p.selected.includes(B)&&p.selected.includes(C)&&p.selected.includes(U));
  assert.equal(p.selectedRegressionCount,4);
});
test('core, opaque, shared, mixed, deleted, CI and manual inputs retain full coverage',()=>{
  for(const [changed,options,reason] of [
    [[T],{},'core-battle-test'],[[U],{},'opaque-changed-test'],[[M],{},'production-or-mixed-input'],
    [[A,M],{},'production-or-mixed-input'],[['defense-planner/tests/removed.test.cjs'],{},'deleted-or-renamed-path'],
    [['.github/workflows/ci.yml'],{},'production-or-mixed-input'],[[],{full:true},'manual-full']
  ]) {
    const p=plan(changed,options);
    assert.equal(p.strategy,'full-fallback',reason);assert.equal(p.fallback,reason);
    assert.equal(p.selected.length,10,reason);
    for(const job of ['quick','data','audit','client','determinism','build','regression']) assert.equal(p[job],true,job);
    assert.equal(p.selectedRegressionCount,6,reason);
    const files=p.matrix.include.flatMap(b=>b.files);
    assert.equal(files.length,new Set(files).size);
    assert.deepEqual(files.sort(),[A,B,C,U,N,T].sort());
    assert.ok(p.matrix.include.some(b=>b.ffmpeg&&b.files.includes(N)));
  }
});
test('missing, failed or malformed graph falls back to all tests with media safety',()=>{
  for(const g of [null,{closure(){throw Error('broken')}},{closure(){return {dependencies:new Set(),unknown:new Set(),media:false}}}]) {
    const p=selectPlan([A],tracked,g);
    assert.equal(p.fallback,'analysis-failed');
    assert.equal(p.selected.length,10);
    assert.ok(p.matrix.include.every(b=>b.ffmpeg));
    assert.ok(p.build&&p.determinism);
  }
});
test('shadow retains broad reference and does not allow candidate omissions',()=>{
  const p=plan([A],{mode:'shadow'});
  assert.equal(p.strategy,'shadow');assert.equal(p.selected.length,10);
  assert.equal(p.selectedRegressionCount,6);
  assert.ok(p.determinism&&p.build&&p.audit&&p.client);
  assert.ok(p.candidate.every(file=>p.selected.includes(file)));
});
test('isolated source uses broad checks plus every inferred or uncertain root',()=>{
  const p=plan(['game-client/src/main.ts']);
  assert.equal(p.strategy,'isolated-source-shadow');
  assert.ok(p.client&&p.data&&p.quick);
  assert.ok(p.selected.includes(F)&&p.selected.includes(U)&&p.selected.includes(D2));
  assert.ok(!p.build&&!p.determinism);
});
test('prose and empty changes preserve gate-only behavior; unknown roots fail discovery',()=>{
  for(const files of [[],['docs/readme.md']]) {
    const p=plan(files);assert.equal(p.strategy,'prose-or-empty');assert.deepEqual(p.selected,[]);
    for(const job of ['quick','data','audit','client','determinism','build','regression']) assert.equal(p[job],false);
  }
  assert.throws(()=>selectPlan([A],[...tracked,'misc/new.test.cjs'],graph),/Unsupported test entry/);
});
test('media classification is derived from graph, including newly discovered media tests',()=>{
  const p=plan([N]);assert.equal(p.strategy,'graph-test');
  assert.ok(p.matrix.include.some(b=>b.id==='native-media'&&b.ffmpeg&&b.files.includes(N)));
  assert.ok(p.matrix.include.some(b=>b.files.includes(U)&&b.ffmpeg));
});
