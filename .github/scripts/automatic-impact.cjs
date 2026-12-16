'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');
const { selectChecks } = require('./scope.cjs');

const jobs = ['quick','data','audit','client','determinism','build'];
const sorted = values => [...new Set(values)].sort();
const prose = file => file === 'README.md' || file === 'defense-planner/README.md' ||
  /^docs\/(?!validation\/).*\.md$/i.test(file);
const core = file => /^defense-planner\/src\/(?:simulation\/battle|evaluation\/stability)\.[cm]?[jt]s$/.test(file);

function batches(files, info) {
  const native = files.filter(file => info.get(file).media);
  const ordinary = files.filter(file => !info.get(file).media);
  const count = ordinary.length ? Math.min(native.length ? 3 : 4, Math.ceil(ordinary.length / 8)) : 0;
  const include = Array.from({length:count},(_,i)=>({id:'node-'+(i+1),ffmpeg:false,files:[]}));
  ordinary.forEach((file,i)=>{
    const batch = include[i % count];
    batch.files.push(file);
    // Unresolved runtime dependencies cannot prove FFmpeg is unnecessary.
    batch.ffmpeg ||= info.get(file).unknown.size > 0;
  });
  if (native.length) include.push({id:'native-media',ffmpeg:true,files:native});
  const actual = include.flatMap(batch=>batch.files).sort();
  if (JSON.stringify(actual)!==JSON.stringify([...files].sort()) || new Set(actual).size!==actual.length)
    throw Error('Regression plan coverage mismatch');
  return {include:include.length?include:[{id:'none',ffmpeg:false,files:[]}]};
}

function selectPlan(changed, tracked, graph, {full=false,mode='auto',analysisError=null}={}) {
  if (!['auto','shadow'].includes(mode)) throw Error('Invalid automatic impact mode');
  // Discovery errors are fatal: a test with an unsupported runner must not vanish.
  const groups = discoverTests(tracked);
  const all = sorted(Object.values(groups).flat()), roots = new Set(all), trackedSet = new Set(tracked);
  const info = new Map();
  try {
    if (!graph) throw Error(analysisError || 'Dependency graph unavailable');
    for (const file of all) {
      const result = graph.closure(file);
      if (!(result?.dependencies instanceof Set) || !(result.unknown instanceof Set) ||
          !result.dependencies.has(file) || typeof result.media!=='boolean') throw Error('Invalid closure: '+file);
      info.set(file,result);
    }
  } catch (error) {
    analysisError = String(error.message || error);
    for (const file of all) info.set(file,{dependencies:new Set([file]),unknown:new Set(['analysis-failed']),media:false});
  }
  const affected = all.filter(file => changed.some(name=>info.get(file).dependencies.has(name)));
  const uncertain = all.filter(file => info.get(file).unknown.size > 0);
  const candidate = sorted([...affected,...uncertain]);
  const previous = selectChecks(changed,tracked,full);
  const baseline = all.filter(file=>previous.planner ||
    (previous.audit && groups.audit.includes(file)) ||
    (previous.client && groups.client.includes(file)));
  const shadowTests = sorted([...baseline,...candidate]);
  const testOnly = changed.length>0 && changed.every(file=>roots.has(file));
  const coreTest = testOnly && changed.some(file=>[...info.get(file).dependencies].some(core));
  const opaqueTest = testOnly && changed.some(file=>info.get(file).unknown.size>0);
  const docOnly = changed.length>0 && changed.every(prose) && !affected.length;
  const isolatedSource = !testOnly && changed.length>0 &&
    changed.every(file=>/^(?:tools\/flash-audit\/|game-client\/)/.test(file));
  let strategy='graph-test', fallback=null, selected=candidate, forceAll=false;
  if (full) fallback='manual-full';
  else if (analysisError) fallback='analysis-failed';
  else if (changed.some(file=>!trackedSet.has(file))) fallback='deleted-or-renamed-path';
  else if (!changed.length || docOnly) {strategy='prose-or-empty';selected=[];}
  else if (coreTest) fallback='core-battle-test';
  else if (opaqueTest) fallback='opaque-changed-test';
  else if (!testOnly && !isolatedSource) fallback='production-or-mixed-input';
  else if (!testOnly) {strategy='isolated-source-shadow';selected=shadowTests;}
  else if (mode==='shadow') {strategy='shadow';selected=shadowTests;}
  if (fallback) {strategy='full-fallback';selected=all;forceAll=true;}

  const checks = Object.fromEntries(jobs.map(job=>[job,false]));
  const chosen = new Set(selected);
  if (forceAll) for (const job of jobs) checks[job]=true;
  else if (strategy!=='prose-or-empty') {
    if ((strategy==='shadow'||strategy==='isolated-source-shadow') && previous.planner)
      for (const job of jobs) checks[job]=true;
    if (strategy==='shadow'||strategy==='isolated-source-shadow') {
      checks.audit ||= previous.audit; checks.client ||= previous.client;
    }
    for (const job of ['data','audit','client']) checks[job] ||= groups[job].some(file=>chosen.has(file));
    checks.quick ||= checks.data || checks.build || checks.determinism || groups.regression.some(file=>chosen.has(file));
  }
  for (const job of ['data','audit','client']) if (checks[job])
    for (const file of groups[job]) chosen.add(file);
  selected=sorted(chosen);
  const regressionFiles=groups.regression.filter(file=>chosen.has(file));
  const count = files=>files.filter(file=>groups.regression.includes(file)).length;
  if (strategy!=='prose-or-empty' && candidate.some(file=>!chosen.has(file))) throw Error('Automatic plan omitted a candidate');
  return {mode,strategy,fallback,analysisError,changed,previous,affected,uncertain,candidate,
    uncertainty:Object.fromEntries(uncertain.map(file=>[file,sorted(info.get(file).unknown)])),
    shadowTests,selected,discoveredCount:all.length,candidateRegressionCount:count(candidate),
    shadowRegressionCount:count(shadowTests),selectedRegressionCount:regressionFiles.length,
    ...checks,regression:regressionFiles.length>0,matrix:batches(regressionFiles,info)};
}

// Real PR comparison: fusion may add affected/uncertain roots and checks, never remove them.
function compareRuntimePlans(before,after) {
  if(before.analysisError||after.analysisError) throw Error('Cannot verify runtime fusion with failed dependency analysis');
  const result={};
  for(const key of ['affected','uncertain','candidate','selected']) {
    const original=new Set(before[key]), enriched=new Set(after[key]);
    const missing=[...original].filter(file=>!enriched.has(file));
    if(missing.length)throw Error('Runtime fusion removed '+key+': '+missing.join(', '));
    result[key]={static:original.size,fused:enriched.size,added:sorted([...enriched].filter(file=>!original.has(file)))};
  }
  for(const key of [...jobs,'regression'])if(before[key]&&!after[key])
    throw Error('Runtime fusion disabled check: '+key);
  return result;
}

async function loadGraph(tracked) {
  const { analyzeGraph, analyzable } = require('./dependency-graph.cjs');
  const { cruiseTracked } = require('./cruise-adapter.cjs');
  const entries=tracked.filter(file=>analyzable(file)&&/\.[cm]?[jt]sx?$/.test(file));
  const read=file=>{
    const absolute=path.join(root,file);
    if (!fs.lstatSync(absolute).isFile()) throw Error('Cannot analyze non-regular source: '+file);
    return fs.readFileSync(absolute,'utf8');
  };
  const cruiseModules=await cruiseTracked(tracked,root,entries);
  return analyzeGraph(tracked,read,{cruiseModules});
}

async function main() {
  const event=process.env.GITHUB_EVENT_NAME,base=process.env.BASE_SHA;
  if (!['pull_request','workflow_dispatch'].includes(event)) throw Error('Unexpected event: '+event);
  const full=event==='workflow_dispatch';
  if (!full&&!/^[0-9a-f]{40}$/i.test(base||'')) throw Error('Missing PR base SHA');
  const tracked=gitPaths(['ls-files','-z']);
  const changed=full?[]:gitPaths(['diff','--name-only','-z','--no-renames',base,'HEAD','--']);
  let graph,analysisError=null;
  try { graph=await loadGraph(tracked); }
  catch (error) { analysisError=String(error.message||error); console.warn('Dependency analysis fallback: '+analysisError); }
  const staticGraph=graph;
  let runtimeEvidence={status:'unavailable',roots:0};
  const directory=process.env.RUNTIME_EVIDENCE_DIR;
  if(graph&&!full&&directory&&fs.existsSync(directory)) {
    try {
      const {readEvidence,augmentGraph}=require('./runtime-evidence.cjs');
      const baseTracked=gitPaths(['ls-tree','-r','--name-only','-z',base]);
      const observed=readEvidence(directory,{base,tracked:baseTracked});
      graph=augmentGraph(graph,observed,tracked);
      runtimeEvidence={status:'applied',base,roots:observed.size};
    }catch(error){runtimeEvidence={status:'rejected',roots:0,reason:String(error.message||error)};}
  }
  const options={full,mode:process.env.CI_IMPACT_MODE||'auto',analysisError};
  const plan=selectPlan(changed,tracked,graph,options);
  if(runtimeEvidence.status==='applied')runtimeEvidence.comparison=compareRuntimePlans(selectPlan(changed,tracked,staticGraph,options),plan);
  plan.runtimeEvidence=runtimeEvidence;
  console.log(JSON.stringify(plan,null,2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Automatic dependency impact\n\n- Strategy: '+plan.strategy+
    (plan.fallback?' ('+plan.fallback+')':'')+'\n- Discovered roots: '+plan.discoveredCount+
    '\n- Runtime evidence: '+plan.runtimeEvidence.status+' ('+plan.runtimeEvidence.roots+' roots)'+'\n- Affected / uncertain: '+plan.affected.length+' / '+plan.uncertain.length+
    '\n- Candidate / shadow / selected regression files: '+plan.candidateRegressionCount+' / '+
    plan.shadowRegressionCount+' / '+plan.selectedRegressionCount+'\n');
  const keys=[...jobs,'regression','matrix'];
  fs.appendFileSync(process.env.GITHUB_OUTPUT,keys.map(key=>key+'='+JSON.stringify(plan[key])+'\n').join(''));
}
if (require.main===module) main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={selectPlan,batches,loadGraph,compareRuntimePlans};
