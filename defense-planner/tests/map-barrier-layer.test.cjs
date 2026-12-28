'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
require('../src/data/data.js');require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');require('../src/evaluation/stability.ts');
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
test('the 144w screenshot footprint is shared by ground route, graph and solver legality',()=>{
  const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../layouts/烈焰熔炉-玩家-严谨挂机-144w.json'),'utf8'));
  const footprint='F3 G3 H3 F4 G4 H4 F5 G5 H5 D7 E7 I7 J7 D8 E8 I8 J8'.split(' ');
  assert.deepEqual(fixture.barrierCells,footprint);
  const original=B.findRoutes({...fixture,barrierCells:[]}),blocked=fixture;
  const routes=B.findRoutes(blocked);
  assert.equal(original.ground[0].length-1,19);
  assert.equal(routes.ground[0].length-1,35);
  assert.deepEqual(routes.air,original.air);
  assert.ok(footprint.every(key=>!B.groundGraph(blocked).edges.has(key)&&!B.canBuild(blocked,...B.position(key))));
  const invalid={...blocked,cells:{...blocked.cells,F3:{type:'wall'}}};
  const caps={...fixture.limits,silver:1e9};
  assert.equal(S.validateCandidate(invalid,caps,()=>true),null);
});

test('m0E 地形来自原始地图，截图中的火山占格与配置尺寸一致，其他布局不自动套用',()=>{
  const { readSwf, readAbc, disassemble } = require('../scripts/flash-combat-reader.ts');
  const file = path.join(__dirname,'../../archive/flash-original/gameUI/dynamic/m0E.swf');
  const abc = readAbc(readSwf(fs.readFileSync(file)).abc[0].bytes);
  const frame = abc.classes.find(c=>c.name==='m0E').instance.find(t=>t.name==='frame1');
  const ops = disassemble(abc,frame.method).instructions;
  const start = ops.findIndex(o=>o.op==='findproperty' && o.args[0]==='landformIdMap');
  const end = ops.findIndex(o=>o.op==='initproperty' && o.args[0]==='landformIdMap');
  assert.ok(start>=0 && end>start);
  const stack = [];
  for (const {op,args:[n]} of ops.slice(start+1,end)) {
    if (op==='pushbyte') stack.push(n);
    else if (op==='dup') stack.push(stack.at(-1));
    else if (op==='newarray') stack.push(stack.splice(-n));
    else assert.fail('Unexpected m0E terrain instruction ' + op);
  }
  const fixture = require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
  assert.deepEqual(stack,[fixture.terrain]);
  const data = require('../../data/maps/barriers.json').barrier.data;
  const cells = [];
  for (const [key, kind] of [['F3',2],['D7',1],['I7',1]]) {
    const {x_grid,y_grid} = data['zhangai_huoshan'+kind];
    const [x,y] = B.position(key);
    for (let j=0;j<y_grid;j++) for (let i=0;i<x_grid;i++) {
      assert.equal(fixture.terrain[y+j][x+i],12);
      cells.push(B.cellKey(x+i,y+j));
    }
  }
  assert.equal(cells.length,17);
  assert.deepEqual(cells.sort(),[...fixture.barrierCells].sort());
  assert.equal(require('../layouts/烈焰熔炉-玩家-极限阵-91w.json').barrierCells,undefined);
});

test('评估说明区分火山占格和未建模的主动效果',()=>{
  const fixture=require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
  const notes=S.mapWarnings(fixture).join('');
  assert.match(notes,/欧氏圆环/);
  assert.match(notes,/未模拟障碍物的主动效果/);
  assert.doesNotMatch(S.mapWarnings({...fixture,barrierCells:[]}).join(''),/固定障碍物/);
});
