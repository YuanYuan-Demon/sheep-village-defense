'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {readDefaultSwf,readSwf,readAbc,disassemble}=require('../scripts/flash-combat-reader.ts');
const swf=readSwf(readDefaultSwf());
const cache=new Map();
function method(name,member){
  if(!cache.has(name)){
    const entry=swf.abc.find(e=>e.name===name||e.name.endsWith('/'+name));
    assert.ok(entry,name);const abc=readAbc(entry.bytes);
    const cls=abc.classes.find(c=>c.name.endsWith('::'+name));assert.ok(cls,name);
    cache.set(name,{abc,cls});
  }
  const {abc,cls}=cache.get(name);
  const id=member==='<init>'?cls.init:member==='<cinit>'?cls.cinit:[...cls.instance,...cls.static].find(t=>t.name===member)?.method;
  assert.notEqual(id,undefined,name+'.'+member);
  return {...disassemble(abc,id),signature:abc.methodSignatures[id],constants:cls.static};
}
function ins(d,offset,op,...args){assert.deepEqual(d.instructions.find(r=>r.offset===offset),{offset,op,args});}
test('火山燃烧平方、状态参数、目标范围与冷却原版证据',()=>{
  const d=method('Barrier','checkFire');
  assert.equal(d.byteLength,1522);
  ins(d,147,'subtract');ins(d,284,'callproperty','getNearestMonsterList',2);
  ins(d,329,'getproperty','hpMax');ins(d,336,'pushbyte',0);ins(d,340,'multiply');
  ins(d,346,'pushbyte',1);ins(d,350,'callproperty','min',2);
  ins(d,365,'pushbyte',2);ins(d,367,'callproperty','pow',2);
  ins(d,380,'constructprop','BurnColdStatus',1);
  ins(d,407,'getproperty','STATUS_DARK');ins(d,409,'pushbyte',2);
  ins(d,411,'constructprop','MonsterStatus',2);
  ins(d,462,'callproperty','getNearestTowerList',2);
  ins(d,507,'getproperty','STATUS_CLOUD');ins(d,514,'pushbyte',2);
  ins(d,518,'constructprop','TowerStatus',2);
  ins(d,1514,'getproperty','COOLDOWN_NUM');ins(d,1516,'initproperty','m_cooldownNum');
  const base=method('BaseBuilding','<cinit>');
  ins(base,9,'pushint',100000);ins(base,24,'getproperty','REFRESH_RATE');
  ins(base,43,'divide');ins(base,44,'initproperty','COOLDOWN_NUM');
  const building=method('BuildingData','<init>');
  ins(building,277,'pushbyte',10);ins(building,279,'multiply');
  ins(building,280,'callproperty','round',1);ins(building,283,'initproperty','rate');
  ins(method('GameMap','startFight'),823,'callproperty','refreshCD',0);
});
test('原版封塔取消待发攻击，dark 显示滤镜与目标筛选',()=>{
  ins(method('BaseUnit','addStatus'),263,'callproperty','rest',0);
  const rest=method('Tower','rest');ins(rest,25,'pushfalse');ins(rest,33,'initproperty','castEvent');
  const check=method('Tower','checkFire');ins(check,150,'pushfalse');ins(check,155,'returnvoid');
  ins(method('BaseUnit','removeStatus'),712,'callproperty','ready',0);
  const filters=method('BaseUnit','autoFilter');ins(filters,82,'getproperty','STATUS_DARK');
  ins(filters,102,'getproperty','darkFilter');ins(filters,116,'setproperty','filters');
  const range=method('Wave','getNearestMonsterList');
  assert.deepEqual(range.signature.defaults,[-2147483648,-2147483648,'3',false]);
  ins(range,182,'callproperty','isInvincible',1);ins(range,370,'callproperty','distance',1);
  ins(range,383,'lessthan');
  const distance=method('Monster','distance');ins(distance,56,'getproperty','width');ins(distance,59,'pushbyte',3);
  ins(method('Tower','distance'),60,'getproperty','TOWER_WIDTH');
});
test('原版转生构造参数、默认血量倍率及飞行转地面挤出',()=>{
  const d=method('Monster','startReincarnate');
  ins(d,256,'getproperty','level');ins(d,258,'constructprop','Monster',2);
  ins(d,302,'callproperty','getShiftSubPos',3);ins(d,373,'callproperty','jostle',0);
  ins(d,402,'callproperty','initMonster',0);
  const init=method('Monster','<init>');assert.deepEqual(init.signature.defaults,[1,1,0,null,null]);
  ins(init,165,'getlocal3');ins(init,166,'initproperty','hpRate');
  const hp=method('Monster','refreshLevel');ins(hp,41,'getproperty','hpRate');
  ins(hp,50,'getproperty','unkennelSoloDifficulty');ins(hp,52,'multiply');
  const dead=method('Monster','dead');ins(dead,785,'getproperty','REINCARNATE_TIME');
  ins(dead,788,'constructprop','MonsterStatus',2);
  ins(method('BaseUnit','removeStatus'),681,'callproperty','startReincarnate',0);
  const jostle=method('Monster','jostle');
  ins(jostle,31,'callproperty','getNearestSubPos',1);ins(jostle,55,'callproperty','injured',1);
  ins(jostle,118,'pushshort',1000);ins(jostle,122,'callproperty','addShiftEvent',2);
  assert.equal(method('ReincarnateSkill','monsterIdList').constants.find(t=>t.name==='REINCARNATE_TIME').value,5);
});

test('转生体以构造等级初始化生命，战斗队列重算不遍历新加入的 aliveList',()=>{
  const spawn=method('Monster','startReincarnate');
  ins(spawn,390,'getproperty','aliveList');
  ins(spawn,394,'callproperty','push',1);
  ins(spawn,402,'callproperty','initMonster',0);
  ins(method('Monster','<init>'),175,'callproperty','updateLevelExp',2);
  ins(method('Monster','updateLevelExp'),24,'initproperty','level');
  const entry=swf.abc.find(e=>e.name.endsWith('/Monster'));
  const abc=readAbc(entry.bytes),cls=abc.classes.find(c=>c.name.endsWith('::Monster'));
  const setter=cls.instance.find(t=>t.name==='level' && abc.methodSignatures[t.method].parameters.length===1);
  assert.ok(setter);
  const level=disassemble(abc,setter.method);
  ins(level,101,'getproperty','hpRate');
  ins(level,104,'initproperty','hpMax');
  const init=method('Monster','initMonster');
  ins(init,86,'getproperty','hpMax');
  ins(init,88,'initproperty','hp');
  assert.ok([spawn,init,level].every(d=>!d.instructions.some(i=>i.args[0]==='refreshLevel')));
  const refresh=method('Wave','allRefreshLevel');
  ins(refresh,71,'getproperty','monsterList');
  ins(refresh,94,'callproperty','refreshLevel',0);
  assert.ok(!refresh.instructions.some(i=>i.args[0]==='aliveList'));
});

test('原版隐身先加状态，按全局第 0 相位衰减，解除后同帧才轮到塔开火',()=>{
  const timer=method('MapTimer','action');
  ins(timer,393,'callproperty','stepMove',0);
  ins(timer,412,'pushbyte',5);ins(timer,414,'modulo');ins(timer,415,'pushbyte',0);
  ins(timer,430,'callproperty','statusDecay',1);
  ins(timer,442,'pushbyte',5);ins(timer,444,'modulo');ins(timer,445,'pushbyte',3);
  ins(timer,456,'callproperty','eventSkill',0);ins(timer,530,'callproperty','checkFire',0);
  const cast=method('Monster','eventSkill');
  ins(cast,2670,'callproperty','checkEvent',0);ins(cast,2690,'getproperty','STATUS_HIDE');
  ins(cast,2695,'callproperty','duration',0);ins(cast,2714,'callproperty','addStatus',1);
  const add=method('BaseUnit','addStatus');
  ins(add,78,'iffalse',436);ins(add,359,'getproperty','STATUS_HIDE');
  // For an existing array, HIDE has no merge case. The default branch exits.
  assert.ok(!add.instructions.some(i=>i.offset>=436 && i.args[0]==='STATUS_HIDE'));
  ins(add,992,'lookupswitch',773,463,463,463,463,647,685,685,685,729,773);
  ins(add,774,'jump',1027);
  const decay=method('BaseUnit','statusDecay');
  assert.equal(decay.constants.find(t=>t.name==='STATUS_TIME').value,.2);
  ins(decay,1513,'getproperty','statusTime');ins(decay,1519,'subtract');
  ins(decay,1520,'setproperty','statusTime');ins(decay,1531,'ifnle',1555);
  ins(decay,1594,'callproperty','removeStatus',1);
  const inv=method('Monster','isInvincible');
  ins(inv,87,'getproperty','STATUS_HIDE');ins(inv,101,'getlocal1');
  ins(inv,106,'pushfalse');ins(inv,111,'pushtrue');
  const tower=method('Tower','checkFire');
  ins(tower,1034,'pushtrue');ins(tower,1035,'callproperty','getNearestMonsterList',6);
  ins(tower,1415,'callproperty','getNearestMonster',6);
  assert.equal(method('Wave','getNearestMonster').signature.defaults.at(-1),false);
  ins(method('Bullet','checkAoe'),160,'pushtrue');
});

test('原版自爆、复活、转生共用状态衰减，先检查剩余时间，移除转生状态触发出生',()=>{
  const d=method('BaseUnit','statusDecay');
  ins(d,1284,'getproperty','STATUS_SUICIDE');ins(d,1305,'getproperty','STATUS_RELIVE');
  ins(d,1326,'getproperty','STATUS_REINCARNATE');
  ins(d,1399,'lookupswitch',1203,231,469,798,798,798,798,871,1113,1203);
  ins(d,826,'getproperty','statusTime');ins(d,830,'getproperty','STATUS_TIME');
  ins(d,832,'ifnle',864);ins(d,841,'callproperty','removeStatus',1);
  ins(method('BaseUnit','removeStatus'),681,'callproperty','startReincarnate',0);
  ins(method('Monster','initMonster'),208,'pushbyte',1);
  ins(method('Monster','initMonster'),210,'initproperty','liveNum');
  ins(method('SuicideSkill','<cinit>'),19,'pushdouble',.5);
  ins(method('ReliveSkill','<cinit>'),9,'pushbyte',8);
});

test('单体转生偏移为零，挤位先于生命初始化，半径和子格边界取默认值',()=>{
  const d=method('Monster','startReincarnate');
  ins(d,217,'getproperty','length');ins(d,219,'pushbyte',1);ins(d,221,'subtract');
  ins(d,288,'getproperty','DEFAULT_DISTANCE');ins(d,295,'pushbyte',2);
  ins(d,297,'divide');ins(d,298,'subtract');ins(d,299,'multiply');
  ins(d,335,'setproperty','subPos');ins(d,373,'callproperty','jostle',0);
  ins(d,402,'callproperty','initMonster',0);
  const init=method('Monster','<init>');
  assert.ok(!init.instructions.some(i=>i.args[0]==='hp'));
  const hp=cache.get('Monster').cls.instance.find(t=>t.name==='hp');
  assert.equal(hp.type,'int');assert.equal(hp.value,undefined);
  ins(method('Monster','injured'),23,'ifnle',28);
  ins(method('Monster','injured'),27,'returnvoid');
  ins(method('Monster','initMonster'),88,'initproperty','hp');
  const nearest=method('GameMap','getNearestSubPos');
  assert.deepEqual(nearest.signature.defaults,[4]);
  ins(nearest,103,'callproperty','sortPosList',2);ins(nearest,161,'callproperty','canWalk',2);
  ins(nearest,183,'callproperty','getTeleport',2);ins(nearest,204,'callproperty','getNearestSubPosInPos',2);
  assert.deepEqual(method('Position','getNearestSubPosInPos').signature.defaults,[400]);
});
