'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {defenseObjective,compareCandidates,compareEconomy,screeningModes,cannotImprove,reviewOrder,residualThreat}=require('../src/evaluation/defense-objective.ts');
test('ordinary target and zero-leak boss targets rank ahead of cost; economy compresses only feasible candidates',()=>{
  const strong={modes:[{waves:10,wins:10},{waves:2,wins:2},null],cost:100};
  const cheap={modes:[{waves:10,wins:9},{waves:2,wins:2},null],cost:50};
  assert.deepEqual(defenseObjective(cheap.modes,.9),{worst:0,total:0});
  assert(compareCandidates(strong,cheap,.9)<0);assert(compareEconomy(cheap,strong,.9)<0);
  assert(compareEconomy(strong,cheap,1)<0);
  assert.deepEqual(residualThreat({leaks:2,pendingUnits:3,bossLeaks:1,pendingBosses:1,leakHP:10,pendingHP:7}),[2,5,17]);
});
test('exact optimistic bounds and family order exclude absent modes',()=>{
  const partial=[{waves:10,wins:8},null,{waves:5,wins:4}],totals=[20,0,10];
  assert.deepEqual(screeningModes(partial,totals),[{waves:20,wins:18},null,{waves:10,wins:9}]);
  const incumbent=[{waves:20,wins:19},null,{waves:10,wins:9}];
  assert.equal(cannotImprove(screeningModes(partial,totals),incumbent,.9,false),true);
  assert.equal(reviewOrder(partial,totals,incumbent,.9,false).at(-1),1);
});
