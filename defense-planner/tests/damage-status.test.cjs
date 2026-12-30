'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createDamageSystem, addShield, shieldAt, liveLink, frostSlow, inFriendlySkillRange, interruptCasting } = require('../src/simulation/damage-status.ts');
const { gemEffects } = require('../src/simulation/tower-attributes.ts');
const wolf = (index = 0, extra = {}) => ({
  index, hp:1000, x:0, y:0, progress:0, burn:0, data:{width:600,poison:1,fire:1},
  airborne:false, speed:1, speedSub:1000, frightenedUntil:0, stunnedUntil:0, silencedUntil:0,
  castStatusTime:0, castAt:-1, casting:null, stopped:0, poison:[], curse:null, ...extra,
});
const tower = extra => ({key:'B2',x:0,y:1,...gemEffects('shaota',1),...extra});
function harness(activeWolves, extra = {}) {
  const events=[],deaths=[],draws=[];
  const system=createDamageSystem({activeWolves,roll:p=>{draws.push(p);return true;},
    die:(w,frame)=>deaths.push([w.index,frame]),interrupt:(w,frame)=>interruptCasting(w,frame,e=>events.push(e)),
    locate:()=>{},paths:null,onEvent:e=>events.push(e),...extra});
  return {...system,events,deaths,draws};
}

test('base truncation precedes critical ceiling, smooth and minimum damage',()=>{
  const w=wolf(), h=harness([w]);
  h.attack(w,3.9,0,tower({critChance:1,critBonus:.8,critEffect:1}));
  assert.equal(w.hp,994);
  assert.deepEqual(h.draws,[1]);
  w.data.strsmooth=[.7,2000];
  h.attack(w,100,1,tower({critChance:0}));
  assert.equal(w.hp,964);
  h.attack(w,.5,2,tower({critChance:0}));
  assert.equal(w.hp,963);
  assert.deepEqual(h.events.map(e=>e.damage),[6,30,1]);
});
test('shield maximum and expiry, strict friendly range, linked caster damage precedes target',()=>{
  const caster=wolf(1,{x:1}),target=wolf(),h=harness([target,caster]);
  addShield(target,.2,10,0);addShield(target,.5,5,0);
  assert.equal(shieldAt(target,4),.5);assert.equal(shieldAt(target,5),.2);assert.equal(shieldAt(target,10),0);
  assert.equal(inFriendlySkillRange(caster,target,800),false);
  assert.equal(inFriendlySkillRange(caster,target,801),true);
  target.soulLink={caster,generation:undefined,ratio:.4,until:20};
  assert.ok(liveLink(target,10));
  h.attack(target,10,10,tower({critChance:0}));
  assert.deepEqual(h.events.map(e=>[e.wolf,e.source,e.damage]),[[1,'soul-link',4],[0,'direct',6]]);
  caster.linkGeneration=1;
  assert.equal(liveLink(target,11),undefined);
  h.attack(target,10,11,tower({critChance:0}));
  assert.equal(h.events.at(-1).damage,10);
});
test('periodic resistance before truncation, strongest active poison and thermal decay',()=>{
  const w=wolf(0,{burn:24,data:{width:600,poison:.98,fire:.95},poison:[{damage:8,until:25},{damage:3,until:50}],castStatusTime:.4});
  const h=harness([w]);
  h.periodicDamage(w,1,.98,0,'poison');
  assert.equal(w.hp,1000);
  h.settleWolfStatuses(w,25,true,true);
  assert.deepEqual(h.events.map(e=>[e.source,e.damage]),[['poison',7],['burn',4]]);
  assert.deepEqual(w.poison,[{damage:3,until:50}]);
  assert.equal(w.burn,12);
  assert.equal(w.castStatusTime,.2);
  h.settleWolfStatuses(w,50,true,false);
  assert.deepEqual(h.events.at(-1).damage,2);
  assert.equal(w.poison.length,0);
  assert.equal(w.castStatusTime,0);
});
test('同强度毒只保留最长剩余时间，新命中可刷新，非整秒的衰减帧也要移除',()=>{
  const w=wolf(),h=harness([w]);
  const dose=poisonTime=>tower({poison:.5,poisonTime,critChance:0});
  h.attack(w,10,1,dose(100));
  h.attack(w,10,9,dose(50));
  assert.deepEqual(w.poison,[{damage:5,until:100}]);
  h.attack(w,10,14,dose(100));
  assert.deepEqual(w.poison,[{damage:5,until:110}]);
  h.settleWolfStatuses(w,100,true,false);
  h.settleWolfStatuses(w,110,false,false);
  assert.deepEqual(w.poison,[]);
  h.settleWolfStatuses(w,125,true,false);
  assert.deepEqual(h.events.filter(e=>e.source==='poison').map(e=>[e.frame,e.damage]),[[100,5]]);
});
test('进入无敌地形阻止新命中，已有毒和燃烧仍按各自相位扣血',()=>{
  const w=wolf(),h=harness([w]);
  const shot=tower({poison:.5,poisonTime:50,firePower:16,critChance:0});
  h.attack(w,10,0,shot);
  w.invincible=true;
  h.attack(w,10,9,shot);
  h.settleWolfStatuses(w,10,false,true);
  h.settleWolfStatuses(w,25,true,false);
  assert.deepEqual(h.events.map(e=>[e.frame,e.source,e.damage]),[[0,'direct',10],[10,'burn',4],[25,'poison',5]]);
  assert.equal(w.hp,981);
});
test('curse expires before poison and interrupts same-layer neighbors only',()=>{
  const w=wolf(0,{curse:{power:2,damage:9,until:5},poison:[{damage:3,until:20}]}),
    other=wolf(1,{x:.5,casting:{skill:{kind:'cloud'}},castStatusTime:2,stopped:5}),
    air=wolf(2,{airborne:true}),invincible=wolf(3,{invincible:true});
  const h=harness([w,other,air,invincible]);
  h.settleWolfStatuses(w,5,true,false);
  assert.deepEqual(h.events.map(e=>[e.type,e.wolf,e.source]),[['damage',0,'curse'],['interrupt',1,undefined],['damage',0,'poison']]);
  assert.equal(w.curse,null);assert.equal(other.casting,null);assert.equal(other.silencedUntil,55);
  assert.equal(air.silencedUntil,0);assert.equal(invincible.silencedUntil,0);
});
test('fatal hit invokes death exactly once and skips secondary effects; ice fourth root is preserved',()=>{
  const w=wolf(0,{hp:2}),h=harness([w]);
  h.attack(w,10,7,tower({firePower:100,critChance:0}));
  assert.deepEqual(h.deaths,[[0,7]]);
  assert.equal(w.burn,0);
  h.attack(w,10,8,tower({critChance:0}));
  assert.equal(h.events.length,1);
  assert.equal(frostSlow({burn:-16,data:{frost:.5}}),.03);
  assert.equal(frostSlow({burn:-4,data:{}}),0);
});

test('frost hits use the skill strength immediately and signed accumulation on later steps',()=>{
  const w=wolf(0,{burn:8,data:{width:600,frost:.5}}),h=harness([w]);
  const ice=tower({frostPower:16,critChance:0});
  h.attack(w,1,1,ice,.5,'splash');
  assert.equal(w.burn,0);
  assert.equal(w.speed,.97);
  assert.equal(w.speedSub,970);
  h.attack(w,1,2,ice);
  h.attack(w,1,3,ice);
  assert.equal(w.speed,.97*.97*.97);
  assert.equal(w.burn,-32);
  assert.equal(frostSlow(w),Math.sqrt(Math.sqrt(32))*.03*.5);
  w.burn=-8;
  h.settleWolfStatuses(w,25,false,true);
  assert.equal(w.burn,-4);
  assert.equal(frostSlow(w),0);
  h.settleWolfStatuses(w,50,false,true);
  assert.equal(w.burn,0);
});
test('duplicate vertigo still rolls but cannot extend an existing stun before decay',()=>{
  const w=wolf(0,{data:{width:600,vertigo:1.18}}),h=harness([w]);
  const stun=tower({stunTime:50,stunChance:.11,critChance:0});
  for(const f of [3,59,60]) h.attack(w,1,f,stun,.5,'splash');
  assert.deepEqual(h.draws,Array(3).fill(.11*1.18*.5));
  assert.deepEqual(h.events.filter(e=>e.type==='stun').map(e=>[e.frame,e.applied,e.until]),
    [[3,true,61],[59,false,61],[60,true,121]]);
  const plain=wolf();
  h.attack(plain,1,5,stun);
  assert.equal(plain.stunnedUntil,61); // eleven subtractions, then next movement
});
test('splash scales knockback distance only, a failed placement pauses and interrupts casting',()=>{
  const w=wolf(0,{data:{width:600,beat:.92},casting:{skill:{kind:'cloud'}},castStatusTime:1});
  const shifts=[];
  const h=harness([w],{paths:{knockback:(unit,angle,amount)=>{shifts.push([unit.index,angle,amount]);return false;}}});
  const pulse=tower({knockbackChance:.08,knockbackDistance:.8,critChance:0});
  h.attack(w,5,3,pulse,.5,'splash',Math.PI);
  assert.deepEqual(h.draws,[.08*.92]);
  assert.deepEqual(shifts,[[0,Math.PI,.8*.92*.5]]);
  assert.equal(h.events.at(-1).outcome,'pause');
  assert.equal(w.stunnedUntil,6);
  assert.equal(w.casting,null);
  assert.equal(w.progress,0);
});
