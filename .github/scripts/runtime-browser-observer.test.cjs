'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {EventEmitter}=require('node:events');
const {createBrowserObserver}=require('./runtime-browser-observer.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sheep-browser-evidence-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const distRoot=path.join(root,'dist');
  fs.mkdirSync(path.join(distRoot,'assets'),{recursive:true});
  for(const file of ['index.html','assets/main.js','assets/worker.js','sw.js'])fs.writeFileSync(path.join(distRoot,file),'');
  return {root,observer:createBrowserObserver({origin:'http://127.0.0.1:3210/',distRoot})};
}
test('browser context observation maps only actual generated files, omits raw URLs and preserves unknowns',t=>{
  const {root,observer}=fixture(t),context=new EventEmitter(),page=new EventEmitter();
  context.pages=()=>[page];observer.attach(context);context.emit('page',page);
  const url=s=>({url:()=>s});
  context.emit('request',url('http://127.0.0.1:3210/?private=query'));
  context.emit('request',url('http://127.0.0.1:3210/assets/main.js?v=private'));
  context.emit('response',{...url('http://127.0.0.1:3210/assets/main.js'),fromServiceWorker:()=>true,status:()=>200});
  context.emit('requestfailed',url('http://127.0.0.1:3210/assets/main.js'));
  context.emit('request',url('http://127.0.0.1:3210/missing.js'));
  context.emit('request',url('https://external.invalid/private'));
  page.emit('worker',url('http://127.0.0.1:3210/assets/worker.js'));
  page.emit('worker',url('blob:http://127.0.0.1:3210/private'));
  context.emit('serviceworker',url('http://127.0.0.1:3210/sw.js'));
  const report=observer.report();
  assert.equal(report.requests,4);assert.equal(report.responses,1);assert.equal(report.failed,1);
  assert.equal(report.generatedPaths.length,4);
  assert.deepEqual(report.unknown,{'external-origin':1,'non-http-resource':1,'unmapped-generated-path':1});
  assert.deepEqual(report.generatedPaths.find(row=>row.path.endsWith('main.js')).kinds,['failed-request','request','service-worker-response']);
  assert.equal(report.sourceMapping,'unresolved');
  assert(!JSON.stringify(report).includes('private'));assert(!JSON.stringify(report).includes('127.0.0.1'));
  const output=path.join(root,'report.json');observer.write(output,{commit:'a'.repeat(40)});
  assert.equal(JSON.parse(fs.readFileSync(output,'utf8')).commit,'a'.repeat(40));
  assert.throws(()=>observer.write(output,{commit:'a'.repeat(40)}),/EEXIST/);
});
test('empty observations and invalid identity cannot publish a report',t=>{
  const {root,observer}=fixture(t),output=path.join(root,'report.json');
  assert.throws(()=>observer.write(output,{commit:'a'.repeat(40)}),/Missing browser/);
  assert.throws(()=>observer.write(output,{commit:'wrong'}),/Invalid browser/);
  assert.equal(fs.existsSync(output),false);
});
