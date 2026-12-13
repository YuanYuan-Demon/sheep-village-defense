'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {hash,outcome,compareScans,compareTraces,requireIdenticalScans}=require('../scripts/battle-determinism.cjs');
const report=(platform,rows)=>({schema:1,commit:'fixed',dirty:false,environment:{platform,node:'same'},rows});
const row=(id,sample,n)=>({id,sample,input:'fixed-input',resultHash:hash(n),outcome:{leaks:n}});
test('canonical fingerprints ignore object key order but retain numeric differences',()=>{
  assert.equal(hash({a:1,b:2}),hash({b:2,a:1}));
  assert.notEqual(hash(1),hash(1.0000000000000002));
  assert.notEqual(hash(Infinity),hash(null));
});
test('scan identifies earliest outcome difference without accepting different wave inputs',()=>{
  const a=report('win',[row('26-01',0,0),row('26-01',1,0)]);
  const b=report('linux',[row('26-01',0,0),row('26-01',1,1)]);
  const c=compareScans([a,b]);
  assert.deepEqual(c.selected,[{id:'26-01',sample:1}]);
  assert.equal(c.pairs[0].changes['26-01'].outcomeDifferences,1);
  assert.throws(()=>compareScans([a,{...b,dirty:true}]),/provenance/);
  assert.throws(()=>compareScans([a,{...b,rows:[{...b.rows[0],input:'other'},b.rows[1]]}]),/inputs/);
});
test('trace comparator finds first observed frame, including missing frames',()=>{
  const a=report('win',[{...row('26-01',1,0),frames:[[2,{count:1,hash:'a'}],[4,{count:1,hash:'b'}]]}]);
  const b=report('linux',[{...row('26-01',1,1),frames:[[2,{count:1,hash:'a'}],[3,{count:1,hash:'c'}]]}]);
  assert.equal(compareTraces([a,b]).pairs[0].waves[0].firstObservedFrame,3);
});

test('determinism reports preserve dynamic mode and reject cross-mode comparisons even with empty traces',()=>{
  const a=report('win',[row('26-01',0,0)]);
  const b=report('linux',[row('26-01',0,1)]);
  const dynamicA={...a,pathMode:'dynamic'},dynamicB={...b,pathMode:'dynamic'};
  assert.equal(compareScans([dynamicA,dynamicB]).pathMode,'dynamic');
  assert.deepEqual(compareScans([dynamicA,dynamicB]).selected,[{id:'26-01',sample:0}]);
  assert.throws(()=>compareScans([a,dynamicB]),/path modes/);
  assert.throws(()=>compareScans([a,{...b,pathMode:'unknown'}]),/Invalid report path mode/);
  assert.deepEqual(compareScans([a,{...b,pathMode:'static'}]),compareScans([a,b]));
  const emptyA={...a,rows:[]},emptyB={...b,rows:[]};
  assert.throws(()=>compareTraces([emptyA,{...emptyB,pathMode:'dynamic'}]),/path modes/);
  assert.equal(compareTraces([{...emptyA,pathMode:'dynamic'},{...emptyB,pathMode:'dynamic'}]).pathMode,'dynamic');
});

test('same-runtime gate requires full sample coverage, identical environment and exact results',()=>{
  const environment={platform:'win32',arch:'x64',node:'v24.22.3',v8:'fixed'};
  const rows=[['26-01','randomBoss',128],['26-02','ordinary',512]].flatMap(([id,mode,count])=>
    Array.from({length:count},(_,sample)=>{
      const result={leaks:0,pending:0,frames:100};
      return {id,mode,sample,input:'input-'+id+'-'+sample,result,resultHash:hash(result),outcome:outcome(result)};
    }));
  const a={...report('win',rows),environment};
  const check=(x,y)=>requireIdenticalScans([x,y],compareScans([x,y]));
  assert.doesNotThrow(()=>check(a,structuredClone(a)));
  assert.throws(()=>check(a,{...a,environment:{...environment,node:'v22.23.5'}}),/matching platform/);
  const short={...a,rows:rows.slice(0,-1)};
  assert.throws(()=>check(short,short),/all 640/);
  const different=structuredClone(a);
  different.rows[0].result.frames++;
  different.rows[0].resultHash=hash(different.rows[0].result);
  assert.throws(()=>check(a,different),/determinism failed/);
  const corrupt=structuredClone(a);
  corrupt.rows[0].result.frames++;
  assert.throws(()=>check(a,corrupt),/Invalid scan result evidence/);
});
