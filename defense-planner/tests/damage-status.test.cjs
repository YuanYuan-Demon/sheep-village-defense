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
  assert.deepEqual(h.events.map(e=>[e.source,e.damage]),[['poison',2],['burn',4]]);
  assert.equal(w.burn,12);
  assert.equal(w.castStatusTime,.2);
  h.settleWolfStatuses(w,50,true,false);
  assert.equal(w.poison.length,0);
  assert.equal(w.castStatusTime,0);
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

test('canary: adding a shield removes expired entries and preserves the strongest active shield',()=>{
  const w=wolf();
  addShield(w,.8,5,0);
  addShield(w,.4,12,0);
  addShield(w,.2,15,5);
  assert.deepEqual(w.shields,[{rate:.4,until:12},{rate:.2,until:15}]);
  assert.equal(shieldAt(w,5),.4);
  assert.equal(shieldAt(w,12),.2);
  assert.equal(shieldAt(w,15),0);
});
