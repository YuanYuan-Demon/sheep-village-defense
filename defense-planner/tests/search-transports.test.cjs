'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {RemoteLayoutSearch:remote}=require('../web/browser-search.ts');
const board={scenario:{map:'m1',score:1}},caps={silver:100,gems:{}},target=.9;
const result={board:null,review:null,tested:3};
test('HTTP transport preserves split NDJSON messages, progress order and result',async t=>{
  const requests=[],calls=[],enc=new TextEncoder();
  const stream=new ReadableStream({start(controller){
    for(const chunk of ['{"type":"pro','gress","count":2,"stage":"train"}\n','{"type":"result","result":'+JSON.stringify(result)+'}\n'])controller.enqueue(enc.encode(chunk));
    controller.close();
  }});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push([url,JSON.parse(options.body)]);
    return new Response(stream,{headers:{'Content-Type':'application/x-ndjson'}});
  });
  assert.deepEqual(await remote.search(board,caps,target,()=>calls.push('checkpoint'),(count,stage)=>calls.push([count,stage])),result);
  assert.deepEqual(requests,[['/api/search',{board,caps,target}]]);
  assert.deepEqual(calls,['checkpoint',[2,'train'],'checkpoint']);
  assert.equal(stream.locked,false);
});
test('HTTP transport preserves error and missing result handling',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response('{"type":"error","message":"solver failed"}\n',{headers:{'Content-Type':'application/x-ndjson'}}));
  await assert.rejects(remote.search(board,caps,target),/solver failed/);
  mock.mock.mockImplementation(async()=>new Response('',{headers:{'Content-Type':'application/x-ndjson'}}));
  await assert.rejects(remote.search(board,caps,target),/返回结果前断开/);
});
test('worker transport serializes progress and terminates on result or cancellation',async()=>{
  const {RemoteLayoutSearch:site}=await import('../web/site-search.ts');
  const previous=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  const workers=[],calls=[];
  class FakeWorker {
    constructor(url,options){this.url=url;this.options=options;this.terminated=false;workers.push(this);}
    postMessage(request){this.request=request;queueMicrotask(()=>{
      this.onmessage({data:{type:'progress',count:1,stage:'train'}});
      this.onmessage({data:{type:'result',result}});
    });}
    terminate(){this.terminated=true;}
  }
  Object.defineProperty(globalThis,'Worker',{configurable:true,writable:true,value:FakeWorker});
  try {
    assert.deepEqual(await site.search(board,caps,target,async()=>{calls.push('checkpoint');},async(count,stage)=>calls.push([count,stage])),result);
    assert.deepEqual(calls,['checkpoint',[1,'train']]);
    assert.deepEqual(workers[0].request,{board,caps,target});
    assert.equal(workers[0].options.type,'module');
    assert.ok(workers[0].url.pathname.endsWith('/site-search-worker.js'));
    assert.equal(workers[0].terminated,true);
    const controller=new AbortController();
    const pending=site.search(board,caps,target,undefined,undefined,controller.signal);
    controller.abort(new Error('cancelled'));
    await assert.rejects(pending,/cancelled/);
    assert.equal(workers[1].terminated,true);
  } finally {
    if(previous)Object.defineProperty(globalThis,'Worker',previous);else delete globalThis.Worker;
  }
});

const { validateSearch } = require('../server/search-request.ts');
test('HTTP search request validates geometry, resource caps and shared search contract',()=>{
  const B=require('../src/simulation/battle.ts');
  const {validatePlan}=require('../web/plan-state.ts');
  const board=validatePlan(B.preset()),caps={...board.limits,searchSeed:1,profile:true};
  const request={board,caps,target:.99};
  const result=validateSearch(request);
  assert.deepEqual(result.board.cells,board.cells);
  assert.deepEqual(result.board.baseline,board.baseline);
  assert.deepEqual(result.caps,caps);assert.equal(result.target,.99);
  for(const invalid of [
    {...request,target:NaN},
    {...request,board:{...board,width:25}},
    {...request,board:{...board,entry:{...board.entry,dir:'invalid'}}},
    {...request,board:{...board,cells:{A1:{type:'wall'}}}},
    {...request,caps:{...caps,gems:{unknown:1}}},
    {...request,caps:{...caps,samples:0}},
    {...request,caps:{...caps,searchSeed:-1}},
    {...request,caps:{...caps,alnsAblation:{unknown:true}}}
  ])assert.throws(()=>validateSearch(invalid),Error);
});
