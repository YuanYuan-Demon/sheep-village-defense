'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {validateSupplemental,validatePlanner,readNodeEvidence}=require('./runtime-node-evidence.cjs');
const {validateReports}=require('./runtime-evidence.cjs');
const base='a'.repeat(40),node='v24.22.3',planner=['a','b','c','d'].map(x=>'defense-planner/tests/'+x+'.test.cjs');
const roots={data:'data/tests/source.test.cjs',audit:'tools/flash-audit/source.test.cjs',client:'game-client/tools/source.test.mts'};
const shared='data/source.json',untracked='tdsheepvillage-view/src/assets/sys_config.json';
const tracked=[...planner,...Object.values(roots),shared,'tdsheepvillage-view'];
const options={base,node,tracked};
const row=file=>({file,passed:true,code:0,rootObserved:true,processRecords:1,observed:[file,shared],
  directories:['data'],unknown:['opaque-execution-boundary:worker_threads'],untrackedObserved:[],
  testCounts:{tests:2,pass:2,fail:0,skipped:0,cancelled:0,todo:0}});
function supplemental(group) {
  const file=roots[group];
  return {schema:1,kind:'runtime-'+group+'-observations-only',group,commit:base,node,index:0,total:1,
    [{data:'discoveredDataRoots',audit:'discoveredAuditRoots',client:'discoveredClientRoots'}[group]]:1,
    files:[file],passed:1,failed:0,rows:[{...row(file),untrackedObserved:group==='data'?[untracked]:[],
      testCounts:{tests:2,pass:2,fail:0,skipped:0,cancelled:0,todo:0}}]};
}
test('supplemental observations keep directory and unknown edges, never promote untracked files to tracked edges',()=>{
  const actual=validateSupplemental(supplemental('data'),'data',options).get(roots.data);
  assert.deepEqual(actual.observed,[shared,roots.data].sort());
  assert.deepEqual(actual.directories,['data']);
  assert.deepEqual(actual.untrackedObserved,[untracked]);
  assert.ok(actual.unknown.includes('untracked-observed:'+untracked));
  assert.ok(actual.unknown.includes('opaque-execution-boundary:worker_threads'));
  assert.equal(actual.testCounts.tests,2);
});
test('supplemental validator rejects mismatched identity, incomplete groups and invalid root evidence',()=>{
  for(const mutate of [r=>r.commit='b'.repeat(40),r=>r.node='v22.0.0',r=>r.group='audit',
    r=>r.kind='runtime-observations-only',r=>r.total=2,r=>r.index=1,r=>r.discoveredDataRoots=0,
    r=>r.files=[],r=>r.failed=1,r=>r.rows=[],r=>r.rows[0].file=roots.audit,
    r=>r.rows[0].rootObserved=false,r=>r.rows[0].processRecords=0,r=>r.rows[0].code=1,
    r=>r.rows[0].observed.push(untracked),r=>r.rows[0].directories.push('../private'),
    r=>r.rows[0].untrackedObserved.push(shared),r=>r.rows[0].untrackedObserved.push('C:/private'),
    r=>delete r.rows[0].untrackedObserved,r=>r.rows[0].unknown.push(null),r=>r.rows[0].testCounts.skipped=1,
    r=>r.rows[0].testCounts.pass=1,r=>r.rows[0].testCounts.todo=1,r=>delete r.rows[0].testCounts.cancelled]){
    const report=supplemental('data');mutate(report);assert.throws(()=>validateSupplemental(report,'data',options));
  }
  assert.throws(()=>validateSupplemental(supplemental('data'),'browser',options));
});
const plannerReports=()=>planner.map((file,index)=>({schema:1,kind:'runtime-observations-only',
  commit:base,node,index,total:4,discoveredPlannerRoots:4,files:[file],passed:1,failed:0,rows:[row(file)]}));
test('unified planner evidence retains raw untracked paths without changing the legacy projection',()=>{
  const reports=plannerReports(),file=planner[0],generated='defense-planner/generated/example.json';
  reports[0].rows[0].untrackedObserved=[generated,generated];
  const legacy=validateReports(reports,options).get(file);
  const enriched=validatePlanner(reports,options).get(file);
  assert.equal(Object.hasOwn(legacy,'untrackedObserved'),false);
  assert.deepEqual(enriched.observed,legacy.observed);
  assert.deepEqual(enriched.directories,legacy.directories);
  assert.deepEqual(enriched.testCounts,reports[0].rows[0].testCounts);
  assert.deepEqual(enriched.untrackedObserved,[generated]);
  assert.ok(legacy.unknown.every(reason=>enriched.unknown.includes(reason)));
  assert.ok(enriched.unknown.includes('untracked-observed:'+generated));
  for(const invalid of [undefined,null,[shared],['../private'],['C:/private']]){
    reports[0].rows[0].untrackedObserved=invalid;
    assert.throws(()=>validatePlanner(reports,options),/Invalid or missing untracked observations/);
  }
});
test('unified planner rejects absent or incomplete TAP counts while legacy report compatibility is unchanged',()=>{
  for(const counts of [undefined,null,{tests:0,pass:0,fail:0,skipped:0,cancelled:0,todo:0},
    {tests:2,pass:1,fail:0,skipped:1,cancelled:0,todo:0},
    {tests:2,pass:2,fail:0,skipped:0,cancelled:0,todo:1},
    {tests:2,pass:2,fail:0,skipped:0,cancelled:0},
    {tests:2,pass:1,fail:0,skipped:0,cancelled:0,todo:0}]){
    const reports=plannerReports();reports[0].rows[0].testCounts=counts;
    assert.equal(validateReports(reports,options).size,4);
    assert.throws(()=>validatePlanner(reports,options),/Invalid planner TAP counts/);
  }
});
test('downloaded exact checkout artifacts must cover all four Node environments, with browser separate',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'node-evidence-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(artifact,report)=>{
    const folder=path.join(dir,artifact);fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(report));
  };
  for(const report of plannerReports())write('runtime-dependency-shard-'+report.index,report);
  const artifacts={data:'runtime-data-observations',audit:'runtime-flash-audit-observations',client:'runtime-client-unit-observations'};
  for(const [group,artifact] of Object.entries(artifacts))write(artifact,supplemental(group));
  write('runtime-client-browser-observations',{kind:'browser-generated-observations-only'});
  const actual=readNodeEvidence(dir,options);
  assert.deepEqual(actual.counts,{regression:4,data:1,audit:1,client:1});assert.equal(actual.evidence.size,7);
  assert.equal(actual.evidence.get(roots.client).group,'client');
  fs.rmSync(path.join(dir,artifacts.client,'report.json'));
  assert.throws(()=>readNodeEvidence(dir,options),{code:'ENOENT'});
  write(artifacts.client,{...supplemental('client'),commit:'b'.repeat(40)});
  assert.throws(()=>readNodeEvidence(dir,options),/identity or coverage/);
  write(artifacts.client,supplemental('client'));
  assert.deepEqual(readNodeEvidence(dir,options),actual);
});
