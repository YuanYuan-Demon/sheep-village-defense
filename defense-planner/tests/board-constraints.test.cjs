'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {validateTerrain,parseTerrain,loadBoard,canEvaluate,validateCandidate,withinBudget,hasRoutes}=require('../src/evaluation/board-constraints.ts');
const B=require('../src/simulation/battle.ts');
test('terrain parser validates dimensions, unsupported tiles, gates and portals and returns a copy',()=>{
  const terrain=parseTerrain('S..\n...\n..E');assert.deepEqual(terrain,[[31,10,10],[10,10,10],[10,10,32]]);
  const copy=validateTerrain(terrain);assert.notEqual(copy,terrain);assert.notEqual(copy[0],terrain[0]);
  assert.throws(()=>parseTerrain('S..\n.?.\n..E'),/地形/);
  assert.throws(()=>validateTerrain([[31,41,10],[10,10,10],[10,10,32]]),/传送入口/);
});
test('candidate gate checks budgets, legal cells and required routes before accepting',()=>{
  const board=loadBoard('m1',[[31,10,32],[10,10,10],[10,10,10]]);
  const caps={silver:10000,gems:{},supports:false}, usable=routes=>hasRoutes(routes,{ground:true,air:false});
  assert(canEvaluate(board).ground.every(Boolean));assert(validateCandidate(board,caps,usable));
  assert.equal(validateCandidate({...board,cells:{A1:{type:'wall'}}},caps,usable),null);
  assert.equal(validateCandidate({...board,cells:{B2:{type:'shaota',level:0}}},caps,usable),null);
  assert.equal(validateCandidate({...board,cells:{B2:{type:'unknown',level:1}}},caps,usable),null);
  assert.equal(validateCandidate({...board,cells:{B2:{type:'shaota',level:1,gem:'hong1'}}},caps,usable),null);
  assert.equal(validateCandidate({...board,cells:{B2:{type:'wall'}}},{...caps,silver:0},usable),null);
  assert.equal(validateCandidate(board,caps,usable,()=>({ground:[null],air:[]})),null);
  assert.equal(withinBudget(B.budget({B2:{type:'wall'}}),{silver:10}),true);
});
