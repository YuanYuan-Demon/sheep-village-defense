'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createWolfSkills, isWolfSkill } = require('../src/simulation/wolf-skills.ts');
const data = require('../src/data/data.js');
const skill=(kind,params,extra={})=>({kind,params,warmup:0,cooldown:100,chance:1,health:[1,2,3,4],duration:1,...extra});
const clock=skill=>({skill,warmupTicks:0,cooldownTicks:0});
const wolf=(index=0,extra={})=>({index,id:'fixture',data:{width:600,poison:1,fire:1},hp:100,maxHP:100,
  x:0,y:0,progress:0,finish:4,route:[[0,0],[1,0],[2,0],[3,0],[4,0]],nextIndex:1,entrance:0,
  airborne:false,multiplier:1,speed:0,speedSub:0,burn:0,poison:[],curse:null,castStatusTime:0,
  casting:null,stopped:0,castAt:-1,nextCast:125,skillRandom:1,frightenedUntil:0,stunnedUntil:0,silencedUntil:0,
  invisibleUntil:0,sprintUntil:0,sprintRate:1,tauntUntil:0,descent:0,descentHeight:0,...extra});
function harness(activeWolves,extra={}){
  const events=[],spawns=[],cleared=[];
  const system=createWolfSkills({activeWolves,activeTowers:[],cloudTargets:[],minimumAbility:0,paths:null,
    locate:w=>{w.x=w.progress;},spawnNear:(...a)=>spawns.push(a),spawn:(...a)=>spawns.push(a),
    discardClone:()=>{},clearDependents:w=>cleared.push(w.index),sealTower:()=>{},removeAlive:()=>{},
    childAhead:.75,castTime:37,castStopExtra:0,castInterval:250,onEvent:e=>events.push(e),...extra});
  return {...system,events,spawns,cleared};
}
test('all generated event skill kinds match their positional parameter contracts',()=>{
  const schema={invisible:[],sprint:['number'],blink:['number'],summon:['string','number','number'],
    divide:['number','number'],morph:['string'],taunt:['number','number'],links:['number','number'],
    massTreatment:['number','number'],cloud:['number','number'],shield:['number','number','number']};
  const kinds=new Set();
  for(const w of Object.values(data.wolves))for(const e of w.events??[]){
    kinds.add(e.kind);assert.deepEqual(e.params.map(x=>typeof x),schema[e.kind],e.kind);
    assert.equal(isWolfSkill(e),true,`${w.name}: ${e.kind}`);
  }
  assert.deepEqual([...kinds].sort(),Object.keys(schema).sort());
});
test('fractional warmup and cooldown keep threshold-reaching ticks blocked',()=>{
  const w=wolf(0,{events:[clock(skill('invisible',[],{warmup:1.5,cooldown:.3}))]}),h=harness([w]);
  for(let frame=3;frame<=63;frame+=5)h.updateSkills(w,frame);
  assert.deepEqual(h.events.map(e=>e.frame),[43,53,63]);
  // Six AS3 Number subtractions for 1 s. Duplicate casts consume the
  // cooldown but do not replace the existing STATUS_HIDE.
  assert.deepEqual(h.events.map(e=>e.invisibleUntil),[70,70,70]);
  assert.equal(w.invisibleUntil,70);
  h.updateSkills(w,68);h.updateSkills(w,73);
  assert.equal(w.invisibleUntil,100);
});
test('blocked ticks advance clocks without drawing; no-route blink is skipped before clock and RNG',()=>{
  const blink=clock(skill('blink',[1000],{warmup:1})),other=clock(skill('invisible',[],{warmup:.2}));
  const w=wolf(0,{blocked:true,events:[blink,other]}),h=harness([w]);
  h.updateSkills(w,3);assert.equal(blink.warmupTicks,0);assert.equal(other.warmupTicks,1);assert.equal(w.skillRandom,1);
  h.updateSkills(w,8,true);assert.equal(blink.warmupTicks,1);assert.equal(w.skillRandom,1);
  h.updateSkills(w,13);assert.deepEqual(h.events.map(e=>e.skill),['invisible']);
  assert.equal(w.skillRandom,(Math.imul(1,1664525)+1013904223)>>>0);
});
test('cloud chooses first equal-distance eligible tower, delayed cast blocks later attempts',()=>{
  const tower=(key,ability=10)=>({key,x:1,y:0,ability,cloudUntil:0});
  const a=tower('A1'),b=tower('B1'),weak=tower('C1',0);
  const w=wolf(0,{events:[clock(skill('cloud',[1000,2])),clock(skill('invisible',[],{warmup:.2}))]}),
    h=harness([w],{cloudTargets:[weak,a,b],minimumAbility:1});
  h.updateSkills(w,3);assert.equal(w.casting.cloudTarget,a);assert.equal(w.casting.end,27);
  assert.equal(w.events[1].warmupTicks,1);assert.equal(h.events.length,1);
  h.updateSkills(w,8);assert.equal(h.events.length,1);
});
test('summon and morph preserve payloads, healing and shields preserve eligible target rules',()=>{
  const w=wolf(),target=wolf(1,{hp:25,x:.5}),h=harness([w,target]);
  h.useSkill(w,skill('summon',['xiaohuil',2,.5]),3);
  assert.deepEqual(h.spawns[0].slice(1),[['xiaohuil','xiaohuil'],.5,3,true]);
  h.useSkill(w,skill('massTreatment',[1000,.1]),4);assert.equal(target.hp,35);
  h.useSkill(w,skill('shield',[1000,5,.8]),5);assert.deepEqual(target.shields,[{rate:.8,until:130}]);
  h.useSkill(w,skill('morph',['other']),6);assert.equal(w.hp,0);
  assert.deepEqual(h.cleared,[0]);assert.deepEqual(h.spawns[1].slice(1),[['other'],1,6,false]);
});
test('static blink stops before portal and legacy summon keeps absolute timers',()=>{
  const w=wolf(0,{data:{width:600,poison:1,fire:1,summon:true}}),
    h=harness([w],{terrain:[[31,10,41,42,32]]});
  h.useSkill(w,skill('blink',[4000]),3);assert.equal(w.progress,1.999);
  h.legacySummon(w,125);assert.equal(w.castAt,162);assert.equal(w.nextCast,375);
  h.legacySummon(w,162);assert.deepEqual(h.spawns[0],['xiaohuil',0,2.749,162,true]);
});

test('generated skill boundary rejects unknown kinds, incomplete tuples and invalid numeric fields',()=>{
  const valid=skill('summon',['xiaohuil',2,.5]);
  assert.equal(isWolfSkill(valid),true);
  for(const invalid of [null,{}, {...valid,kind:'unknown'}, {...valid,params:['xiaohuil',2]},
    {...valid,params:[1,2,.5]}, {...valid,params:['xiaohuil',2,NaN]}, {...valid,duration:'1'},
    {...valid,health:[1,'2']}, {...valid,params:['xiaohuil',2,.5,0]}, {...valid,params:['xiaohuil',, .5]},
    {...valid,health:new Array(1)}, skill('shield',[1000,5])]){
    assert.equal(isWolfSkill(invalid),false);
  }
});
