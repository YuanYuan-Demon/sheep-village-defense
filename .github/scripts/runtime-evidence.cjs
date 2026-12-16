'use strict';
const fs=require('node:fs'),path=require('node:path');
const {discoverTests}=require('./test-discovery.cjs');
const sorted=values=>[...new Set(values)].sort();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validPath=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');

function validateReports(reports,{base,tracked,node=process.version}) {
  if(!/^[0-9a-f]{40}$/i.test(base||'')||!Array.isArray(reports)||reports.length!==4)
    throw Error('Runtime evidence must have four exact-base shards');
  const roots=discoverTests(tracked).regression,known=new Set(tracked),evidence=new Map();
  for(const report of reports) {
    if(report?.schema!==1||report.kind!=='runtime-observations-only'||report.commit!==base||report.node!==node||
      report.total!==4||!Number.isInteger(report.index)||report.index<0||report.index>=4||
      report.discoveredPlannerRoots!==roots.length||!Array.isArray(report.files)||!Array.isArray(report.rows))
      throw Error('Runtime evidence identity or shape mismatch');
    const expected=roots.filter((_,i)=>i%4===report.index);
    if(!equal(report.files,expected)||report.passed!==expected.length||report.failed!==0||report.rows.length!==expected.length)
      throw Error('Runtime evidence shard is incomplete or failed');
    for(const row of report.rows) {
      if(!expected.includes(row.file)||evidence.has(row.file)||row.passed!==true||row.code!==0||
        row.rootObserved!==true||!Number.isInteger(row.processRecords)||row.processRecords<1||
        !Array.isArray(row.observed)||!row.observed.includes(row.file)||
        row.observed.some(value=>!validPath(value)||!known.has(value))||
        !Array.isArray(row.directories)||row.directories.some(value=>!validPath(value))||
        !Array.isArray(row.unknown)||row.unknown.some(value=>typeof value!=='string'))
        throw Error('Invalid or duplicate runtime evidence root');
      evidence.set(row.file,{observed:sorted(row.observed),directories:sorted(row.directories),unknown:sorted(row.unknown)});
    }
  }
  if(new Set(reports.map(report=>report.index)).size!==4||!equal(sorted(evidence.keys()),roots))
    throw Error('Runtime evidence does not exactly cover the base test roots');
  return evidence;
}
function readPlannerReports(directory) {
  return Array.from({length:4},(_,i)=>JSON.parse(fs.readFileSync(
    path.join(directory,'runtime-dependency-shard-'+i,'report.json'),'utf8')));
}
function readEvidence(directory,options) {
  return validateReports(readPlannerReports(directory),options);
}

// Positive evidence from the exact base augments current static closure.
// A missing observation never deletes a dependency or unknown reason.
function augmentGraph(graph,evidence,tracked) {
  const known=new Set(tracked),cache=new Map(),staticCache=new Map();
  const staticClosure=file=>{
    if(!staticCache.has(file))staticCache.set(file,graph.closure(file));
    return staticCache.get(file);
  };
  return {closure(file){
    if(cache.has(file))return cache.get(file);
    const current=staticClosure(file),row=evidence.get(file);
    if(!row)return current;
    const dependencies=new Set(current.dependencies),unknown=new Set(current.unknown);
    let media=current.media;
    const observed=new Set(row.observed);
    for(const dir of row.directories)
      for(const name of known)if(name===dir||name.startsWith(dir+'/'))observed.add(name);
    for(const dep of observed) {
      dependencies.add(dep);
      if(!known.has(dep)){unknown.add(file+': runtime-observed-missing-head:'+dep);continue;}
      const next=staticClosure(dep);
      for(const name of next.dependencies)dependencies.add(name);
      for(const reason of next.unknown)unknown.add(reason);
      media ||= next.media;
    }
    // Retain concrete observed opaque execution/resource signals as uncertainty.
    for(const reason of row.unknown)unknown.add(file+': runtime-observed:'+reason);
    const result={dependencies,unknown,media};cache.set(file,result);return result;
  }};
}
module.exports={validateReports,readPlannerReports,readEvidence,augmentGraph};
