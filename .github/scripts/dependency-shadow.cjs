'use strict';
// Evidence only. Never writes GITHUB_OUTPUT or replaces impact.cjs decisions.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { analyzeGraph, analyzable } = require('./dependency-graph.cjs');
const { cruiseTracked } = require('./cruise-adapter.cjs');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');
const { selectPlan, isLowRiskPath, validateRegistry } = require('./impact.cjs');
const suites = require('../config/test-suites.json');
const sorted = values => [...new Set(values)].sort();
const minus = (left,right) => { const set=new Set(right); return left.filter(file=>!set.has(file)); };
const filesOf = ids => sorted(ids.flatMap(id=>suites[id].tests));

function compare(changed, tracked, graph, {full=false,mode='staged',plan=selectPlan(changed,tracked,{full,mode})}={}) {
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
  const selected=filesOf(plan.selected), candidate=filesOf(plan.candidate);
  const graphCandidate=sorted([...known,...uncertain]);
  return {changed,mode,full,strategy:plan.strategy,registeredRoots:roots.length,
    knownAffected:known,uncertain,reasonCounts,graphCandidate,registryCandidate:candidate,registrySelected:selected,
    knownOutsideSelected:minus(known,selected),
    uncertaintyOutsideSelected:minus(uncertain,selected),
    graphOutsideRegistryCandidate:minus(graphCandidate,candidate),
    registryOutsideGraph:minus(selected,graphCandidate)};
}

async function main() {
  if(path.resolve(process.cwd())!==root)throw Error('Run from repository root');
  const event=process.env.GITHUB_EVENT_NAME, base=process.env.BASE_SHA;
  const full=event==='workflow_dispatch';
  if(!full&&(event!=='pull_request'||!(/^[0-9a-f]{40}$/i.test(base??''))))throw Error('Missing exact PR base SHA');
  const tracked=gitPaths(['ls-files','-z']);
  validateRegistry(tracked);
  const registered=sorted(Object.values(suites).flatMap(suite=>suite.tests));
  assert.deepEqual(sorted(Object.values(discoverTests(tracked)).flat()),registered,'Test discovery differs from registry');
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
  const cases=registered.filter(isLowRiskPath).map(file=>[file]);
  // Synthetic scope decisions only, not execution canaries.
  const scenarios=cases.map(files=>compare(files,tracked,current));
  const report={schema:1,kind:'shadow-only',commit:gitPaths(['rev-parse','HEAD'])[0].trim(),
    node:process.version,analysisMs:Number(process.hrtime.bigint()-start)/1e6,
    legacyUncertain:legacyActual.uncertain.length,libraryUncertain:actual.uncertain.length,
    cruiseEntries:entries.length,cruiseMissing:entries.filter(file=>cruiseModules.get(file).unknown.has('cruise-missing-entry')),
    actual,scenarios};
  const out=process.argv[2];
  if(!out)throw Error('Output JSON path required');
  fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});
  fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  const summary={
    registeredRoots:registered.length,legacyUncertain:report.legacyUncertain,libraryUncertain:report.libraryUncertain,
    cruiseEntries:report.cruiseEntries,cruiseMissing:report.cruiseMissing,
    analysisMs:report.analysisMs,reasonCounts:actual.reasonCounts,
    stagedScenarios:scenarios.length,scenariosWithKnownOutsideSelected:scenarios.filter(row=>row.knownOutsideSelected.length)
      .map(row=>({changed:row.changed,knownOutsideSelected:row.knownOutsideSelected})),
    actualKnownOutsideSelected:actual.knownOutsideSelected
  };
  console.log(JSON.stringify(summary,null,2));
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Dependency shadow evidence (no selection effect)\n\n'+
    '- Registered test roots: '+registered.length+'\n'+
    '- Old / library uncertain roots: '+report.legacyUncertain+' / '+report.libraryUncertain+'\n'+
    '- Static staged scenarios with inferred edges outside current selection: '+summary.scenariosWithKnownOutsideSelected.length+' / '+scenarios.length+'\n'+
    '- Full JSON report is archived. Inferred edges include conservative hints and type references; not confirmed runtime dependencies.\n');
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
module.exports={compare};
