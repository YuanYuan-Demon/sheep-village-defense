'use strict';
const Battle = require('../src/simulation/battle.js');
const BattleData = require('../src/data/data.js');
const assert=require('node:assert/strict'),test=require('node:test');
const {types}=require('../../data/maps/terrain-types.json');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B=Battle;
const board=tile=>({width:3,height:1,terrain:[[31,tile,32]],cells:{}});

test('地形数据由原版配置生成，全部地形的建造、地面及飞行通行矩阵一致',()=>{
  assert.deepEqual(BattleData.terrainTypes,types);
  for(const [id,flags] of Object.entries(types)){
    const b=board(Number(id));
    assert.equal(B.canBuild(b,1,0),flags.canBuild,id);
    assert.equal(B.canWalk(b,1,0),flags.canWalk,id);
    assert.equal(B.canFly(b,1,0),flags.canFly,id);
    // Entrance tiles and paired portals need a separate topology fixture.
    if(![31,32,41,42,43,44,45,46].includes(Number(id))){
      const routes=B.findRoutes(b);
      assert.equal(Boolean(routes.ground[0]),flags.canWalk,id);
      assert.equal(Boolean(routes.air[0]),flags.canFly,id);
    }
  }
  for(const [x,y] of [[-1,0],[3,0],[0,-1],[0,1]]){
    assert.equal(B.canWalk(board(10),x,y),false);
    assert.equal(B.canFly(board(10),x,y),false);
  }
  assert.equal(B.canWalk(board(999),1,0),false);
  assert.equal(B.canFly(board(999),1,0),false);
});
test('建筑、显式障碍物只阻挡地面；已有建筑格仍为合法建造位置',()=>{
  const base=board(10);
  for(const b of [{...base,cells:{B1:{type:'wall'}}},{...base,barrierCells:['B1']}]) {
    assert.equal(B.canWalk(b,1,0),false);
    assert.equal(B.canFly(b,1,0),true);
    assert.equal(B.groundGraph(b).edges.has('B1'),false);
    assert.equal(B.findRoutes(b).ground[0],null);
    assert.ok(B.findRoutes(b).air[0]);
  }
  assert.equal(B.canBuild({...base,cells:{B1:{type:'wall'}}},1,0),true);
  assert.equal(B.canBuild({...base,barrierCells:['B1']},1,0),false);
});
test('21号无敌地形仅地面通行，60号毒地形可建不可通行，动态寻路遵循相同规则',()=>{
  for(const tile of [21,60]){
    const b=board(tile);
    const events=[];
    const result=B.simulate(B.prepare(b),['dahuil','amstl'],{score:0,difficulty:1,spacing:1,pathMode:'dynamic',onEvent:e=>events.push(e)});
    const paths=events.filter(e=>e.type==='path'&&e.reason==='spawn');
    assert.deepEqual(paths.map(p=>p.path),[tile===21?['B1','C1']:null,null]);
    assert.equal(result.leaks,tile===21?1:0);
    assert.equal(result.pendingUnits,tile===21?1:2);
  }
  assert.equal(B.canBuild(board(60),1,0),true);
});
test('传送带没有 A* 单向边限制（运行时传送带移动另行还原）',()=>{
  for(const tile of [71,72,73,74]){
    const b={width:3,height:3,cells:{},terrain:[[31,10,10],[10,tile,10],[10,10,32]]};
    const graph=B.groundGraph(b);
    assert.deepEqual([...graph.edges.get('B2')].sort(),['A2','B1','B3','C2']);
  }
});
test('波动塔直线范围按原版 canWalk，不误用 canThrough，显式障碍阻挡',()=>{
  const b={width:4,height:1,cells:{},terrain:[[10,11,60,32]]};
  const east=x=>B.piercingLanes(x,0,0,4).find(l=>l.dx===1&&l.dy===0).length;
  assert.equal(east(b),1.5);
  assert.equal(east({...b,barrierCells:['B1']}),.5);
  assert.equal(east({...b,cells:{B1:{type:'wall'}}}),.5);
});
