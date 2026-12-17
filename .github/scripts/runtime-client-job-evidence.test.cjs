'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {validateBrowserArchive,clientJobEvidence}=require('./runtime-client-job-evidence.cjs');
const {joinObservations,chunkRecord}=require('./runtime-browser-build-map.cjs');
const base='a'.repeat(40),entry='game-client/tools/browser-test.mjs',main='game-client/src/main.ts',worker='defense-planner/src/simulation/battle.ts',unit='game-client/tools/rules.test.mts';
function fixture(t){
  const repositoryRoot=fs.mkdtempSync(path.join(os.tmpdir(),'client-job-'));
  t.after(()=>fs.rmSync(repositoryRoot,{recursive:true,force:true}));
  const distRoot=path.join(repositoryRoot,'game-client/dist');
  fs.mkdirSync(path.join(distRoot,'assets'),{recursive:true});
  const names=['index.html','assets/main.js','assets/worker.js','sw.js'];
  for(const name of names)fs.writeFileSync(path.join(distRoot,name),name);
  const tracked=[entry,main,worker,unit],options={base,tracked,repositoryRoot};
  const browser={schema:1,kind:'browser-generated-observations-only',commit:base,node:process.version,entry,
    requests:4,responses:4,failed:0,unknown:{'non-http-resource':2},sourceMapping:'unresolved',coverage:'playwright-context-positive-observations',
    generatedPaths:names.map(name=>({path:'game-client/dist/'+name,kinds:['request'],statuses:[200]}))};
  const records=[{schema:1,commit:base,node:process.version,chunks:[[names[1],main,'main'],[names[2],worker,'worker']].map(([file,source,kind])=>
    chunkRecord({type:'chunk',fileName:file,code:file,modules:{[path.join(repositoryRoot,source)]:{}}},{repositoryRoot,tracked:new Set(tracked),kind}))}];
  const source=joinObservations({browser,records,repositoryRoot,distRoot,tracked,commit:base});
  fs.rmSync(distRoot,{recursive:true,force:true});
  return {archive:{browser,source,records},options};
}
test('archived browser source report is recomputed consistently without original dist bytes',t=>{
  const {archive,options}=fixture(t);
  const {failedRequests,...validated}=validateBrowserArchive(archive,options);
  assert.deepEqual(validated,archive.source);assert.equal(failedRequests,0);
  for(const mutate of [a=>a.browser.commit='b'.repeat(40),a=>a.browser.entry=unit,a=>a.browser.generatedPaths.pop(),
    a=>a.browser.generatedPaths[0].path='game-client/dist/../private',a=>a.source.rows.pop(),
    a=>a.source.rows[1].sha256='b'.repeat(64),a=>a.source.rows[1].sources.push(unit),
    a=>a.source.browserUnknown={},a=>a.records[0].node='wrong',a=>a.source.rows[0].unknown={}]) {
    const bad=structuredClone(archive);mutate(bad);assert.throws(()=>validateBrowserArchive(bad,options));
  }
});
test('client job union retains browser and Node provenance without adding browser edges to unit roots',t=>{
  const {archive,options}=fixture(t),browser=validateBrowserArchive(archive,options);
  const node={evidence:new Map([[unit,{group:'client',observed:[unit],directories:['game-client/src'],unknown:['opaque']}],
    ['data/tests/a.test.cjs',{group:'data',observed:['data/source.json'],directories:[],unknown:[]}]])};
  const before=structuredClone(node);
  const job=clientJobEvidence(node,browser);
  assert.deepEqual(job.dependencies,[entry,main,unit,worker].sort());
  assert.deepEqual(job.nodeRoots,[unit]);assert.deepEqual(job.directories,['game-client/src']);
  assert.ok(job.unknown.includes('browser-event:non-http-resource'));
  assert.ok(job.unknown.includes(unit+': opaque'));
  assert.deepEqual(job.unmappedArtifacts,['game-client/dist/index.html','game-client/dist/sw.js']);
  assert.deepEqual(node,before);
});

test('client job retains failed browser requests as explicit unknown evidence',t=>{
  const {archive,options}=fixture(t);archive.browser.failed=2;
  const browser=validateBrowserArchive(archive,options);
  const job=clientJobEvidence({evidence:new Map([[unit,{group:'client',observed:[unit],directories:[],unknown:[]} ]])},browser);
  assert.equal(job.browserFailedRequests,2);
  assert.ok(job.unknown.includes('browser:failed-requests:2'));
});
