'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../src/simulation/battle.ts');
const S=require('../src/evaluation/stability.ts');
const N=require('../src/optimizer/solver-neighborhoods.ts');
const R=require('../src/optimizer/resource-neighborhoods.ts');
test('resource neighborhood entry exposes the exact shared implementations',()=>{
  for(const name of ['budgetVariants','economyVariants','gemSwaps','gemPolish','economies','wallReassignments'])assert.equal(N[name],R[name]);
});
test('budget upgrades preserve occupancy and gems without exceeding remaining silver',()=>{
  const board={...S.loadBoard('m1'),cells:{B2:{type:'shaota',level:2,gem:'hong1'},C2:{type:'wall'}}};
  const original=structuredClone(board);
  const cost=B.budget(board.cells).total,caps={silver:cost+1000,gems:{hong1:1}};
  const variants=[...R.budgetVariants({board,cost},caps)];
  assert.ok(variants.length);
  for(const candidate of variants){
    assert.deepEqual(Object.keys(candidate.cells).sort(),Object.keys(board.cells).sort());
    assert.deepEqual(B.budget(candidate.cells).gems,{hong1:1});
    assert.ok(B.budget(candidate.cells).total<=caps.silver);
  }
  assert.deepEqual(board,original);
  assert.deepEqual([...R.budgetVariants({board,cost},{silver:cost})],[]);
});
test('gem reassignment keeps stock and never leaves a socket empty',()=>{
  const board={...S.loadBoard('m1'),cells:{B2:{type:'shaota',level:3,gem:'hong1'},C2:{type:'xiangqianta',level:1,gem:'lv1'}}};
  const original=structuredClone(board),caps={gems:{hong1:1,lv1:1}};
  const choices=[...R.matchGems(board,caps,R.towerEntries(board),true)];
  assert.ok(choices.length);
  for(const candidate of choices){
    assert.ok(candidate.cells.C2.gem);
    assert.ok(Object.entries(B.budget(candidate.cells).gems).every(([gem,n])=>n<=caps.gems[gem]));
  }
  assert.deepEqual(board,original);
});
