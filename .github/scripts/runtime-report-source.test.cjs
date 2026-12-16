'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {eligibleRuns,hasCompleteArtifacts,retrieveEvidence}=require('./runtime-report-source.cjs');
const repository='owner/repo',base='a'.repeat(40),now=Date.parse('2026-01-01T00:00:00Z');
const run=(id,extra={})=>({id,event:'push',head_branch:'main',head_sha:base,status:'completed',conclusion:'success',
  repository:{full_name:repository},head_repository:{full_name:repository},...extra});
const artifacts=()=>Array.from({length:4},(_,i)=>({name:'runtime-dependency-shard-'+i,expired:false,size_in_bytes:100,
  expires_at:'2026-01-15T00:00:00Z'}));
const tracked=Array.from({length:4},(_,i)=>'defense-planner/tests/'+i+'.test.cjs');
const options={repository,base,tracked};
test('only exact-base successful same-repo main push and manual audit runs are eligible',()=>{
  const input=[run(10),run(9,{event:'workflow_dispatch'}),run(8,{event:'pull_request'}),
    run(7,{head_sha:'b'.repeat(40)}),run(6,{head_branch:'feature'}),run(5,{status:'in_progress'}),
    run(4,{conclusion:'failure'}),run(3,{head_repository:{full_name:'fork/repo'}}),
    run(2,{repository:{full_name:'other/repo'}}),run('1')];
  assert.deepEqual(eligibleRuns(input,options).map(x=>x.id),[10,9]);
  assert.throws(()=>eligibleRuns(input,{...options,base:'bad'}),/Invalid/);
  assert.throws(()=>eligibleRuns(null,options),/Malformed/);
});
test('each shard artifact must be unique, nonempty and unexpired',()=>{
  assert.equal(hasCompleteArtifacts(artifacts(),now),true);
  for(const mutate of [a=>a.pop(),a=>a.push({...a[0]}),a=>a[0].expired=true,a=>a[0].size_in_bytes=0,
    a=>a[0].expires_at='2025-12-31T23:59:59Z',a=>a[0].expires_at='invalid']){
    const a=artifacts();mutate(a);assert.equal(hasCompleteArtifacts(a,now),false);
  }
});
function writeShard(directory,index,overrides={}) {
  const shard=path.join(directory,'runtime-dependency-shard-'+index),file=tracked[index];
  const report={schema:1,kind:'runtime-observations-only',commit:base,node:process.version,index,total:4,
    discoveredPlannerRoots:tracked.length,files:[file],passed:1,failed:0,
    rows:[{file,passed:true,code:0,rootObserved:true,processRecords:1,observed:[file],directories:[],unknown:[]}],...overrides};
  fs.mkdirSync(shard,{recursive:true});fs.writeFileSync(path.join(shard,'report.json'),JSON.stringify(report));
}
test('expired or partially downloaded runs fall through to another exact-base complete run',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-report-source-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'evidence'),attempts=[];
  const result=retrieveEvidence({...options,now,directory,log:()=>{},
    listRuns:()=>[run(10),run(9),run(8,{event:'workflow_dispatch'}),run(7,{event:'pull_request'})],
    listArtifacts:id=>id===10?artifacts().slice(0,3):artifacts(),
    download:(id,target)=>{attempts.push(id);for(let i=0;i<(id===9?2:4);i++)writeShard(target,i);}
  });
  assert.deepEqual(result,{id:8,event:'workflow_dispatch'});assert.deepEqual(attempts,[9,8]);
  assert.deepEqual(fs.readdirSync(temp),['evidence']);assert.equal(fs.readdirSync(directory).length,4);
});
test('failed download publishes no partial report and no eligible run uses static fallback',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-report-source-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'evidence');
  const result=retrieveEvidence({...options,now,directory,log:()=>{},listRuns:()=>[run(9),run(8,{event:'pull_request'})],
    listArtifacts:()=>artifacts(),download:(id,target)=>{writeShard(target,0);throw Error('network error');}});
  assert.equal(result,null);assert.equal(fs.existsSync(directory),false);assert.deepEqual(fs.readdirSync(temp),[]);
});
test('actual workflows trigger automatic main reports and use the verified source selector',()=>{
  const github=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(github,'workflows',f),'utf8');
  const audit=read('runtime-dependency-audit.yml'),ci=read('ci.yml');
  assert.match(audit,/on:\r?\n  push:\r?\n    branches: \[main\]/);
  assert.match(audit,/workflow_dispatch:/);
  assert.match(audit,/cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}/);
  assert.match(ci,/actions: read/);
  assert.match(ci,/run: node \.github\/scripts\/runtime-report-source\.cjs/);
  assert.match(ci,/\.github\/scripts\/runtime-report-source\.test\.cjs/);
});

test('complete downloads with invalid report content fall through before publishing',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-report-source-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'evidence'),attempts=[];
  const result=retrieveEvidence({...options,now,directory,log:()=>{},listRuns:()=>[run(10),run(9),run(8)],
    listArtifacts:()=>artifacts(),download:(id,target)=>{
      attempts.push(id);
      for(let i=0;i<4;i++)writeShard(target,i,id===9&&i===3?{commit:'b'.repeat(40)}:{});
      if(id===10)fs.writeFileSync(path.join(target,'runtime-dependency-shard-0','report.json'),'{invalid');
    }});
  assert.deepEqual(attempts,[10,9,8]);assert.deepEqual(result,{id:8,event:'push'});
  assert.deepEqual(fs.readdirSync(temp),['evidence']);
  const {readEvidence}=require('./runtime-evidence.cjs');
  assert.equal(readEvidence(directory,{base,tracked}).size,4);
});
test('invalid reports never publish and retrieval is bounded to three eligible runs',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-report-source-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'evidence'),attempts=[];
  const result=retrieveEvidence({...options,now,directory,log:()=>{},listRuns:()=>[run(10),run(9),run(8),run(7)],
    listArtifacts:()=>artifacts(),download:(id,target)=>{
      attempts.push(id);
      for(let i=0;i<4;i++)writeShard(target,i,id!==7&&i===0?{failed:1}:{});
    }});
  assert.equal(result,null);assert.deepEqual(attempts,[10,9,8]);
  assert.equal(fs.existsSync(directory),false);assert.deepEqual(fs.readdirSync(temp),[]);
});
