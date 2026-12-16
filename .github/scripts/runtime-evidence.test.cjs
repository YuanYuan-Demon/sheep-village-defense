'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateReports,augmentGraph}=require('./runtime-evidence.cjs');
const base='a'.repeat(40),node='v24.22.3';
const A='defense-planner/tests/a.test.cjs',B='defense-planner/tests/b.test.cjs',
  C='defense-planner/tests/c.test.cjs',D='defense-planner/tests/d.test.cjs',
  NEW='defense-planner/tests/new.test.cjs',P='defense-planner/scripts/actual.ts',
  Q='defense-planner/scripts/transitive.ts',F='defense-planner/layouts/a.json',
  F2='defense-planner/layouts/new.json';
const roots=[A,B,C,D],tracked=[...roots,P,Q,F];
const reports=()=>roots.map((file,index)=>({schema:1,kind:'runtime-observations-only',commit:base,node,index,total:4,
  discoveredPlannerRoots:4,files:[file],passed:1,failed:0,
  rows:[{file,passed:true,code:0,rootObserved:true,processRecords:1,observed:file===A?[A,P,F]:[file],
    directories:file===A?['defense-planner/layouts']:[],unknown:file===A?['opaque-execution-boundary:worker_threads']:[]}]}));
const valid=rows=>validateReports(rows,{base,tracked,node});
test('exact base reports cover every discovered root once',()=>{
  const evidence=valid(reports());assert.deepEqual([...evidence.keys()],roots);
  assert.deepEqual(evidence.get(A).observed,[F,P,A].sort());
});
test('stale, incomplete, wrong Node or failed shard reports are rejected',()=>{
  for(const modify of [r=>r.pop(),r=>r[0].commit='b'.repeat(40),r=>r[0].node='v22.0.0',
    r=>r[0].failed=1,r=>r[0].rows[0].passed=false,r=>r[0].rows[0].rootObserved=false,
    r=>r[1].index=0,r=>r[0].rows[0].file=B,r=>r[0].rows[0].observed.push('outside.txt'),
    r=>r[0].rows[0].directories.push('../private')]){
    const rows=reports();modify(rows);assert.throws(()=>valid(rows));
  }
});
const graph={closure(file){return {dependencies:new Set([file,...(file===P?[Q]:[])]),
  unknown:new Set(file===A?['original-unknown']:file===P?['transitive-unknown']:[]),media:file===P};}};
test('observed edges include current transitive dependencies and directory additions, never remove unknowns',()=>{
  const enriched=augmentGraph(graph,valid(reports()),[...tracked,NEW,F2]);
  const actual=enriched.closure(A);
  assert.deepEqual([...actual.dependencies].sort(),[A,P,Q,F,F2].sort());
  assert.ok(actual.unknown.has('original-unknown')&&actual.unknown.has('transitive-unknown'));
  assert.ok([...actual.unknown].some(reason=>reason.includes('opaque-execution-boundary:worker_threads')));
  assert.equal(actual.media,true);
  assert.deepEqual(enriched.closure(NEW),graph.closure(NEW));
  assert.deepEqual(graph.closure(A).dependencies,new Set([A]));
});
test('missing previously observed path is retained as positive edge and uncertainty',()=>{
  const enriched=augmentGraph(graph,valid(reports()),tracked.filter(f=>f!==P));
  const actual=enriched.closure(A);
  assert.ok(actual.dependencies.has(P));assert.ok([...actual.unknown].some(reason=>reason.includes('runtime-observed-missing-head')));
});
test('runtime-only reverse dependency is selected and never subtracts original candidates',()=>{
  const {selectPlan}=require('./automatic-impact.cjs');
  const rows=reports();
  rows[0].rows[0].observed=[A,B];rows[0].rows[0].directories=[];rows[0].rows[0].unknown=[];
  const staticGraph={closure(file){return {dependencies:new Set([file]),unknown:new Set(),media:false};}};
  const original=selectPlan([B],tracked,staticGraph);
  const enriched=selectPlan([B],tracked,augmentGraph(staticGraph,valid(rows),tracked));
  assert.deepEqual(original.selected,[B]);assert.deepEqual(enriched.selected,[A,B]);
  assert.ok(original.selected.every(file=>enriched.selected.includes(file)));
});
