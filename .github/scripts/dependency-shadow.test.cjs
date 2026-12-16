'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {compare}=require('./dependency-shadow.cjs');
const {analyzeGraph}=require('./dependency-graph.cjs');
const {mapCruiseOutput}=require('./cruise-adapter.cjs');
const {discoverTests}=require('./test-discovery.cjs');

test('shadow identifies static outside-selection and opaque roots separately, without changing the plan',()=>{
  const A='defense-planner/tests/solver-alns.test.cjs';
  const B='defense-planner/tests/solver-alns-policy.test.cjs';
  const C='defense-planner/tests/battle-progress.test.cjs';
  const tracked=[A,B,C];
  const sources={[A]:"require('node:test')",[B]:"require('./solver-alns.test.cjs')",
    [C]:"require('./solver-alns.test.cjs'); require(name)"};
  const graph=analyzeGraph(tracked,file=>sources[file]);
  const plan={strategy:'staged-low-risk',selected:['alns'],candidate:['alns']};
  const before=structuredClone(plan);
  const result=compare([A],tracked,graph,{plan});
  assert.deepEqual(result.knownAffected,[C,B,A].sort());
  assert.deepEqual(result.knownOutsideSelected,[C]);
  assert.deepEqual(result.uncertaintyOutsideSelected,[C]);
  assert.deepEqual(plan,before);
});

test('cruiser normalizes local paths and does not pretend missing entries are resolved',()=>{
  const A='defense-planner/tests/a.test.cjs', B='defense-planner/tests/b.test.cjs';
  const M='defense-planner/src/simulation/grid-geometry.ts';
  const modules=mapCruiseOutput({modules:[{source:A,dependencies:[
    {module:'../src/simulation/grid-geometry.ts',resolved:M},
    {module:'node:test',resolved:'node:test',coreModule:true},
    {module:'./unknown',couldNotResolve:true}
  ]}]},[A,B,M],process.cwd(),[A,B]);
  assert.deepEqual([...modules.get(A).deps],[M]);
  assert.ok(modules.get(A).unknown.has('cruise-unresolved:./unknown'));
  assert.ok(modules.get(B).unknown.has('cruise-missing-entry'));
  assert.deepEqual(discoverTests([A,B,M]).regression,[A,B]);
  assert.throws(()=>mapCruiseOutput({},[A],process.cwd(),[A]),/Invalid dependency-cruiser/);
});

test('pinned public dependency-cruiser ESM API is loadable',async()=>{
  const {cruise}=await import('../ci-deps/cruise.mjs');
  assert.equal(typeof cruise,'function');
});

test('uncertainty provenance counts unique roots at the shared originating module',()=>{
  const {uncertaintyOrigins}=require('./dependency-shadow.cjs');
  const A='defense-planner/tests/a.test.cjs',B='defense-planner/tests/b.test.cjs';
  const M='defense-planner/scripts/shared.ts';
  const sources={[A]:"require('../scripts/shared.ts')",[B]:"require('../scripts/shared.ts')",[M]:"require('node:fs'); require(name)"};
  const graph=analyzeGraph(Object.keys(sources),file=>sources[file]);
  const rows=uncertaintyOrigins([A,B,A],graph);
  assert.deepEqual(rows.find(row=>row.file===M&&row.reason==='file-io'),{file:M,reason:'file-io',affectedRootCount:2,roots:[A,B]});
  assert.ok(rows.some(row=>row.file===M&&row.reason==='dynamic-module'));
  assert.ok(rows.every(row=>row.file===M));
});

test('suite evidence separates static core consumers from independent roots',()=>{
  const {suiteEvidence}=require('./dependency-shadow.cjs');
  const A='defense-planner/tests/grid-geometry.test.cjs', B='defense-planner/tests/battle-progress.test.cjs';
  const G='defense-planner/src/simulation/grid-geometry.ts', C='defense-planner/src/simulation/battle.ts';
  const sources={[A]:"require('../src/simulation/grid-geometry.ts')",[B]:"require('../src/simulation/battle.ts')",[G]:"export const x=1",[C]:"import './grid-geometry.ts'; require(name)"};
  const tracked=Object.keys(sources),graph=analyzeGraph(tracked,file=>sources[file]);
  // Use a fixture registry: the analyzer contract must not depend on current suite membership.
  const row=suiteEvidence(tracked,graph,{fixture:{tests:[A,B]}}).find(row=>row.suite==='fixture');
  assert.deepEqual(row.roots,[A,B]);
  assert.deepEqual(row.battleCoreRoots,[B]);
  assert.deepEqual(row.stabilityRoots,[]);
  assert.deepEqual(row.uncertainRoots,[B]);
  assert.ok(row.dependencies.includes(G));
});
