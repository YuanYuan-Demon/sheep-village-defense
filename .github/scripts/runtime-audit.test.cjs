'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),
  path=require('node:path'),os=require('node:os');
const {shardFiles,traceSummary,runTest}=require('./runtime-audit.cjs');
test('shards cover every discovered file once and reject invalid shard indices',()=>{
  const files=Array.from({length:13},(_,i)=>'test-'+i);
  const actual=Array.from({length:4},(_,i)=>shardFiles(files,i,4)).flat();
  assert.deepEqual(actual.sort(),files.sort());
  assert.throws(()=>shardFiles(files,4,4),/Invalid runtime audit shard/);
  assert.throws(()=>shardFiles(files,0,0),/Invalid runtime audit shard/);
});
test('runtime trace summarizes observed paths without treating untracked or unknown as resolved dependencies',()=>{
  const file='defense-planner/tests/new.test.cjs',dep='defense-planner/src/new.ts';
  const record={schema:1,root:file,pid:1,threadId:0,loaded:[file],resolved:[dep],accessed:[dep,'generated.json'],
    directories:['data'],unknown:['opaque-execution-boundary:worker_threads']};
  const result=traceSummary(file,[record],[file,dep]);
  assert.deepEqual(result.observed,[dep,file].sort());
  assert.deepEqual(result.untrackedObserved,['generated.json']);
  assert.deepEqual(result.directories,['data']);
  assert.equal(result.rootLoaded,true);
  assert.equal(result.rootObserved,true);
  assert.equal(traceSummary(file,[],[file]).rootObserved,false);
  assert.throws(()=>traceSummary(file,[{...record,root:'wrong'}],[file]),/Malformed runtime trace/);
  assert.throws(()=>traceSummary(file,[{...record,accessed:['../private']}],[file]),/Malformed runtime trace/);
});
test('native subprocess observes CJS, dynamic ESM, file access and child/worker evidence',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-runtime-trace-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'defense-planner/tests');
  fs.mkdirSync(directory,{recursive:true});
  const sources={
    'fixture.test.cjs':"'use strict';const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');const {execFileSync}=require('node:child_process'),{Worker}=require('node:worker_threads');test('fixture',async()=>{assert.equal(require('./fixture.cjs'),1);assert.equal((await import('./fixture.mjs')).value,2);assert.equal(fs.readFileSync(path.join(__dirname,'sync.txt'),'utf8'),'sync');assert.equal(await fs.promises.readFile(path.join(__dirname,'async.txt'),'utf8'),'async');execFileSync(process.execPath,[path.join(__dirname,'child.cjs')]);await new Promise((resolve,reject)=>{const worker=new Worker(path.join(__dirname,'worker.cjs'));worker.once('error',reject);worker.once('exit',code=>code===0?resolve():reject(Error('worker '+code)));});});",
    'fixture.cjs':'module.exports=1;',
    'fixture.mjs':'export const value=2;',
    'sync.txt':'sync','async.txt':'async','child.txt':'child','worker.txt':'worker',
    'child.cjs':"require('node:fs').readFileSync(require('node:path').join(__dirname,'child.txt'));",
    'worker.cjs':"require('node:fs').readFileSync(require('node:path').join(__dirname,'worker.txt'));"
  };
  for(const [name,content] of Object.entries(sources))fs.writeFileSync(path.join(directory,name),content);
  const tracked=Object.keys(sources).map(name=>'defense-planner/tests/'+name),file=tracked[0];
  const result=await runTest(file,path.join(temporary,'output'),{repositoryRoot,tracked});
  assert.equal(result.passed,true,JSON.stringify(result));
  assert.ok(result.processRecords>=3,JSON.stringify(result));
  for(const name of Object.keys(sources))assert.ok(result.observed.includes('defense-planner/tests/'+name),name);
  assert.ok(result.unknown.includes('opaque-execution-boundary:child_process'));
  assert.ok(result.unknown.includes('opaque-execution-boundary:worker_threads'));
});
