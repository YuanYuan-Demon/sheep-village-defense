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

const reader='defense-planner/scripts/reader.ts', asset='archive/fixture.dat';
const imports="import * as io from 'node:fs'; import * as paths from 'node:path';";
const fixed="const archive = paths.resolve(import.meta.dirname, '..', '..', 'archive', 'fixture.dat');";
const resourceGraph = body => analyzeGraph([A,reader,asset],file =>
  file===A ? "require('../scripts/reader.ts')" : body);
test('immutable ESM reads add an exact transitive file edge without a literal path hint',()=>{
  const g=resourceGraph(imports+fixed+'const alias=archive; io.readFileSync(alias); io.statSync(archive)');
  const result=g.closure(A);
  assert.deepEqual([...result.dependencies].sort(),[A,reader,asset].sort());
  assert.deepEqual([...result.unknown],[]);
  const p=selectPlan([asset],[A,reader,asset],g);
  assert.deepEqual(p.affected,[A]);assert.equal(p.strategy,'full-fallback');
});
// Share one compiler project per fixture group, not one per negative case.
function checkReads(cases,source,check,ext='ts') {
  const files=cases.map((_,i)=>`defense-planner/scripts/case-${i}.${ext}`);
  const g=analyzeGraph([...files,asset],file=>source(cases[files.indexOf(file)]));
  files.forEach((file,i)=>check(g.closure(file),file,cases[i]));
}
test('dynamic reads, escaping namespaces, writes and enumeration retain opacity alongside known reads',()=>{
  checkReads(['io.readFileSync(process.argv[2])','const other=io','const obj={io}',
    'export {io as handle}', 'io.readdirSync(archive)', 'io.writeFileSync(archive, data)',
    'const read=io.readFileSync', 'io[method](archive)', 'import.meta.dirname = elsewhere',
    'function f(paths){ io.readFileSync(paths.resolve(import.meta.dirname,"../../archive/fixture.dat")) }'],
    extra=>imports+fixed+'io.readFileSync(archive);'+extra,(result,file,extra)=>{
      assert.ok(result.dependencies.has(asset),extra);
      assert.ok(result.unknown.has(file+': file-io'),extra);
    });
});
test('ambiguous, missing and non-portable input paths cannot discharge ESM file I/O',()=>{
  checkReads(['"../fixture.dat"','paths.resolve(process.cwd(),"archive/fixture.dat")',
    'paths.resolve(import.meta.dirname,"../../archive/not-tracked.dat")',
    'paths.resolve(import.meta.dirname,"../../archive",name)',
    'paths.resolve(import.meta.dirname,"/archive/fixture.dat")',
    'paths.resolve(import.meta.dirname,"C:fixture.dat")',
    'paths.resolve(import.meta.dirname,"..\\\\..\\\\archive\\\\fixture.dat")'],
    expr=>imports+'io.readFileSync('+expr+')',
    (result,file,expr)=>assert.ok(result.unknown.has(file+': file-io'),expr));
  const mixed=imports.replace('* as io','other, * as io')+fixed+'io.readFileSync(archive); other.readFileSync(name)';
  assert.ok(resourceGraph(mixed).closure(A).unknown.has(reader+': file-io'));
});
test('CJS path composition through the repository root is exact, not an absolute-path shortcut',()=>{
  const source="const io=require('node:fs'),p=require('node:path'),root=p.resolve(__dirname,'../..');";
  const good="p.join(root,'archive','fixture.dat')";
  checkReads([good,"'/__ci_repo__/archive/fixture.dat'","p.join(root,'..','fixture.dat')","p.join(root,dir,'fixture.dat')"],
    expr=>source+'io.readFileSync('+expr+')',(result,file,expr)=>{
      if(expr===good){assert.ok(result.dependencies.has(asset));assert.equal(result.unknown.size,0);}
      else assert.ok(result.unknown.has(file+': file-io'),expr);
    },'cjs');
});
test('mutable CommonJS path methods and escaping namespaces cannot prove fixed reads',()=>{
  const setup="const io=require('node:fs'),p=require('node:path'),root=p.resolve(__dirname,'../..');";
  const read="io.readFileSync(p.join(root,'archive','fixture.dat'));";
  checkReads(["p.join=()=>process.env.TEST_INPUT", "p['resolve']=other", 'delete p.join',
    'const alias=p; alias.join=other', 'const obj={p}', "mock.method(p,'join',other)",
    "require('path').join=other", "const q=require('path');q.resolve=other",
    "Object.defineProperty(p,'join',{value:other})", "require('node:path/win32').join=other"],
    extra=>setup+extra+';'+read,(result,file,extra)=>{
      assert.ok(result.unknown.has(file+': file-io'),extra);
    },'cjs');
  const files=[A,B,asset];
  const g=analyzeGraph(files,file=>file===A ? setup+'p.join=()=>process.env.TEST_INPUT;'+read : '');
  const result=selectPlan([B],files,g);
  assert.equal(result.strategy,'graph-test');
  assert.ok(result.selected.includes(A));
  assert.equal(selectPlan([A],files,g).fallback,'opaque-changed-test');
});
test('unresolved or unused require bindings cannot discharge an opaque filesystem import',()=>{
  checkReads(['','io.readFileSync(input)'],body=>"const io=require('node:fs');"+body,
    (result,file)=>assert.ok(result.unknown.has(file+': file-io')));
});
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
