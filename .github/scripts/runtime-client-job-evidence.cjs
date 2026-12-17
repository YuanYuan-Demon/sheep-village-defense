'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {gitPaths,root}=require('./test-discovery.cjs');
const {readNodeEvidence}=require('./runtime-node-evidence.cjs');
const {joinObservations}=require('./runtime-browser-build-map.cjs');
const entry='game-client/tools/browser-test.mjs';
const sorted=values=>[...new Set(values)].sort();
const safePath=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const eventKinds=new Set(['request','response','service-worker-response','failed-request','service-worker','dedicated-worker']);
const countMap=value=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.entries(value).every(([key,count])=>/^[a-z][a-z-]*$/.test(key)&&Number.isSafeInteger(count)&&count>0);
function validateBrowserArchive({browser,source,records},{base,tracked,repositoryRoot=root}) {
  const identity=report=>report?.schema===1&&report.commit===base&&report.node===process.version&&report.entry===entry;
  if(!/^[0-9a-f]{40}$/i.test(base||'')||!tracked.includes(entry)||!identity(browser)||
    browser.kind!=='browser-generated-observations-only'||browser.coverage!=='playwright-context-positive-observations'||
    browser.sourceMapping!=='unresolved'||!countMap(browser.unknown)||
    !['requests','responses','failed'].every(key=>Number.isSafeInteger(browser[key])&&browser[key]>=0)||
    browser.requests<1||browser.responses<1||!Array.isArray(browser.generatedPaths))
    throw Error('Invalid browser archive identity or event summary');
  const generated=new Set();
  for(const row of browser.generatedPaths){
    if(typeof row?.path!=='string'||!row.path.startsWith('game-client/dist/')||!safePath(row.path)||
      generated.has(row.path)||!Array.isArray(row.kinds)||!row.kinds.length||
      row.kinds.some(kind=>!eventKinds.has(kind))||new Set(row.kinds).size!==row.kinds.length||
      !Array.isArray(row.statuses)||row.statuses.some(status=>!Number.isInteger(status)||status<100||status>599))
      throw Error('Invalid browser generated observation');
    generated.add(row.path);
  }
  if(!browser.generatedPaths.some(row=>row.path==='game-client/dist/index.html'&&row.kinds.includes('request'))||
    !browser.generatedPaths.some(row=>/^game-client\/dist\/assets\/.*\.js$/.test(row.path)&&row.kinds.includes('request')))
    throw Error('Missing browser page or script observation');
  if(!identity(source)||source.kind!=='browser-source-positive-observations-only'||
    source.sourceMapping!=='partial-positive-only'||!Array.isArray(source.rows)||source.rows.length!==generated.size||
    !Array.isArray(records)||!records.length)throw Error('Invalid browser source archive');
  const digests=new Map();
  for(const row of source.rows){
    if(!generated.has(row?.generated)||digests.has(row.generated)||!/^[0-9a-f]{64}$/.test(row.sha256||'')||
      !countMap(row.unknown))throw Error('Invalid browser source row');
    digests.set(row.generated,row.sha256);
  }
  // This job has no dist. Replay the join with digests captured by the successful
  // producer's on-disk check, not a claim of rehashing the original output bytes.
  const expected=joinObservations({browser,records,repositoryRoot,tracked,commit:base,artifactDigest:file=>digests.get(file)});
  assert.deepEqual(source,expected,'Browser source report does not match archived build metadata');
  if(!expected.rows.some(row=>row.sources.length&&row.methods.includes('rollup-main')))throw Error('Missing main chunk mapping');
  return {...expected,failedRequests:browser.failed};
}
function clientJobEvidence(node,browser) {
  const client=[...node.evidence].filter(([,row])=>row.group==='client');
  if(!client.length)throw Error('Missing client Node evidence');
  const dependencies=sorted([...client.flatMap(([,row])=>row.observed),browser.entry,...browser.sources]);
  const unknown=sorted([
    ...client.flatMap(([file,row])=>row.unknown.map(reason=>file+': '+reason)),
    ...Object.keys(browser.browserUnknown).map(reason=>'browser-event:'+reason),
    ...(browser.failedRequests?[`browser:failed-requests:${browser.failedRequests}`]:[]),
    ...browser.rows.flatMap(row=>Object.keys(row.unknown).map(reason=>row.generated+': '+reason)),
    'browser: partial-positive-source-mapping',
    'client: build-art-and-optional-planner-browser-not-fully-observed'
  ]);
  return {job:'client',nodeRoots:sorted(client.map(([file])=>file)),browserEntry:browser.entry,browserFailedRequests:browser.failedRequests,
    dependencies,directories:sorted(client.flatMap(([,row])=>row.directories)),unknown,
    unmappedArtifacts:sorted(browser.rows.filter(row=>!row.sources.length).map(row=>row.generated)),
    scope:'job-level-positive-observations-only'};
}
function main(){
  const [directory,output]=process.argv.slice(2);
  if(![directory,output].every(value=>value&&path.isAbsolute(value)))throw Error('Expected absolute evidence and output paths');
  const base=gitPaths(['rev-parse','HEAD'])[0].trim(),tracked=gitPaths(['ls-files','-z']);
  const node=readNodeEvidence(directory,{base,tracked});
  const browserDir=path.join(directory,'runtime-client-browser-observations');
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const maps=path.join(browserDir,'build-map');
  const records=fs.readdirSync(maps).filter(file=>file.endsWith('.json')).sort().map(file=>read(path.join(maps,file)));
  const browser=validateBrowserArchive({browser:read(path.join(browserDir,'report.json')),
    source:read(path.join(browserDir,'source-report.json')),records},{base,tracked});
  const job=clientJobEvidence(node,browser);
  const result={schema:1,kind:'validated-client-job-observations-only',commit:base,node:process.version,job,
    browserArtifactValidation:'archive-consistency-using-producer-digests'};
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({clientJobEvidenceValidated:true,nodeRoots:job.nodeRoots.length,
    browserSources:browser.sources.length,dependencies:job.dependencies.length,
    unknownReasons:job.unknown.length,unmappedArtifacts:job.unmappedArtifacts.length}));
}
if(require.main===module)main();
module.exports={validateBrowserArchive,clientJobEvidence};
