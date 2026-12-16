'use strict';
const fs=require('node:fs'),path=require('node:path');
const {discoverTests,gitPaths}=require('./test-discovery.cjs');
const {readEvidence}=require('./runtime-evidence.cjs');
const sorted=values=>[...new Set(values)].sort();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validPath=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const supplemental={
  data:{artifact:'runtime-data-observations',count:'discoveredDataRoots'},
  audit:{artifact:'runtime-flash-audit-observations',count:'discoveredAuditRoots'},
  client:{artifact:'runtime-client-unit-observations',count:'discoveredClientRoots'}
};
function validCounts(counts) {
  return counts&&['tests','pass','fail','skipped','cancelled','todo'].every(key=>Number.isSafeInteger(counts[key])&&counts[key]>=0)&&
    counts.tests>0&&counts.pass===counts.tests&&['fail','skipped','cancelled','todo'].every(key=>counts[key]===0);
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
      !Array.isArray(row.untrackedObserved)||row.untrackedObserved.some(value=>!validPath(value)||known.has(value))||
      !Array.isArray(row.unknown)||row.unknown.some(value=>typeof value!=='string'||!value.length))
      throw Error('Invalid or duplicate supplemental evidence root: '+group);
    // Untracked paths remain evidence of uncertainty, not resolved file edges.
    const untrackedObserved=sorted(row.untrackedObserved);
    evidence.set(row.file,{observed:sorted(row.observed),directories:sorted(row.directories),
      unknown:sorted([...row.unknown,...untrackedObserved.map(value=>'untracked-observed:'+value)]),
      untrackedObserved,testCounts:{...row.testCounts}});
  }
  if(!equal(sorted(evidence.keys()),expected))throw Error('Incomplete supplemental root set: '+group);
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
  append('regression',readEvidence(directory,options));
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
    supplementalUntrackedRoots:rows.filter(row=>row.untrackedObserved?.length).length}));
}
if(require.main===module)main();
module.exports={validateSupplemental,readNodeEvidence};
