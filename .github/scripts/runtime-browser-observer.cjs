'use strict';
const fs=require('node:fs'),path=require('node:path');
function distFiles(directory) {
  return new Set(fs.readdirSync(directory,{recursive:true,withFileTypes:true})
    .filter(entry=>entry.isFile()).map(entry=>path.relative(directory,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')));
}
function createBrowserObserver({origin,distRoot}) {
  const expectedOrigin=new URL(origin).origin,known=distFiles(distRoot),paths=new Map(),unknown=new Map();
  let requests=0,responses=0,failed=0;
  const noteUnknown=reason=>unknown.set(reason,(unknown.get(reason)||0)+1);
  function note(raw,kind,status) {
    let url;
    try {url=new URL(raw);} catch {noteUnknown('invalid-url');return;}
    if(!['http:','https:'].includes(url.protocol)){noteUnknown('non-http-resource');return;}
    if(url.origin!==expectedOrigin){noteUnknown('external-origin');return;}
    let file;
    try {file=decodeURIComponent(url.pathname.slice(1))||'index.html';}catch{noteUnknown('invalid-path-encoding');return;}
    if(file.includes('\\')||file.split('/').some(part=>!part||part==='.'||part==='..')||!known.has(file)){
      noteUnknown('unmapped-generated-path');return;
    }
    if(!paths.has(file))paths.set(file,{path:'game-client/dist/'+file,kinds:new Set(),statuses:new Set()});
    const row=paths.get(file);row.kinds.add(kind);if(Number.isInteger(status))row.statuses.add(status);
  }
  function attach(context) {
    context.on('request',request=>{requests++;note(request.url(),'request');});
    context.on('response',response=>{responses++;note(response.url(),response.fromServiceWorker()?'service-worker-response':'response',response.status());});
    context.on('requestfailed',request=>{failed++;note(request.url(),'failed-request');});
    context.on('serviceworker',worker=>note(worker.url(),'service-worker'));
    const seen=new WeakSet();
    const attachPage=page=>{
      if(seen.has(page))return;seen.add(page);
      page.on('worker',worker=>note(worker.url(),'dedicated-worker'));
    };
    context.on('page',attachPage);
    for(const page of context.pages())attachPage(page);
  }
  function report() {
    const generatedPaths=[...paths.values()].map(row=>({path:row.path,kinds:[...row.kinds].sort(),statuses:[...row.statuses].sort((a,b)=>a-b)})).sort((a,b)=>a.path.localeCompare(b.path));
    return {schema:1,kind:'browser-generated-observations-only',entry:'game-client/tools/browser-test.mjs',
      requests,responses,failed,generatedPaths,unknown:Object.fromEntries([...unknown].sort()),
      sourceMapping:'unresolved',coverage:'playwright-context-positive-observations'};
  }
  function write(output,{commit,node=process.version}={}) {
    if(!path.isAbsolute(output)||!/^[0-9a-f]{40}$/i.test(commit||''))throw Error('Invalid browser evidence destination or commit');
    const result=report();
    if(!result.generatedPaths.some(row=>row.path==='game-client/dist/index.html'&&row.kinds.includes('request'))||
       !result.generatedPaths.some(row=>/^game-client\/dist\/assets\/.*\.js$/.test(row.path)&&row.kinds.includes('request'))||
       !result.requests||!result.responses)throw Error('Missing browser page or script observations');
    fs.mkdirSync(path.dirname(output),{recursive:true});
    fs.writeFileSync(output,JSON.stringify({...result,commit,node},null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({browserEvidence:true,requests:result.requests,responses:result.responses,failed:result.failed,
      generatedPaths:result.generatedPaths.length,workerPaths:result.generatedPaths.filter(row=>row.kinds.includes('dedicated-worker')).length,
      serviceWorkerPaths:result.generatedPaths.filter(row=>row.kinds.includes('service-worker')).length,unknown:result.unknown,sourceMapping:result.sourceMapping}));
  }
  return {attach,report,write};
}
module.exports={createBrowserObserver};
