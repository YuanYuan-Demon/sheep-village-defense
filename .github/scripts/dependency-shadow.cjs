'use strict';
// Evidence only. Never writes GITHUB_OUTPUT or replaces impact.cjs decisions.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { analyzeGraph, analyzable } = require('./dependency-graph.cjs');
const { cruiseTracked } = require('./cruise-adapter.cjs');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');
const { selectPlan: legacyPlan } = require('./impact.cjs');
const { selectPlan: automaticPlan } = require('./automatic-impact.cjs');
const suites = require('../config/test-suites.json');
const sorted = values => [...new Set(values)].sort();
const minus = (left,right) => { const set=new Set(right); return left.filter(file=>!set.has(file)); };
const filesOf = ids => sorted(ids.flatMap(id=>suites[id].tests));

function compare(changed, tracked, graph, {full=false,mode='auto',plan=automaticPlan(changed,tracked,graph,{full,mode})}={}) {
  const roots=sorted(Object.values(discoverTests(tracked)).flat());
  const known=[], uncertain=[], reasonCounts={};
  for(const file of roots) {
    const result=graph.closure(file);
    if(changed.some(name=>result.dependencies.has(name))) known.push(file);
    if(result.unknown.size) {
      uncertain.push(file);
      for(const reason of new Set([...result.unknown].map(value=>value.split(': ')[1]?.split(':')[0]??value)))
        reasonCounts[reason]=(reasonCounts[reason]??0)+1;
    }
  }
  const asFiles=ids=>ids.every(id=>Object.hasOwn(suites,id))?filesOf(ids):sorted(ids);
  const selected=asFiles(plan.selected), candidate=asFiles(plan.candidate);
  const graphCandidate=sorted([...known,...uncertain]);
  return {changed,mode,full,strategy:plan.strategy,registeredRoots:roots.length,
    knownAffected:known,uncertain,reasonCounts,graphCandidate,registryCandidate:candidate,registrySelected:selected,
    knownOutsideSelected:minus(known,selected),
    uncertaintyOutsideSelected:minus(uncertain,selected),
    graphOutsideRegistryCandidate:minus(graphCandidate,candidate),
    registryOutsideGraph:minus(selected,graphCandidate)};
}


// Count uncertainty at the original module, not at every transitive consumer.
// Distinct reasons and affected roots remain available for controlled follow-up.
function uncertaintyOrigins(roots, graph) {
  const origins=new Map();
  for(const root of roots) for(const detail of graph.closure(root).unknown) {
    const separator=detail.indexOf(': ');
    const file=separator<0?root:detail.slice(0,separator);
    const reason=separator<0?detail:detail.slice(separator+2);
    const key=JSON.stringify([file,reason]);
    if(!origins.has(key)) origins.set(key,{file,reason,roots:new Set()});
    origins.get(key).roots.add(root);
  }
  return [...origins.values()].map(({file,reason,roots})=>({
    file,reason,affectedRootCount:roots.size,roots:sorted(roots)
  })).sort((a,b)=>b.affectedRootCount-a.affectedRootCount||a.file.localeCompare(b.file)||a.reason.localeCompare(b.reason));
}

function suiteEvidence(tracked, graph, registry=suites) {
  const registered=new Set(tracked);
  return Object.entries(registry).filter(([,suite])=>suite.tests.length>0).map(([suite,config])=>{
    const roots=config.tests.filter(file=>registered.has(file));
    const closures=roots.map(file=>graph.closure(file));
    const dependencies=sorted(closures.flatMap(row=>[...row.dependencies]));
    return {suite,roots,uncertainRoots:roots.filter((file,i)=>closures[i].unknown.size>0),
      battleCoreRoots:roots.filter((file,i)=>closures[i].dependencies.has('defense-planner/src/simulation/battle.ts')),
      stabilityRoots:roots.filter((file,i)=>closures[i].dependencies.has('defense-planner/src/evaluation/stability.ts')),
      dependencies};
  });
}

async function main() {
  if(path.resolve(process.cwd())!==root)throw Error('Run from repository root');
  const event=process.env.GITHUB_EVENT_NAME, base=process.env.BASE_SHA;
  const full=event==='workflow_dispatch';
  if(!full&&(event!=='pull_request'||!(/^[0-9a-f]{40}$/i.test(base??''))))throw Error('Missing exact PR base SHA');
  const tracked=gitPaths(['ls-files','-z']);
  const discovered=discoverTests(tracked);
  const registered=sorted(Object.values(discovered).flat());
  const changed=full?[]:gitPaths(['diff','--name-only','-z','--no-renames',base,'HEAD','--']);
  const read=file=>fs.readFileSync(path.join(root,file),'utf8');
  const entries=tracked.filter(file=>analyzable(file)&&/\.[cm]?[jt]sx?$/.test(file));
  assert.ok(entries.length>0&&registered.every(file=>entries.includes(file)),'Missing analysis entry roots');
  const start=process.hrtime.bigint();
  const cruiseModules=await cruiseTracked(tracked,root,entries);
  const graph=analyzeGraph(tracked,read,{cruiseModules});
  const legacy=analyzeGraph(tracked,read,{legacy:true});
  // Cache closure results for independent hypothetical one-file scenarios.
  const cached=analyzer=>{
    const results=new Map(registered.map(file=>[file,analyzer.closure(file)]));
    return {closure:file=>results.get(file)};
  };
  const current=cached(graph), previous=cached(legacy);
  const actual=compare(changed,tracked,current,{full});
  const legacyActual=compare(changed,tracked,previous,{full});
  const cases=registered.map(file=>[file]);
  // Synthetic scope decisions only, not execution canaries.
  const scenarios=cases.map(files=>compare(files,tracked,current));
  const report={schema:3,kind:'shadow-only',commit:gitPaths(['rev-parse','HEAD'])[0].trim(),
    node:process.version,analysisMs:Number(process.hrtime.bigint()-start)/1e6,
    legacyUncertain:legacyActual.uncertain.length,libraryUncertain:actual.uncertain.length,
    cruiseEntries:entries.length,cruiseMissing:entries.filter(file=>cruiseModules.get(file).unknown.has('cruise-missing-entry')),
    actual,scenarios,uncertaintyOrigins:uncertaintyOrigins(registered,current),
    suiteEvidence:suiteEvidence(tracked,current,Object.fromEntries(Object.entries(discovered).map(([kind,tests])=>[kind,{tests}]))),
    legacyReference:(()=>{try{return legacyPlan(changed,tracked,{full,mode:'staged'});}catch(error){return {unavailable:String(error.message||error)};}})()};
  const out=process.argv[2];
  if(!out)throw Error('Output JSON path required');
  fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});
  fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  const summary={
    registeredRoots:registered.length,legacyUncertain:report.legacyUncertain,libraryUncertain:report.libraryUncertain,
    cruiseEntries:report.cruiseEntries,cruiseMissing:report.cruiseMissing,
    analysisMs:report.analysisMs,reasonCounts:actual.reasonCounts,
    topUncertaintyOrigins:report.uncertaintyOrigins.slice(0,12).map(({file,reason,affectedRootCount})=>({file,reason,affectedRootCount})),
    suiteEvidence:report.suiteEvidence.map(({suite,roots,uncertainRoots,battleCoreRoots,stabilityRoots})=>({suite,roots:roots.length,uncertain:uncertainRoots.length,battleCore:battleCoreRoots.length,stability:stabilityRoots.length})),
    stagedScenarios:scenarios.length,scenariosWithKnownOutsideSelected:scenarios.filter(row=>row.knownOutsideSelected.length)
      .map(row=>({changed:row.changed,knownOutsideSelected:row.knownOutsideSelected})),
    actualKnownOutsideSelected:actual.knownOutsideSelected
  };
  console.log(JSON.stringify(summary,null,2));
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Dependency shadow evidence (no selection effect)\n\n'+
    '- Registered test roots: '+registered.length+'\n'+
    '- Old / library uncertain roots: '+report.legacyUncertain+' / '+report.libraryUncertain+'\n'+
    '- Static automatic scenarios with inferred edges outside current selection: '+summary.scenariosWithKnownOutsideSelected.length+' / '+scenarios.length+'\n'+
    '- Full JSON report is archived. Inferred edges include conservative hints and type references; not confirmed runtime dependencies.\n');
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
module.exports={compare,uncertaintyOrigins,suiteEvidence};
