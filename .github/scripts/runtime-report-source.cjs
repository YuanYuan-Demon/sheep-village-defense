'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {readEvidence}=require('./runtime-evidence.cjs');
const {gitPaths}=require('./test-discovery.cjs');
const prefix='runtime-dependency-shard-';
const names=Array.from({length:4},(_,i)=>prefix+i);
const allowedEvents=new Set(['push','workflow_dispatch']);
const sameRepo=(actual,expected)=>typeof actual==='string'&&actual.toLowerCase()===expected.toLowerCase();

function eligibleRuns(runs,{repository,base}) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!/^[0-9a-f]{40}$/i.test(base||''))
    throw Error('Invalid runtime evidence repository or base SHA');
  if(!Array.isArray(runs))throw Error('Malformed workflow run list');
  // API results are newest-first; preserve their order, ignoring all PR/fork/other-base runs.
  return runs.filter(run=>Number.isSafeInteger(run?.id)&&run.id>0&&
    run.head_branch==='main'&&run.head_sha===base&&allowedEvents.has(run.event)&&
    run.status==='completed'&&run.conclusion==='success'&&
    sameRepo(run.repository?.full_name,repository)&&sameRepo(run.head_repository?.full_name,repository));
}
function hasCompleteArtifacts(artifacts,now=Date.now()) {
  if(!Array.isArray(artifacts))return false;
  return names.every(name=>{
    const matches=artifacts.filter(item=>item?.name===name);
    if(matches.length!==1)return false;
    const item=matches[0];
    return item.expired===false&&Number.isFinite(item.size_in_bytes)&&item.size_in_bytes>0&&
      Date.parse(item.expires_at)>now;
  });
}

function retrieveEvidence({repository,base,tracked,directory,listRuns,listArtifacts,download,log=console.log,now=Date.now()}) {
  if(!path.isAbsolute(directory||''))throw Error('Runtime evidence output must be absolute');
  if(fs.existsSync(directory))throw Error('Runtime evidence output must be fresh');
  const candidates=eligibleRuns(listRuns(),{repository,base}).slice(0,3);
  for(const run of candidates) {
    let staging;
    try {
      if(!hasCompleteArtifacts(listArtifacts(run.id),now)) {
        log('Runtime evidence run '+run.id+' has missing, duplicate, empty or expired shards');continue;
      }
      fs.mkdirSync(path.dirname(directory),{recursive:true});
      staging=fs.mkdtempSync(path.join(path.dirname(directory),'runtime-evidence-download-'));
      download(run.id,staging);
      if(!names.every(name=>fs.statSync(path.join(staging,name,'report.json'),{throwIfNoEntry:false})?.isFile()))
        throw Error('Incomplete runtime evidence download');
      // Validate the actual payload before publishing; try another same-base run on corruption.
      readEvidence(staging,{base,tracked});
      fs.renameSync(staging,directory);
      staging=undefined;
      log('Downloaded exact-base runtime evidence: run '+run.id+' ('+run.event+'), base '+base);
      return {id:run.id,event:run.event};
    } catch(error) {
      // Do not publish partial downloads. Older complete runs for the exact same SHA may be tried.
      log('Runtime evidence run '+run.id+' download, artifact lookup or report validation failed');
    } finally {
      if(staging)fs.rmSync(staging,{recursive:true,force:true});
    }
  }
  log('No usable exact-base runtime audit; use static graph and unknown roots');
  return null;
}
function gh(args,timeout=30000) {
  return execFileSync('gh',args,{encoding:'utf8',timeout,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
}
function main() {
  const repository=process.env.GITHUB_REPOSITORY,base=process.env.BASE_SHA,directory=process.env.RUNTIME_EVIDENCE_DIR;
  if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!/^[0-9a-f]{40}$/i.test(base||'')||!path.isAbsolute(directory||''))
    throw Error('Invalid exact-base runtime evidence environment');
  const api='repos/'+repository+'/actions';
  // Avoid the event query restriction: the pure selector explicitly verifies push/manual, branch, repo and SHA.
  const listRuns=()=>JSON.parse(gh(['api',api+'/workflows/runtime-dependency-audit.yml/runs?branch=main&head_sha='+base+'&status=success&per_page=10'])).workflow_runs;
  const listArtifacts=id=>JSON.parse(gh(['api',api+'/runs/'+id+'/artifacts?per_page=100'])).artifacts;
  const download=(id,target)=>gh(['run','download',String(id),'--repo',repository,'--pattern',prefix+'*','--dir',target],60000);
  const tracked=gitPaths(['ls-tree','-r','--name-only','-z',base]);
  return retrieveEvidence({repository,base,tracked,directory,listRuns,listArtifacts,download});
}
if(require.main===module) {
  try {main();}
  catch(error) {console.warn('Optional runtime evidence lookup unavailable; use static graph and unknown roots');}
}
module.exports={eligibleRuns,hasCompleteArtifacts,retrieveEvidence};
