'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {discoverTests,gitPaths,root}=require('./test-discovery.cjs');
const {buildExecutionPlan}=require('./run-suite.cjs');
const preload=path.join(__dirname,'runtime-trace-preload.cjs').replace(/\\/g,'/');
const sorted=values=>[...new Set(values)].sort();

function shardFiles(files,index,total) {
  if(!Number.isInteger(index)||!Number.isInteger(total)||total<1||index<0||index>=total)
    throw Error('Invalid runtime audit shard');
  return sorted(files).filter((_,i)=>i%total===index);
}
function traceSummary(file,records,tracked) {
  const validPath=value=>typeof value==='string'&&value.length>0&&!path.isAbsolute(value)&&
    !value.includes('\\')&&!value.split('/').some(part=>part==='..'||part==='.'||!part);
  for(const row of records) {
    if(row.schema!==1||row.root!==file||!Number.isInteger(row.pid)||!Number.isInteger(row.threadId)||
      !['resolved','loaded','accessed','directories','unknown'].every(key=>Array.isArray(row[key]))||
      !['resolved','loaded','accessed','directories'].every(key=>row[key].every(validPath))||
      !row.unknown.every(value=>typeof value==='string'))throw Error('Malformed runtime trace for '+file);
  }
  const observed=sorted(records.flatMap(row=>[...row.resolved,...row.loaded,...row.accessed]));
  const loaded=sorted(records.flatMap(row=>row.loaded));
  const known=new Set(tracked);
  return {file,processRecords:records.length,rootLoaded:loaded.includes(file),
    rootObserved:loaded.includes(file)||records.some(row=>row.resolved.includes(file)),
    observed:observed.filter(value=>known.has(value)),untrackedObserved:observed.filter(value=>!known.has(value)),
    directories:sorted(records.flatMap(row=>row.directories)),unknown:sorted(records.flatMap(row=>row.unknown))};
}

function auditRoots(tracked,group='regression') {
  if(!['regression','data','audit','client'].includes(group))throw Error('Unsupported runtime audit group: '+group);
  return discoverTests(tracked)[group];
}
function parseTapCounts(log) {
  const counts={};
  for(const key of ['tests','pass','fail','skipped','cancelled','todo']) {
    const matches=[...log.matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gm'))];
    if(matches.length!==1)throw Error('Missing or ambiguous TAP count: '+key);
    counts[key]=Number(matches[0][1]);
    if(!Number.isSafeInteger(counts[key]))throw Error('Invalid TAP count: '+key);
  }
  return counts;
}
async function runTest(file,output,{repositoryRoot=root,tracked=gitPaths(['ls-files','-z']),env=process.env,group='regression'}={}) {
  if(!auditRoots(tracked,group).includes(file))throw Error('Invalid runtime trace root for '+group+': '+file);
  const {cwd}=buildExecutionPlan(group==='client'?'client-unit':group,JSON.stringify([file]),tracked,repositoryRoot);
  const id=crypto.createHash('sha256').update(file).digest('hex').slice(0,24);
  const directory=path.resolve(output,id);
  fs.mkdirSync(directory,{recursive:true});
  if(fs.readdirSync(directory).length)throw Error('Trace output must be fresh: '+file);
  const log=fs.openSync(path.join(directory,'test.log'),'w');
  const option='--require "'+preload+'"';
  // A fresh node --test invocation must not inherit the parent runner's internal IPC context.
  const childEnv={...env};
  delete childEnv.NODE_TEST_CONTEXT;
  let result;
  try {
    result=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--require',preload,'--test','--test-isolation=none','--test-concurrency=2',
        ...(group!=='regression'?['--test-reporter=tap']:[]),path.join(repositoryRoot,file)],{
        cwd,stdio:['ignore',log,log],
        env:{...childEnv,NODE_OPTIONS:[childEnv.NODE_OPTIONS,option].filter(Boolean).join(' '),
          CI_RUNTIME_TRACE_REPO:repositoryRoot,CI_RUNTIME_TRACE_ROOT:file,CI_RUNTIME_TRACE_DIR:directory,
          ...(group==='regression'?{FRAME_EXTRACTOR_REQUIRE_FFMPEG:'1'}:{})}
      });
      child.once('error',reject);
      child.once('close',(code,signal)=>resolve({code,signal}));
    });
  }finally{fs.closeSync(log);}
  const records=fs.readdirSync(directory).filter(name=>name.endsWith('.json'))
    .map(name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8')));
  const summary=traceSummary(file,records,tracked);
  // Supplemental environments require explicit test counts; skipped tests cannot count as a successful audit.
  const counts=group!=='regression'?parseTapCounts(fs.readFileSync(path.join(directory,'test.log'),'utf8')):null;
  const complete=!counts||(counts.tests>0&&counts.pass===counts.tests&&counts.fail===0&&
    counts.skipped===0&&counts.cancelled===0&&counts.todo===0);
  return {...summary,...result,...(counts?{testCounts:counts}:{}),passed:result.code===0&&summary.rootObserved&&records.length>0&&complete};
}

async function main() {
  const output=process.argv[2],index=Number(process.argv[3]??0),total=Number(process.argv[4]??1);
  const group=process.argv[5]??'regression';
  if(!output)throw Error('Usage: runtime-audit.cjs output-directory [zero-based shard] [shard count] [regression|data|audit|client]');
  const directory=path.resolve(output),tracked=gitPaths(['ls-files','-z']);
  fs.mkdirSync(directory,{recursive:true});
  const all=auditRoots(tracked,group),files=shardFiles(all,index,total);
  if(!files.length)throw Error('Empty runtime audit shard');
  const {analyzeGraph,analyzable}=require('./dependency-graph.cjs');
  const {cruiseTracked}=require('./cruise-adapter.cjs');
  const entries=tracked.filter(file=>analyzable(file)&&/\.[cm]?[jt]sx?$/.test(file));
  const cruiseModules=await cruiseTracked(tracked,root,entries);
  const graph=analyzeGraph(tracked,file=>fs.readFileSync(path.join(root,file),'utf8'),{cruiseModules});
  const rows=[];
  // Independently launched processes and two concurrent roots; no shared mocks.
  for(let i=0;i<files.length;i+=2) {
    const batch=await Promise.all(files.slice(i,i+2).map(file=>runTest(file,directory,{tracked,group})
      .catch(error=>({file,passed:false,error:String(error.message||error),observed:[]}))));
    for(const row of batch) {
      const info=graph.closure(row.file);
      row.outsideStatic=row.observed.filter(file=>!info.dependencies.has(file));
      row.staticUnknown=sorted(info.unknown);
      rows.push(row);console.log(JSON.stringify({file:row.file,passed:row.passed,processRecords:row.processRecords,
        outsideStatic:row.outsideStatic,testCounts:row.testCounts,untrackedObserved:group!=='regression'?row.untrackedObserved:undefined,error:row.error}));
    }
  }
  const report={schema:1,kind:group==='regression'?'runtime-observations-only':'runtime-'+group+'-observations-only',commit:gitPaths(['rev-parse','HEAD'])[0].trim(),
    node:process.version,index,total,...(group==='regression'?{discoveredPlannerRoots:all.length}:{group,[{data:'discoveredDataRoots',audit:'discoveredAuditRoots',client:'discoveredClientRoots'}[group]]:all.length}),files,
    passed:rows.filter(row=>row.passed).length,failed:rows.filter(row=>!row.passed).length,rows};
  fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({...(group!=='regression'?{group}:{}),index,total,roots:files.length,passed:report.passed,failed:report.failed,
    rootsWithOutsideStatic:rows.filter(row=>row.outsideStatic.length).length}));
  if(report.failed)process.exitCode=1;
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={shardFiles,traceSummary,runTest,auditRoots,parseTapCounts};
