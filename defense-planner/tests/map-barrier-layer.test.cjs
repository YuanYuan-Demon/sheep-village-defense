'use strict';
const Battle = require('../src/simulation/battle.js');
const Stability = require('../src/evaluation/stability.js');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
require('../src/data/data.js');require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');require('../src/evaluation/stability.js');
const B=Battle,S=Stability;
const board=()=>({width:3,height:2,terrain:[[31,10,32],[10,10,10]],cells:{}});
test('explicit fixed barrier blocks building and ground only, not air or budget',()=>{
  const base=board(),blocked={...base,barrierCells:['B1']};
  assert.equal(B.findRoutes(base).ground[0].length-1,2);
  assert.equal(B.findRoutes(blocked).ground[0].length-1,4);
  assert.deepEqual(B.findRoutes(base).air,B.findRoutes(blocked).air);
  assert.equal(B.canBuild(blocked,1,0),false);
  assert.equal(B.canBuild(base,1,0),true);
  assert.equal(B.groundGraph(blocked).edges.has('B1'),false);
  assert.deepEqual(B.budget(base.cells),B.budget(blocked.cells));
  assert.deepEqual(B.findRoutes({...base,barrierCells:[]}),B.findRoutes(base));
  assert.deepEqual(blocked.barrierCells,['B1']);
  assert.equal(B.findRoutes({...base,barrierCells:['B1','A2']}).ground[0],null);
});
test('invalid explicit footprints fail closed; no inferred terrain-code barrier',()=>{
  for(const barrierCells of [null,'B1',['B1','B1'],['D1'],['A1'],['C1'],['B01']])
    assert.throws(()=>B.findRoutes({...board(),barrierCells}),/barrier/i);
  assert.throws(()=>B.findRoutes({...board(),cells:{B1:{type:'wall'}},barrierCells:['B1']}),/overlapping/);
  const b={...board(),terrain:[[31,12,32],[10,10,10]]};
  assert.equal(B.findRoutes(b).ground[0].length-1,2);
});
test('furnace hypothesis is opt-in and shared by ground route, graph and solver legality',()=>{
  const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../layouts/烈焰熔炉-玩家-严谨挂机-144w.json'),'utf8'));
  const footprint='F3 G3 H3 F4 G4 H4 F5 G5 H5 D7 E7 I7 J7 D8 E8 I8 J8'.split(' ');
  const original=B.findRoutes(fixture),blocked={...fixture,barrierCells:footprint};
  const routes=B.findRoutes(blocked);
  assert.equal(original.ground[0].length-1,19);
  assert.equal(routes.ground[0].length-1,35);
  assert.deepEqual(routes.air,original.air);
  assert.ok(footprint.every(key=>!B.groundGraph(blocked).edges.has(key)&&!B.canBuild(blocked,...B.position(key))));
  const invalid={...blocked,cells:{...blocked.cells,F3:{type:'wall'}}};
  const caps={...fixture.limits,silver:1e9};
  assert.equal(S.validateCandidate(invalid,caps,()=>true),null);
});
