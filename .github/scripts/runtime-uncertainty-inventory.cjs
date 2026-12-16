'use strict';
const fs=require('node:fs'),path=require('node:path');
const {gitPaths}=require('./test-discovery.cjs');
const {readPlannerReports}=require('./runtime-evidence.cjs');
const {readNodeEvidence}=require('./runtime-node-evidence.cjs');
const sorted=values=>[...new Set(values)].sort();
const artifactNames=['runtime-data-observations','runtime-flash-audit-observations','runtime-client-unit-observations'];
function classify(reason,origin){
  if(origin==='static'){
    const code=reason.slice(reason.indexOf(': ')+2);
    if(/^(?:file-io|runtime-resource|html-runtime)$/.test(code))return 'resource-access';
    if(/^(?:subprocess|worker|vm|dynamic-execution|process-access)$/.test(code))return 'execution-boundary';
    if(/^(?:dynamic-module|indirect-loader|unresolved-module:|package-or-native-resolution:)/.test(code))return 'module-resolution';
    if(/^(?:computed-global|global-object|unresolved-global:)/.test(code))return 'global-binding';
    return 'other-static';
  }
  if(reason.startsWith('untracked-observed:'))return 'untracked-resource';
  if(reason.startsWith('opaque-execution-boundary:'))return 'execution-boundary';
  if(/^(?:file-descriptor-access|non-path-resource|path-normalization|repository-root-directory-access|glob-pattern-access)$/.test(reason))return 'resource-access';
  if(/^(?:module-resolution-error|non-string-module-url|non-file-module)$/.test(reason))return 'module-resolution';
  return 'other-runtime';
}
function inventory({node,reports,gitlink}){
  const raw=new Map(),proofs=new Map();
  for(const report of reports)for(const row of report.rows){
    if(raw.has(row.file)||!node.evidence.has(row.file)||!Array.isArray(row.staticUnknown)||
      row.staticUnknown.some(reason=>typeof reason!=='string'||!reason.length)||
      !Array.isArray(row.outsideStatic)||row.outsideStatic.some(dep=>!node.evidence.get(row.file).observed.includes(dep)))
      throw Error('Invalid inventory input root: '+row.file);
    raw.set(row.file,row);
  }
  if(raw.size!==node.evidence.size)throw Error('Incomplete raw inventory inputs');
  for(const proof of gitlink.proofs){
    const row=node.evidence.get(proof.file);
    if(!row||row.group!=='data'||!row.untrackedObserved.includes(proof.observed))throw Error('Invalid Gitlink inventory proof');
    if(!proofs.has(proof.file))proofs.set(proof.file,[]);
    proofs.get(proof.file).push(proof);
  }
  const buckets=new Map(),rows=[];
  function add(file,origin,reason){
    const category=classify(reason,origin),key=origin+':'+category;
    if(!buckets.has(key))buckets.set(key,{origin,category,roots:new Set(),occurrences:0});
    const bucket=buckets.get(key);bucket.roots.add(file);bucket.occurrences++;
    return {origin,category,reason};
  }
  for(const [file,row] of node.evidence){
    const original=raw.get(file);
    rows.push({file,group:row.group,
      reasons:[...sorted(original.staticUnknown).map(reason=>add(file,'static',reason)),
        ...sorted(row.unknown).map(reason=>add(file,'runtime',reason))],
      directories:row.directories,untrackedObserved:row.untrackedObserved,
      outsideStatic:sorted(original.outsideStatic),
      gitlinkProofs:proofs.get(file)||[]});
  }
  const categories=[...buckets.values()].map(bucket=>({origin:bucket.origin,category:bucket.category,
    roots:sorted(bucket.roots),rootCount:bucket.roots.size,occurrences:bucket.occurrences}))
    .sort((a,b)=>b.rootCount-a.rootCount||a.origin.localeCompare(b.origin)||a.category.localeCompare(b.category));
  return {rows,categories};
}
function main(){
  const [directory,gitlinkFile,output]=process.argv.slice(2);
  if(![directory,gitlinkFile,output].every(value=>value&&path.isAbsolute(value)))throw Error('Expected absolute input and output paths');
  const base=gitPaths(['rev-parse','HEAD'])[0].trim(),tracked=gitPaths(['ls-files','-z']);
  const node=readNodeEvidence(directory,{base,tracked}),read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const reports=[...readPlannerReports(directory),...artifactNames.map(name=>read(path.join(directory,name,'report.json')))];
  const gitlink=read(gitlinkFile);
  if(gitlink?.schema!==1||gitlink.kind!=='validated-node-gitlink-observations-only'||gitlink.commit!==base||
    gitlink.node!==process.version||!Array.isArray(gitlink.proofs))throw Error('Invalid validated Gitlink report');
  const result=inventory({node,reports,gitlink});
  const report={schema:1,kind:'runtime-uncertainty-inventory-only',commit:base,node:process.version,...result};
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({uncertaintyInventory:true,roots:result.rows.length,
    staticUnknownRoots:result.rows.filter(row=>row.reasons.some(reason=>reason.origin==='static')).length,
    runtimeUnknownRoots:result.rows.filter(row=>row.reasons.some(reason=>reason.origin==='runtime')).length,
    categories:result.categories.map(({origin,category,rootCount,occurrences})=>({origin,category,rootCount,occurrences}))}));
}
if(require.main===module)main();
module.exports={classify,inventory};
