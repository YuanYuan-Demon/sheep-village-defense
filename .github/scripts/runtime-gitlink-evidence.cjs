'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {root}=require('./test-discovery.cjs');
const {readNodeEvidence}=require('./runtime-node-evidence.cjs');
const sorted=values=>[...new Set(values)].sort();
const safe=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const sha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
function git(cwd,args){return execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024});}
function parseTree(raw) {
  const entries=new Map();
  for(const line of raw.split('\0').filter(Boolean)){
    const match=/^([0-7]{6}) (blob|tree|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
    if(!match||!safe(match[4])||entries.has(match[4]))throw Error('Invalid Git tree entry');
    entries.set(match[4],{mode:match[1],type:match[2],sha:match[3]});
  }
  return entries;
}
function links(tree){return new Map([...tree].filter(([,item])=>item.mode==='160000'&&item.type==='commit'));}
function locate(observed,gitlinks){
  return [...gitlinks.keys()].filter(link=>observed.startsWith(link+'/')).sort((a,b)=>b.length-a.length)[0];
}
function createProof({base,parentTree,rows,readSubmodule}){
  if(!sha(base))throw Error('Invalid parent commit');
  const gitlinks=links(parentTree),cache=new Map(),proofs=[];
  for(const row of rows){
    for(const observed of row.untrackedObserved){
      const link=locate(observed,gitlinks);if(!link)continue;
      if(!cache.has(link))cache.set(link,readSubmodule(link,gitlinks.get(link).sha));
      const moduleTree=cache.get(link);
      const inner=observed.slice(link.length+1),item=moduleTree.get(inner);
      if(!item||item.type!=='blob'||!['100644','100755'].includes(item.mode))continue;
      proofs.push({file:row.file,observed,gitlink:link,gitlinkCommit:gitlinks.get(link).sha,blob:item.sha});
    }
  }
  return {schema:1,kind:'gitlink-positive-observations-only',commit:base,node:process.version,proofs};
}
function validateProof(proof,{base,parentTree,evidence,readSubmodule}){
  if(proof?.schema!==1||proof.kind!=='gitlink-positive-observations-only'||proof.commit!==base||
    proof.node!==process.version||!Array.isArray(proof.proofs))throw Error('Invalid Gitlink evidence identity');
  const rows=[...evidence].filter(([,row])=>row.group==='data').map(([file,row])=>({file,untrackedObserved:row.untrackedObserved}));
  const expected=createProof({base,parentTree,rows,readSubmodule});
  require('node:assert/strict').deepEqual(proof,expected,'Gitlink evidence differs from pinned Git trees');
  const result=new Map();
  for(const [file,row] of evidence){
    const additions=proof.proofs.filter(p=>p.file===file).map(p=>p.gitlink);
    result.set(file,{...row,observed:sorted([...row.observed,...additions]),gitlinkObservations:sorted(additions)});
  }
  return result;
}
function context(){
  const base=git(root,['rev-parse','HEAD']).trim(),parentTree=parseTree(git(root,['ls-tree','-r','-z',base]));
  const readSubmodule=(link,commit)=>{
    const cwd=path.join(root,link);
    if(git(cwd,['rev-parse','--show-toplevel']).trim().replaceAll('\\','/').toLowerCase()!==cwd.replaceAll('\\','/').toLowerCase()||
      git(cwd,['rev-parse','HEAD']).trim()!==commit)throw Error('Submodule checkout not pinned: '+link);
    return parseTree(git(cwd,['ls-tree','-r','-z',commit]));
  };
  return {base,parentTree,readSubmodule};
}
function main(){
  const [mode,input,output]=process.argv.slice(2);
  if(!['collect','validate'].includes(mode)||![input,output].every(x=>x&&path.isAbsolute(x)))throw Error('Expected mode and absolute paths');
  const options=context(),read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  let report;
  if(mode==='collect'){
    const data=read(input);
    if(data.commit!==options.base||data.node!==process.version||data.group!=='data'||data.failed!==0)throw Error('Invalid data report');
    report=createProof({...options,rows:data.rows});
  }else{
    const tracked=[...options.parentTree.keys()],node=readNodeEvidence(input,{base:options.base,tracked});
    const proof=read(path.join(input,'runtime-data-observations','gitlink-proof.json'));
    const evidence=validateProof(proof,{...options,evidence:node.evidence});
    const rows=[...evidence].map(([file,row])=>({file,...row}));
    report={schema:1,kind:'validated-node-gitlink-observations-only',commit:options.base,node:process.version,rows,proofs:proof.proofs};
    console.log(JSON.stringify({gitlinkEvidenceValidated:true,roots:rows.length,proofs:proof.proofs.length,
      mappedRoots:rows.filter(row=>row.gitlinkObservations.length).length,unknownRoots:rows.filter(row=>row.unknown.length).length}));
  }
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
if(require.main===module)main();
module.exports={parseTree,createProof,validateProof};
