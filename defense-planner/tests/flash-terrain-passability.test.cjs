'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {types}=require('../../data/maps/terrain-types.json');
const {readDefaultSwf,inspect}=require('../scripts/flash-combat-reader.ts');
const raw=readDefaultSwf();
function exact(cls,method,...rows){
  const {instructions}=inspect(raw,cls,method);
  for(const [offset,op,...args] of rows)
    assert.deepEqual(instructions.find(i=>i.offset===offset),{offset,op,args},cls+'.'+method+'+'+offset);
  return instructions;
}
test('原版 LandformData 通行白名单与导出配置一致',()=>{
  const symbols=new Set(Object.values(types).map(x=>x.symbol));
  for(const [flag,offset,defaultTarget,trueTarget] of [
    ['canBuild',143,15,10],['canWalk',458,17,11],['canFly',458,17,11],['isBlackHole',58,15,10]]){
    const instructions=inspect(raw,'LandformData',flag).instructions;
    const names=instructions.filter(i=>i.op==='findpropstrict'&&symbols.has(i.args[0])).map(i=>i.args[0]);
    assert.deepEqual(names.sort(),Object.values(types).filter(x=>x[flag]).map(x=>x.symbol).sort(),flag);
    const sw=instructions.find(i=>i.offset===offset);
    assert.equal(sw.op,'lookupswitch');
    assert.deepEqual(sw.args,[defaultTarget,...Array(names.length).fill(trueTarget),defaultTarget],flag);
  }
});
test('原版地图地面检查地形与建筑/障碍，飞行只检查地形，检查图可选临时占用',()=>{
  exact('GameMap','canWalk',[34,'callproperty','isInternally',2],[68,'callproperty','canWalk',0],
    [85,'callproperty','getTower',2],[102,'callproperty','getWall',2],[119,'callproperty','getBarrier',2],
    [134,'iffalse',165],[142,'getproperty','tempLib']);
  const fly=exact('GameMap','canFly',[27,'callproperty','isInternally',2],[61,'callproperty','canFly',0]);
  assert.ok(!fly.some(i=>['getTower','getWall','getBarrier','tempLib'].includes(i.args[0])));
  exact('GameMap','createFloorMap',[147,'callproperty','canWalk',3]);
  exact('GameMap','createAirMap',[134,'callproperty','canFly',2]);
  exact('GameMap','canBuild',[61,'callproperty','canBuild',0],[78,'callproperty','getTower',2],
    [95,'callproperty','getWall',2],[112,'callproperty','getBarrier',2],[129,'callproperty','getTrap',2],
    [144,'getproperty','tempLib']);
});
test('原版 A* 无传送带单向约束，运行时 stepMove 独立触发，波动塔范围使用 canWalk',()=>{
  const around=exact('OptimizeAStar','getArounds',[228,'callproperty','checkPtWithinRange',2],
    [300,'callproperty','checkPtWithinRange',2],[372,'callproperty','checkPtWithinRange',2],[444,'callproperty','checkPtWithinRange',2]);
  assert.ok(!around.some(i=>String(i.args[0]).toLowerCase().includes('convey')));
  exact('OptimizeAStar','checkPtWithinRange',[89,'getproperty','m_map'],[97,'returnvalue']);
  exact('Monster','stepMove',[1967,'getproperty','isFly'],[1971,'iffalse',2032],
    [2003,'callproperty','isConveyer',2],[2017,'ifngt',2032],[2027,'callproperty','startConveyer',1]);
  exact('GameMap','getDirRadiiList',[101,'callproperty','canWalk',2],[177,'callproperty','canWalk',2],
    [253,'callproperty','canWalk',2],[329,'callproperty','canWalk',2]);
});

test('原版传送带读取系统速度，四方向严格近点判定后先归还再移动',()=>{
  exact('InitLoad','re_selectSysInfo',[181,'getproperty','system_simple'],[184,'getproperty','conveyer_speed'],
    [187,'setproperty','$_conveyer_speed']);
  exact('Monster','startConveyer',[45,'pushbyte',10],[56,'getproperty','$_conveyer_speed'],
    [61,'ifngt',77],[72,'getproperty','$_conveyer_speed'],[104,'callproperty','gridToSubGrid',1],
    [154,'greaterthan'],[168,'lessthan'],[178,'callproperty','shiftPathPoint',0],[192,'setproperty','subPosX'],
    [211,'lessthan'],[233,'lessthan'],[243,'callproperty','shiftPathPoint',0],[257,'setproperty','subPosX'],
    [276,'lessthan'],[298,'lessthan'],[308,'callproperty','shiftPathPoint',0],[322,'setproperty','subPosY'],
    [341,'greaterthan'],[355,'lessthan'],[365,'callproperty','shiftPathPoint',0],[379,'setproperty','subPosY']);
  exact('Monster','stepMove',[1936,'callproperty','checkTeleport',2],[1947,'returnvoid'],
    [1958,'callproperty','checkMove',4],[2027,'callproperty','startConveyer',1]);
});

test('落点检查排除按入口位置注册的传送阵',()=>{
  exact('GameMap','getNearestSubPos',[161,'callproperty','canWalk',2],[183,'callproperty','getTeleport',2]);
  exact('GameMapData','onComplete',[575,'getproperty','LEVEL_A_IN'],[584,'getlocal',9],
    [689,'getproperty','LEVEL_A_OUT'],[698,'getlocal',10],[984,'getlocal',9],[994,'getlocal',10],
    [999,'constructprop','Teleport',3],[1010,'getproperty','teleportLib'],[1014,'getproperty','posId'],
    [1018,'setproperty','[runtime]']);
});
