'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createWolfLifecycle } = require('../src/simulation/wolf-lifecycle.ts');

const wolf = (index = 0, extra = {}) => ({
  index,id:'fixture',boss:false,data:{},hp:0,maxHP:100,x:0,y:0,finish:5,progress:2,
  revives:0,speed:2,speedSub:2000,poison:[],burn:0,curse:null,stopped:0,castAt:-1,casting:null,
  castStatusTime:0,stunnedUntil:0,silencedUntil:0,frightenedUntil:0,invisibleUntil:0,sprintUntil:0,tauntUntil:0,...extra,
});
function harness(cloudTargets = []) {
  const events=[],paths=[],defeats=[],reborns=[];
  let removed=0;
  const system=createWolfLifecycle({cloudTargets,
    paths:{clear:(w,f,r)=>paths.push(['clear',w.index,f,r]),plan:(w,f,r)=>paths.push(['plan',w.index,f,r])},
    removeAlive:()=>{removed++;},recordDefeat:w=>defeats.push(w.index),
    spawnReborn:(w,f)=>reborns.push([w.index,f]),onEvent:e=>events.push(e),
  });
  return {...system,events,paths,defeats,reborns,get removed(){return removed;}};
}

test('ordinary death clears paths and dependents before defeat; dead copies are not counted twice',()=>{
  const w=wolf(),aliveCopy=wolf(1,{hp:20,cloneOf:w}),deadCopy=wolf(2,{cloneOf:w});
  w.clones=[aliveCopy,deadCopy];w.linkGeneration=3;
  const h=harness();h.die(w,7);
  assert.deepEqual(h.paths,[['clear',0,7,'death'],['clear',1,7,'clone-end']]);
  assert.deepEqual(h.events.map(e=>[e.type,e.wolf]),[['clone-end',1],['defeat',0]]);
  assert.equal(aliveCopy.hp,0);assert.equal(w.linkGeneration,4);
  assert.deepEqual(h.defeats,[0]);assert.equal(h.removed,2);assert.equal(h.dying.length,0);
});
test('mirror death bypasses burst and revival scheduling',()=>{
  const parent=wolf(),copy=wolf(1,{cloneOf:parent,revives:1,data:{burst:[1000,2],revive:[1,.5]}});
  const h=harness();h.die(copy,0);
  assert.equal(h.removed,1);assert.deepEqual(h.defeats,[]);
  assert.deepEqual(h.paths,[['clear',1,0,'clone-end']]);
  assert.deepEqual(h.events,[{frame:0,type:'clone-end',wolf:1}]);assert.equal(h.dying.length,0);
});
test('burst rounds its deadline to status frames, seals inclusive range and defeats after callback',()=>{
  const near={key:'A1',x:1,y:0,cloudUntil:100,combo:{remaining:3}};
  const far={key:'C1',x:1.001,y:0,cloudUntil:0,combo:{remaining:3}};
  const h=harness([near,far]),w=wolf(0,{data:{burst:[1000,2]}});
  h.die(w,1);
  assert.equal(h.dying[0].burstAt,15);assert.equal(h.removed,0);
  h.settleDeaths(10);assert.equal(h.events.length,1);
  h.settleDeaths(15);
  assert.deepEqual(h.events.map(e=>e.type),['death','burst','cloud','defeat']);
  assert.equal(near.cloudUntil,100);assert.equal(near.combo,null);
  assert.equal(far.cloudUntil,0);assert.deepEqual(far.combo,{remaining:3});
  assert.equal(h.removed,1);assert.equal(h.dying.length,0);
});
test('reborn takes precedence over revive and keeps death queue isolated per battle',()=>{
  const h=harness(),other=harness(),w=wolf(0,{data:{reborn:['a','b'],revive:[1,.5]},revives:1});
  h.die(w,2);assert.equal(w.awaitingRevive,false);
  assert.equal(h.dying[0].rebornAt,125);assert.equal(h.dying[0].reviveAt,200);
  assert.equal(other.dying.length,0);
  h.settleDeaths(125);
  assert.deepEqual(h.events.map(e=>e.type),['death','reborn','defeat']);
  assert.deepEqual(h.reborns,[[0,125]]);assert.equal(h.removed,1);
  h.settleDeaths(200);assert.equal(h.events.length,3);assert.equal(h.dying.length,0);
});
test('revival restores truncated HP, clears transient statuses and replans without another defeat',()=>{
  const w=wolf(0,{maxHP:101,revives:1,data:{revive:[1,.5]},poison:[{damage:3,until:999}],burn:8,
    curse:{power:1,damage:5,until:999},stopped:9,stunnedUntil:9,silencedUntil:9,frightenedUntil:9,
    castAt:7,casting:{skill:{kind:'cloud'}},castStatusTime:1,invisibleUntil:9,sprintUntil:9,tauntUntil:9,
    shields:[{rate:.5,until:999}],soulLink:{caster:null,ratio:.5,until:999}});
  const h=harness();h.die(w,1);assert.equal(w.awaitingRevive,true);
  assert.equal(h.dying[0].reviveAt,200);
  h.settleDeaths(200);
  assert.equal(w.hp,50);assert.equal(w.revives,0);assert.equal(w.awaitingRevive,false);
  assert.deepEqual(w.poison,[]);assert.equal(w.curse,null);assert.equal(w.casting,null);
  assert.equal(w.shields,null);assert.equal(w.soulLink,null);assert.equal(w.castAt,-1);
  for(const key of ['speed','speedSub','burn','stopped','stunnedUntil','silencedUntil','frightenedUntil','castStatusTime','invisibleUntil','sprintUntil','tauntUntil'])assert.equal(w[key],0,key);
  assert.deepEqual(h.paths,[['clear',0,1,'death'],['plan',0,200,'revive']]);
  assert.equal(h.removed,0);assert.deepEqual(h.defeats,[]);assert.equal(h.dying.length,0);
  assert.deepEqual(h.events.at(-1),{frame:200,type:'revive',wolf:0,hp:50});
});

test('同一 5 帧周期内倒地的单位从下次衰减起计数，跨周期才改变到期帧',()=>{
  for (const frame of [0,1,2,3,4,5,1252,1690]) {
    const h=harness();
    h.die(wolf(0,{data:{reborn:['a'],burst:[1000,1],revive:[1,.5]},revives:1}),frame);
    const {burstAt,rebornAt,reviveAt}=h.dying[0];
    const next=frame+5-frame%5;
    assert.deepEqual([burstAt,rebornAt,reviveAt],[next+10,next+120,next+195]);
  }
});

test('a revived wolf never resumes the displacement from its previous life',()=>{
  const h=harness(),w=wolf(0,{data:{revive:[1,.5]},revives:1,shift:{dx:400,dy:0,frames:2,reason:'knockback'}});
  h.die(w,3);
  assert.equal(w.shift,null);
  h.settleDeaths(200);
  assert.equal(w.hp,50);
  assert.equal(w.shift,null);
});
