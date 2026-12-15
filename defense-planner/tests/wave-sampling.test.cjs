'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { maps, wolves } = require('../src/data/data.js');
const { sampleWaves, sampleBossWaves, sampleRandomBossWaves, describeBossWave, waveConfig, replayConfig } = require('../src/evaluation/wave-sampling.ts');

test('ordinary samples preserve exact pre-extraction order, entrances and combat seeds',()=>{
  assert.deepEqual(sampleWaves(maps.m1,2,123),[
    {order:['dahuil','dahuil','xiaohuil','xiaohuil','dahuil','dahuil'],entranceRolls:[0.9907452340703458,0.18843599455431104,0.010724242078140378,0.590809385292232,0.35542518203146756,0.5210819931235164],combatSeed:4177026649},
    {order:['xiaohuil','xiaohuil','xiaohuil','dahuil','dahuil','dahuil'],entranceRolls:[0.9279666282236576,0.708297973498702,0.9531409696210176,0.07921376219019294,0.6006559287197888,0.41270251641981304],combatSeed:1843731207},
  ]);
});
test('ordinary sampling excludes boss population, retains residual population and rejects unavailable pools',()=>{
  const map={population:3,proportions:[[.5,'H_bld'],[1,'abl']]};
  const waves=sampleWaves(map,5,7);
  assert.equal(wolves.H_bld.pop,99);assert.equal(wolves.abl.pop,2);
  assert(waves.every(w=>w.order.length===1 && w.order[0]==='abl' && w.order.reduce((sum,id)=>sum+wolves[id].pop,0)===2));
  assert.throws(()=>sampleWaves({population:1,proportions:[[1,'missing-wolf']]},1,7),/人口或战斗配置/);
  assert.throws(()=>sampleWaves({population:0,proportions:[[1,'dahuil']]},1,7),/无可计算/);
  assert.throws(()=>sampleWaves({population:1,proportions:[['1','dahuil']]},1,7),/抽样配置无效/);
});
test('final boss samples preserve the configured order identity and exact combat seeds',()=>{
  const waves=sampleBossWaves(maps.m1,2,123);
  assert.deepEqual(waves,[{order:maps.m1.boss,bossWave:true,entranceRolls:[],combatSeed:3381219976},
    {order:maps.m1.boss,bossWave:true,entranceRolls:[],combatSeed:766838775}]);
  assert.equal(waves[0].order,maps.m1.boss);
  assert.equal(describeBossWave(maps.m1).order,maps.m1.boss);
  assert.ok(describeBossWave(maps.m8C).missing.length);
  assert.deepEqual(sampleBossWaves(maps.m8C,4,123),[]);
  assert.deepEqual(sampleBossWaves({...maps.m1,boss:[]},4,123),[]);
  const randomEntrance=sampleBossWaves({...maps.m1,entranceRule:-1},1,123)[0];
  assert.equal(randomEntrance.entranceRolls.length,maps.m1.boss.length);
  assert.notEqual(randomEntrance.combatSeed,waves[0].combatSeed);
});
test('random boss injection preserves ordinary order, entrance RNG and effect RNG',()=>{
  const ordinary=sampleWaves(maps.m2A,2,123),mixed=sampleRandomBossWaves(maps.m2A,2,123);
  assert.deepEqual(mixed[0],{
    order:['dahuil','baozul','dahuil','dahuil','feitianl','dahuil','baozul','feitianl','baozul','dahuil','feitianl','feitianl','daomu3','dahuil','dahuil'],
    entranceRolls:[0.5674672729801387,0.9279666282236576,0.708297973498702,0.9531409696210176,0.07921376219019294,0.6006559287197888,0.41270251641981304,0.8152758232317865,0.4680712556000799,0.5373134224209934,0.19745544902980328,0.9284775732085109,0.5416457180399448,0.5860603547189385,0.22611782955937088],
    combatSeed:4177026649,randomBossIndex:12,difficulty:1,
  });
  assert.equal(mixed[1].randomBossIndex,10);
  for(let i=0;i<mixed.length;i++){
    const {order,entranceRolls,combatSeed,randomBossIndex}=mixed[i];
    const rest=[...order],rolls=[...entranceRolls];rest.splice(randomBossIndex,1);rolls.splice(randomBossIndex,1);
    assert.deepEqual(rest,ordinary[i].order);assert.deepEqual(rolls,ordinary[i].entranceRolls);
    assert.equal(combatSeed,ordinary[i].combatSeed);
  }
  assert.deepEqual(sampleRandomBossWaves(maps.m1,3,123),[]);
  assert.deepEqual(sampleRandomBossWaves(maps.m2A,0,123),[]);
  assert.throws(()=>sampleRandomBossWaves({...maps.m2A,randomBoss:[[1,'daomu3']]},1,123),/抽样配置无效/);
});
test('all generated maps retain valid sampling rows and finite reproducible seeds',()=>{
  for(const [id,map] of Object.entries(maps)){
    if(map.proportions.length && map.proportions.some(([,wolf])=>wolves[wolf]?.pop<99 && wolves[wolf]?.pop<=map.population)){
      const waves=sampleWaves(map,1,123);
      assert.equal(waves.length,1,id);assert(Number.isInteger(waves[0].combatSeed),id);
      assert.deepEqual(sampleWaves(map,1,123),waves,id);
      if(map.randomBoss.length)assert.equal(sampleRandomBossWaves(map,1,123).length,1,id);
    }
    assert.deepEqual(sampleBossWaves(map,1,123),sampleBossWaves(map,1,123),id);
  }
});
test('formal and training replay config distinguish ordinary, mixed and final boss score and difficulty',()=>{
  const map=maps.m2A,config=waveConfig({scenario:{score:map.scoreMax+10}},map);
  const [ordinary]=sampleWaves(map,1,123),[mixed]=sampleRandomBossWaves(map,1,123),[boss]=sampleBossWaves(map,1,123);
  assert.equal(config.difficulty,1.3);
  assert.equal(replayConfig(config,map,ordinary).score,config.score);
  assert.equal(replayConfig(config,map,mixed).score,map.scoreMax-1);
  assert.equal(replayConfig(config,map,mixed).difficulty,mixed.difficulty);
  assert.equal(replayConfig(config,map,boss).score,map.scoreMax);
  assert.equal(replayConfig(config,map,boss).bossWave,true);
  const replay=replayConfig(config,map,{...ordinary,density:2,soloEntrance:1});
  assert.equal(replay.density,2);assert.equal(replay.soloEntrance,1);
  assert.equal(replay.entranceRolls,ordinary.entranceRolls);
});
