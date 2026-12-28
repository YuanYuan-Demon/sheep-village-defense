'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const Data = require('../src/data/data.js');
const { towers, supports, towerTypes, towerCost, budget, inAura, gemEffects, towerAbility, availableGems, piercingLanes, prepareTowerRoster } = require('../src/simulation/tower-attributes.ts');
const { poly, toFrames } = require('../src/simulation/simulation-math.ts');
const board = cells => ({ width: 6, height: 3, terrain: Array.from({length:3}, () => Array(6).fill(10)), cells });

test('tower tables and upgrade costs preserve original generated data and rounding', () => {
  assert.equal(towers, Data.towers);
  assert.equal(Object.getPrototypeOf(supports), null);
  assert.deepEqual(towerTypes, ['shaota','paota','sandanta','xiangqianta','bodongta']);
  for (const type of towerTypes) {
    const stat = Data.towers[type];
    let total = stat.price;
    for (let level = 2; level <= stat.lev_max; level++) {
      const {a,b,c} = stat.build_cost;
      total += Math.round(a + b*level + c*level*level);
      assert.equal(towerCost(type, 0, level), total);
      assert.equal(towerCost(type, 1, level), total - stat.price);
    }
  }
  assert.equal(poly({a:1,b:2,c:3}, 4), 57);
  assert.equal(toFrames(.7), 18);
});
test('budget separates tower panel, support and wall totals, incremental upgrades and gems', () => {
  const cells = {A1:{type:'shaota',level:3,gem:'lv2'}, B1:{type:'wall'}, C1:{type:'panlong'}};
  const base = {A1:{type:'shaota',level:2},B1:{type:'wall'}};
  assert.deepEqual(budget(cells, base), {
    total:towerCost('shaota',0,3)+10+supports.panlong.price,
    panelCost:towerCost('shaota',0,3), incremental:towerCost('shaota',2,3)+supports.panlong.price,
    gems:{lv2:1}, supports:{panlong:1}
  });
  assert.deepEqual(availableGems({hong1:9,hong5:1,lv2:1,zi3:0}), ['hong5','lv2']);
});
test('gem rules retain thermal rounding, poison tile bonus and target/projectile flags', () => {
  assert.equal(gemEffects('shaota',1,'hong1').firePower,100);
  assert.equal(gemEffects('shaota',1,'lan1').frostPower,100);
  assert.equal(gemEffects('xiangqianta',7,'lan3').frostPower,10404);
  const poison = gemEffects('shaota',1,'lv2',10);
  assert.equal(gemEffects('shaota',1,'lv2',60).poison,poison.poison*2);
  assert.equal(poison.poisonTime,100);
  assert.equal(gemEffects('paota',1).airRate,0);
  assert.equal(gemEffects('shaota',1,'zi1').lightning,true);
  assert.equal(towerAbility({type:'xiangqianta',level:5}),0);
  assert.equal(towerAbility({type:'xiangqianta',level:5,gem:'hong2'}),12);
});
test('aura takes maximum on cardinal lines; roster order and inactive towers remain unchanged', () => {
  assert.equal(inAura(supports.panlong,0,0,1,1),false);
  assert.equal(inAura(supports.panlong,0,0,0,2),true);
  const plan = prepareTowerRoster(board({
    F3:{type:'shaota',level:1},B2:{type:'xiangqianta',level:1},
    C1:{type:'panlong'},C3:{type:'panlong'},C2:{type:'sandanta',level:1,gem:'hei1'}
  }));
  assert.deepEqual(plan.roster.map(t=>t.key),['C2','F3']);
  assert.deepEqual(plan.inactiveTowers,[{key:'B2',x:1,y:1,ability:0}]);
  const single = prepareTowerRoster(board({C1:{type:'panlong'},C2:{type:'sandanta',level:1,gem:'hei1'}}));
  assert.equal(plan.roster[0].cooldownRate,single.roster[0].cooldownRate);
  assert.equal(plan.roster[0].cooldown,Math.ceil(2500/plan.roster[0].cooldownRate));
});
test('piercing lanes use ground passability and preserve manual approaches', () => {
  const b = board({C2:{type:'wall'}});
  assert.equal(piercingLanes(b,0,1,6).find(l=>l.dx===1).length,1.5);
  const manual = {width:3,height:1,entry:{cell:'A1',dir:'west',length:2},exit:{cell:'C1',dir:'east',length:1},cells:{}};
  assert.equal(piercingLanes(manual,0,0,6).find(l=>l.dx===-1).length,2.5);
});
