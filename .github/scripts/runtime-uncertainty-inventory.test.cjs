'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inventory,classify}=require('./runtime-uncertainty-inventory.cjs');
const A='data/tests/a.test.cjs',B='defense-planner/tests/b.test.cjs',F='data/source.json';
function fixture(){
  const node={evidence:new Map([
    [A,{group:'data',observed:[A,F],directories:['data'],untrackedObserved:['source/config.json'],unknown:['untracked-observed:source/config.json']}],
    [B,{group:'regression',observed:[B],directories:[],untrackedObserved:[],unknown:['opaque-execution-boundary:worker_threads','future-runtime-reason']}]
  ])};
  const reports=[{rows:[{file:A,staticUnknown:['data/a.cjs: file-io','data/b.cjs: file-io'],outsideStatic:[F]},
    {file:B,staticUnknown:['defense-planner/src/b.cjs: worker','defense-planner/src/b.cjs: future-static-reason'],outsideStatic:[]}]}];
  const gitlink={proofs:[{file:A,observed:'source/config.json',gitlink:'source'}]};
  return {node,reports,gitlink};
}
test('inventory distinguishes static and runtime reasons, counts distinct roots and preserves original evidence',()=>{
  const input=fixture(),before=structuredClone(input),actual=inventory(input);
  assert.deepEqual(input,before);
  const resource=actual.categories.find(x=>x.origin==='static'&&x.category==='resource-access');
  assert.equal(resource.rootCount,1);assert.equal(resource.occurrences,2);
  const row=actual.rows.find(x=>x.file===A);
  assert.equal(row.gitlinkProofs.length,1);
  assert.ok(row.reasons.some(x=>x.reason==='untracked-observed:source/config.json'));
  assert.deepEqual(row.outsideStatic,[F]);
  assert.equal(classify('future-runtime-reason','runtime'),'other-runtime');
  for(const reason of ['repository-root-directory-access','glob-pattern-access'])assert.equal(classify(reason,'runtime'),'resource-access');
  assert.equal(classify('a.cjs: future-static-reason','static'),'other-static');
});
test('incomplete, duplicate or inconsistent inventory source is rejected',()=>{
  for(const mutate of [x=>x.reports[0].rows.pop(),x=>x.reports[0].rows.push(x.reports[0].rows[0]),
    x=>delete x.reports[0].rows[0].staticUnknown,x=>x.reports[0].rows[0].outsideStatic.push('unknown'),
    x=>x.gitlink.proofs[0].observed='source/other.json']){
    const input=fixture();mutate(input);assert.throws(()=>inventory(input));
  }
});
