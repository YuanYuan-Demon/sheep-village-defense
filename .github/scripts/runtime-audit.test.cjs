'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),
  path=require('node:path'),os=require('node:os');
const {shardFiles,traceSummary,runTest,auditRoots,parseTapCounts}=require('./runtime-audit.cjs');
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
  assert.deepEqual(result.testCounts,{tests:1,pass:1,fail:0,skipped:0,cancelled:0,todo:0});
  for(const name of Object.keys(sources))assert.ok(result.observed.includes('defense-planner/tests/'+name),name);
  assert.ok(result.unknown.includes('opaque-execution-boundary:child_process'));
  assert.ok(result.unknown.includes('opaque-execution-boundary:worker_threads'));
});

test('data, audit, client and planner roots are discovered separately; unsupported groups fail closed',()=>{
  const data='data/tests/source.test.cjs',planner='defense-planner/tests/battle.test.cjs',audit='tools/flash-audit/bytecode.test.cjs';
  assert.deepEqual(auditRoots([data,planner,audit]),[planner]);
  assert.deepEqual(auditRoots([data,planner,audit],'data'),[data]);
  assert.deepEqual(auditRoots([data,planner,audit],'audit'),[audit]);
  const client='game-client/tools/rules.test.mts';
  assert.deepEqual(auditRoots([data,planner,audit,client],'client'),[client]);
  assert.throws(()=>auditRoots([data],'browser'),/Unsupported/);
});
test('TAP summary refuses missing and duplicate counts',()=>{
  const report='# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
  assert.deepEqual(parseTapCounts(report),{tests:2,pass:2,fail:0,skipped:0,cancelled:0,todo:0});
  assert.throws(()=>parseTapCounts(report.replace('# skipped 0\n','')),/TAP count/);
  assert.throws(()=>parseTapCounts(report+'# tests 2\n'),/TAP count/);
});
test('data native trace uses repository root cwd and does not accept skipped tests',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-data-trace-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'data/tests');
  fs.mkdirSync(directory,{recursive:true});
  const file='data/tests/source.test.cjs',skip='data/tests/skip.test.cjs',resource='data/source.json';
  fs.writeFileSync(path.join(repositoryRoot,resource),'{}');
  fs.writeFileSync(path.join(repositoryRoot,file),
    "const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');test('data cwd',()=>{assert.equal(fs.readFileSync('data/source.json','utf8'),'{}');});");
  fs.writeFileSync(path.join(repositoryRoot,skip),"require('node:test')('skipped',{skip:true},()=>{});");
  const tracked=[file,skip,resource];
  const opts={repositoryRoot,tracked,group:'data',env:{...process.env,NODE_TEST_CONTEXT:'child-v8'}};
  const result=await runTest(file,path.join(temporary,'output'),opts);
  assert.equal(result.passed,true,JSON.stringify(result));
  assert.ok(result.observed.includes(resource));assert.equal(result.testCounts.pass,1);
  const skipped=await runTest(skip,path.join(temporary,'output'),opts);
  assert.equal(skipped.code,0);assert.equal(skipped.passed,false);assert.equal(skipped.testCounts.skipped,1);
  await assert.rejects(runTest(file,path.join(temporary,'output'),{repositoryRoot,tracked}),/Invalid runtime trace root/);
});

test('flash audit native trace retains repository cwd, observes dependencies, and rejects skipped tests',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-flash-audit-trace-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'tools/flash-audit');
  fs.mkdirSync(directory,{recursive:true});fs.mkdirSync(path.join(repositoryRoot,'archive'),{recursive:true});
  const file='tools/flash-audit/source.test.cjs',skip='tools/flash-audit/skip.test.cjs',resource='archive/source.swf',dependency='tools/flash-audit/helper.mjs';
  fs.writeFileSync(path.join(repositoryRoot,resource),'fixture');
  fs.writeFileSync(path.join(repositoryRoot,dependency),'export const value=2;');
  fs.writeFileSync(path.join(repositoryRoot,file),
    "const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');test('audit cwd',async()=>{assert.equal(fs.readFileSync('archive/source.swf','utf8'),'fixture');assert.equal((await import('./helper.mjs')).value,2);});");
  fs.writeFileSync(path.join(repositoryRoot,skip),"require('node:test')('skipped',{skip:true},()=>{});");
  const tracked=[file,skip,resource,dependency],opts={repositoryRoot,tracked,group:'audit',env:{...process.env,NODE_TEST_CONTEXT:'child-v8'}};
  const result=await runTest(file,path.join(temporary,'output'),opts);
  assert.equal(result.passed,true,JSON.stringify(result));assert.equal(result.testCounts.pass,1);
  assert.ok(result.observed.includes(resource));assert.ok(result.observed.includes(dependency));
  const skipped=await runTest(skip,path.join(temporary,'output'),opts);
  assert.equal(skipped.code,0);assert.equal(skipped.passed,false);assert.equal(skipped.testCounts.skipped,1);
  await assert.rejects(runTest(file,path.join(temporary,'output'),{repositoryRoot,tracked,group:'data'}),/Invalid runtime trace root/);
});

test('client native trace uses game-client cwd, observes TypeScript ESM and rejects skipped tests',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-client-trace-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'game-client/tools');
  fs.mkdirSync(directory,{recursive:true});fs.mkdirSync(path.join(repositoryRoot,'game-client/src'),{recursive:true});
  const file='game-client/tools/source.test.mts',skip='game-client/tools/skip.test.mts',
    resource='game-client/source.json',dependency='game-client/src/helper.ts',manifest='game-client/package.json';
  fs.writeFileSync(path.join(repositoryRoot,manifest),'{"type":"module"}');
  fs.writeFileSync(path.join(repositoryRoot,resource),'{}');
  fs.writeFileSync(path.join(repositoryRoot,dependency),'export const value:number=2;');
  fs.writeFileSync(path.join(repositoryRoot,file),
    "import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';test('client cwd',async()=>{assert.equal(fs.readFileSync('source.json','utf8'),'{}');assert.equal((await import('../src/helper.ts')).value,2);});");
  fs.writeFileSync(path.join(repositoryRoot,skip),"import {test} from 'node:test';test('skipped',{skip:true},()=>{});");
  const tracked=[file,skip,resource,dependency,manifest],opts={repositoryRoot,tracked,group:'client',env:{...process.env,NODE_TEST_CONTEXT:'child-v8'}};
  const result=await runTest(file,path.join(temporary,'output'),opts);
  assert.equal(result.passed,true,JSON.stringify(result));assert.equal(result.testCounts.pass,1);
  assert.ok(result.observed.includes(resource));assert.ok(result.observed.includes(dependency));
  const skipped=await runTest(skip,path.join(temporary,'output'),opts);
  assert.equal(skipped.code,0);assert.equal(skipped.passed,false);assert.equal(skipped.testCounts.skipped,1);
  await assert.rejects(runTest(file,path.join(temporary,'output'),{repositoryRoot,tracked,group:'audit'}),/Invalid runtime trace root/);
});

test('planner native audit rejects skipped and todo tests even with successful exit and observed root',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-planner-counts-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'defense-planner/tests');
  fs.mkdirSync(directory,{recursive:true});
  const files=['skip','todo','pass'].map(name=>'defense-planner/tests/'+name+'.test.cjs');
  fs.writeFileSync(path.join(repositoryRoot,files[0]),"require('node:test')('skipped',{skip:true},()=>{});");
  fs.writeFileSync(path.join(repositoryRoot,files[1]),"require('node:test')('todo',{todo:true},()=>{});");
  fs.writeFileSync(path.join(repositoryRoot,files[2]),"require('node:test')('ok',()=>{});");
  const options={repositoryRoot,tracked:files,env:{...process.env,NODE_TEST_CONTEXT:'child-v8'}};
  for(const [index,key] of [[0,'skipped'],[1,'todo']]){
    const result=await runTest(files[index],path.join(temporary,'output'),options);
    assert.equal(result.code,0);assert.equal(result.rootObserved,true);
    assert.equal(result.testCounts[key],1);assert.equal(result.passed,false);
  }
  const actual=await runTest(files[2],path.join(temporary,'output'),options);
  assert.equal(actual.passed,true);assert.equal(actual.testCounts.pass,1);
});

test('directory and glob observations retain root traversal uncertainty without inventing pattern paths',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-runtime-directories-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const repositoryRoot=path.join(temporary,'repo'),directory=path.join(repositoryRoot,'data/tests');
  fs.mkdirSync(directory,{recursive:true});
  const file='data/tests/directory.test.cjs',resource='data/config.json';
  fs.writeFileSync(path.join(repositoryRoot,resource),'{}');
  fs.writeFileSync(path.join(repositoryRoot,file),[
    "const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');",
    "test('directories',async()=>{",
    "assert(fs.readdirSync('.').includes('data'));",
    "assert((await fs.promises.readdir('.')).includes('data'));",
    "const dir=await fs.promises.opendir('data');await dir.close();",
    "assert(fs.globSync('data/*.json').includes('data/config.json')||fs.globSync('data/*.json').includes('data\\\\config.json'));",
    "const matches=[];for await(const name of fs.promises.glob(['data/*.json'],{cwd:process.cwd()}))matches.push(name.replaceAll('\\\\','/'));",
    "assert.deepEqual(matches,['data/config.json']);",
    "});"
  ].join('\n'));
  const actual=await runTest(file,path.join(temporary,'output'),{repositoryRoot,tracked:[file,resource],group:'data'});
  assert.equal(actual.passed,true,JSON.stringify(actual));
  assert.ok(actual.directories.includes('data'));
  assert.ok(actual.unknown.includes('repository-root-directory-access'));
  assert.ok(actual.unknown.includes('glob-pattern-access'));
  assert.ok(!actual.directories.some(value=>value.includes('*')));
  assert.ok(!actual.directories.includes('.'));
});
