'use strict';
const fs=require('node:fs'),path=require('node:path');
const {discoverTests,gitPaths}=require('./test-discovery.cjs');
const {readPlannerReports,validateReports}=require('./runtime-evidence.cjs');
const {validCounts}=require('./runtime-test-counts.cjs');
const sorted=values=>[...new Set(values)].sort();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validPath=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const supplemental={
  data:{artifact:'runtime-data-observations',count:'discoveredDataRoots'},
  audit:{artifact:'runtime-flash-audit-observations',count:'discoveredAuditRoots'},
  client:{artifact:'runtime-client-unit-observations',count:'discoveredClientRoots'}
};
// Every current collector emits untrackedObserved. Absence is not evidence of an empty set.
function preserveUntracked(raw,row,known) {
  if(!Array.isArray(raw.untrackedObserved)||raw.untrackedObserved.some(value=>!validPath(value)||known.has(value)))
    throw Error('Invalid or missing untracked observations: '+raw.file);
  const untrackedObserved=sorted(raw.untrackedObserved);
  return {...row,untrackedObserved,unknown:sorted([...row.unknown,...untrackedObserved.map(value=>'untracked-observed:'+value)])};
}
function validateSupplemental(report,group,{base,tracked,node=process.version}) {
  const config=supplemental[group];
  if(!Object.hasOwn(supplemental,group)||!/^[0-9a-f]{40}$/i.test(base||''))throw Error('Invalid supplemental evidence context');
  const expected=discoverTests(tracked)[group],known=new Set(tracked),evidence=new Map();
  if(report?.schema!==1||report.kind!=='runtime-'+group+'-observations-only'||report.group!==group||
    report.commit!==base||report.node!==node||report.index!==0||report.total!==1||
    report[config.count]!==expected.length||!equal(report.files,expected)||
    report.passed!==expected.length||report.failed!==0||!Array.isArray(report.rows)||report.rows.length!==expected.length)
    throw Error('Supplemental evidence identity or coverage mismatch: '+group);
  for(const row of report.rows) {
    if(!row||!expected.includes(row.file)||evidence.has(row.file)||row.passed!==true||row.code!==0||row.rootObserved!==true||
      !Number.isSafeInteger(row.processRecords)||row.processRecords<1||!validCounts(row.testCounts)||
      !Array.isArray(row.observed)||!row.observed.includes(row.file)||row.observed.some(value=>!validPath(value)||!known.has(value))||
      !Array.isArray(row.directories)||row.directories.some(value=>!validPath(value))||
      !Array.isArray(row.unknown)||row.unknown.some(value=>typeof value!=='string'||!value.length))
      throw Error('Invalid or duplicate supplemental evidence root: '+group);
    evidence.set(row.file,preserveUntracked(row,{observed:sorted(row.observed),directories:sorted(row.directories),
      unknown:sorted(row.unknown),testCounts:{...row.testCounts}},known));
  }
  if(!equal(sorted(evidence.keys()),expected))throw Error('Incomplete supplemental root set: '+group);
  return evidence;
}
function validatePlanner(reports,options) {
  // Keep the existing four-shard validator authoritative for identity and coverage.
  // Its legacy normalized projection intentionally omits untrackedObserved.
  const evidence=validateReports(reports,options),known=new Set(options.tracked);
  for(const report of reports)for(const raw of report.rows){
    if(!validCounts(raw.testCounts))throw Error('Invalid planner TAP counts: '+raw.file);
    evidence.set(raw.file,preserveUntracked(raw,{...evidence.get(raw.file),testCounts:{...raw.testCounts}},known));
  }
  return evidence;
}
function readNodeEvidence(directory,options) {
  const groups=discoverTests(options.tracked),evidence=new Map(),counts={};
  function append(group,rows) {
    if(!equal(sorted(rows.keys()),groups[group]))throw Error('Incomplete evidence group: '+group);
    counts[group]=rows.size;
    for(const [file,row] of rows){
      if(evidence.has(file))throw Error('Duplicate evidence across groups: '+file);
      evidence.set(file,{group,...row});
    }
  }
  append('regression',validatePlanner(readPlannerReports(directory),options));
  for(const [group,{artifact}] of Object.entries(supplemental)){
    const report=JSON.parse(fs.readFileSync(path.join(directory,artifact,'report.json'),'utf8'));
    append(group,validateSupplemental(report,group,options));
  }
  if(!equal(sorted(evidence.keys()),sorted(Object.values(groups).flat())))throw Error('Incomplete Node evidence set');
  return {counts,evidence};
}
function main() {
  const [directory,output]=process.argv.slice(2);
  if(![directory,output].every(value=>value&&path.isAbsolute(value)))throw Error('Expected absolute evidence and output paths');
  const base=gitPaths(['rev-parse','HEAD'])[0].trim(),tracked=gitPaths(['ls-files','-z']);
  const {counts,evidence}=readNodeEvidence(directory,{base,tracked});
  const rows=[...evidence].sort(([a],[b])=>a.localeCompare(b)).map(([file,row])=>({file,...row}));
  const report={schema:1,kind:'validated-node-observations-only',commit:base,node:process.version,counts,rows};
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({nodeEvidenceValidated:true,counts,roots:rows.length,
    rootsWithUnknown:rows.filter(row=>row.unknown.length).length,
    rootsWithUntracked:rows.filter(row=>row.untrackedObserved.length).length,
    rootsWithTestCounts:rows.filter(row=>validCounts(row.testCounts)).length,
    testCountsByGroup:Object.fromEntries(Object.keys(counts).map(group=>[group,Object.fromEntries(['tests','pass','fail','skipped','cancelled','todo'].map(key=>[key,rows.filter(row=>row.group===group).reduce((sum,row)=>sum+row.testCounts[key],0)]))])),
    supplementalUntrackedRoots:rows.filter(row=>row.group!=='regression'&&row.untrackedObserved.length).length}));
}
if(require.main===module)main();
module.exports={validateSupplemental,validatePlanner,readNodeEvidence};
