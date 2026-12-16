'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {gitPaths,root}=require('./test-discovery.cjs');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const safePath=value=>typeof value==='string'&&value.length>0&&!path.posix.isAbsolute(value)&&
  !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const sorted=values=>[...new Set(values)].sort();

function chunkRecord(chunk,{repositoryRoot,tracked,kind}) {
  if(chunk?.type!=='chunk'||!safePath(chunk.fileName)||typeof chunk.code!=='string'||!chunk.modules)
    throw Error('Invalid build chunk');
  const sources=[],unknown={};
  const note=reason=>unknown[reason]=(unknown[reason]||0)+1;
  for(const id of Object.keys(chunk.modules)) {
    if(id.includes('\0')||!path.isAbsolute(id)){note('virtual-or-non-file-module');continue;}
    const relative=path.relative(repositoryRoot,id).split(path.sep).join('/');
    if(!safePath(relative)){note('outside-repository-module');continue;}
    if(relative.split('/').includes('node_modules')){note('package-module');continue;}
    if(!tracked.has(relative)){note('untracked-or-transformed-module');continue;}
    sources.push(relative);
  }
  return {kind,file:chunk.fileName,sha256:sha(chunk.code),sources:sorted(sources),unknown};
}
function browserBuildPlugin(kind,{directory=process.env.CI_BROWSER_BUILD_MAP_DIR,repositoryRoot=root,tracked,commit}={}) {
  if(!directory)return null;
  if(!path.isAbsolute(directory)||!['main','worker'].includes(kind))throw Error('Invalid build observation configuration');
  const known=tracked??new Set(gitPaths(['ls-files','-z']));
  const identity=commit??gitPaths(['rev-parse','HEAD'])[0].trim();
  if(!/^[0-9a-f]{40}$/i.test(identity))throw Error('Invalid build checkout identity');
  return {name:'ci-browser-build-map-'+kind,apply:'build',enforce:'post',
    generateBundle:{order:'post',handler(_options,bundle){
      const chunks=Object.values(bundle).filter(item=>item.type==='chunk')
        .map(chunk=>chunkRecord(chunk,{repositoryRoot,tracked:known,kind}));
      fs.mkdirSync(directory,{recursive:true});
      fs.writeFileSync(path.join(directory,crypto.randomUUID()+'.json'),JSON.stringify({schema:1,commit:identity,node:process.version,chunks})+'\n',{flag:'wx'});
    }}};
}
function joinObservations({browser,records,repositoryRoot,distRoot,tracked,commit,artifactDigest}) {
  if(browser?.schema!==1||browser.kind!=='browser-generated-observations-only'||browser.commit!==commit||
     browser.node!==process.version||!/^[0-9a-f]{40}$/i.test(commit||'')||!Array.isArray(browser.generatedPaths))
    throw Error('Invalid browser observation identity');
  const candidates=new Map(),known=new Set(tracked);
  for(const record of records) {
    if(record?.schema!==1||record.commit!==commit||record.node!==process.version||!Array.isArray(record.chunks))throw Error('Invalid build mapping record');
    for(const chunk of record.chunks) {
      if(!['main','worker'].includes(chunk?.kind)||!safePath(chunk.file)||!(/^[0-9a-f]{64}$/.test(chunk.sha256||''))||
        !Array.isArray(chunk.sources)||chunk.sources.some(source=>!safePath(source)||!known.has(source))||
        !chunk.unknown||Object.values(chunk.unknown).some(n=>!Number.isSafeInteger(n)||n<1))
        throw Error('Invalid chunk mapping evidence');
      const key=chunk.file+'\0'+chunk.sha256;
      if(!candidates.has(key))candidates.set(key,[]);
      candidates.get(key).push(chunk);
    }
  }
  const rows=[],observed=new Set();
  for(const row of browser.generatedPaths) {
    const prefix='game-client/dist/';
    if(typeof row?.path!=='string'||!row.path.startsWith(prefix)||!safePath(row.path.slice(prefix.length))||observed.has(row.path))
      throw Error('Invalid or duplicate browser generated path');
    observed.add(row.path);
    const file=row.path.slice(prefix.length);
    let digest;
    if(artifactDigest)digest=artifactDigest(row.path);
    else {
      const artifact=path.join(distRoot,file);
      if(!fs.statSync(artifact,{throwIfNoEntry:false})?.isFile())throw Error('Missing observed build artifact');
      digest=sha(fs.readFileSync(artifact));
    }
    if(!/^[0-9a-f]{64}$/.test(digest||''))throw Error('Invalid observed artifact digest');
    const matches=candidates.get(file+'\0'+digest)||[];
    const sources=new Set(matches.flatMap(chunk=>chunk.sources)),unknown={};
    for(const chunk of matches)for(const [reason,count] of Object.entries(chunk.unknown))unknown[reason]=(unknown[reason]||0)+count;
    const methods=sorted(matches.map(chunk=>'rollup-'+chunk.kind));
    // Vite public assets are copied, not bundled. Require a tracked same-path byte match.
    const publicSource='game-client/public/'+file;
    if(known.has(publicSource)&&fs.statSync(path.join(repositoryRoot,publicSource),{throwIfNoEntry:false})?.isFile()&&
       sha(fs.readFileSync(path.join(repositoryRoot,publicSource)))===digest){
      sources.add(publicSource);methods.push('public-byte-match');
    }
    if(!sources.size)unknown['no-tracked-source-mapping']=1;
    rows.push({generated:row.path,sha256:digest,sources:sorted(sources),methods:sorted(methods),unknown});
  }
  return {schema:1,kind:'browser-source-positive-observations-only',commit,node:process.version,
    entry:browser.entry,browserUnknown:browser.unknown,rows,
    sourceMapping:'partial-positive-only',sources:sorted(rows.flatMap(row=>row.sources))};
}
function main() {
  const [browserFile,buildDirectory,output]=process.argv.slice(2);
  if(![browserFile,buildDirectory,output].every(value=>value&&path.isAbsolute(value)))throw Error('Expected absolute report, build map and output paths');
  const browser=JSON.parse(fs.readFileSync(browserFile,'utf8'));
  const files=fs.readdirSync(buildDirectory).filter(file=>file.endsWith('.json'));
  if(!files.length)throw Error('No build metadata');
  const records=files.map(file=>JSON.parse(fs.readFileSync(path.join(buildDirectory,file),'utf8')));
  const commit=gitPaths(['rev-parse','HEAD'])[0].trim();
  const report=joinObservations({browser,records,repositoryRoot:root,distRoot:path.join(root,'game-client/dist'),tracked:gitPaths(['ls-files','-z']),commit});
  const mapped=report.rows.filter(row=>row.sources.length);
  if(!mapped.some(row=>row.methods.includes('rollup-main')))throw Error('Missing observed main chunk source mapping');
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({browserSourceEvidence:true,observedArtifacts:report.rows.length,mappedArtifacts:mapped.length,
    workerMapped:mapped.filter(row=>row.methods.includes('rollup-worker')).length,
    unmappedArtifacts:report.rows.length-mapped.length,trackedSources:report.sources.length,sourceMapping:report.sourceMapping}));
}
if(require.main===module)main();
module.exports={chunkRecord,browserBuildPlugin,joinObservations};
