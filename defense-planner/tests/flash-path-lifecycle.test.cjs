'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
const raw = fs.readFileSync(defaultSwf);

function check(method, ...rows) {
  const { instructions } = inspect(raw, 'Monster', method);
  for (const [offset, op, ...args] of rows) {
    assert.deepEqual(instructions.find(i => i.offset === offset), { offset, op, args }, method + '+' + offset);
  }
}

test('原版 Monster 先取下个节点，再清路搜索，按未走节点扣还 charm', () => {
  check('findPath', [191, 'pushbyte', 0], [193, 'getproperty', '[runtime]'],
    [231, 'callproperty', 'clearPath', 0], [320, 'callproperty', 'find', 5],
    [455, 'callproperty', 'unshift', 1], [467, 'callproperty', 'setPath', 2]);
  check('setPath', [59, 'getproperty', 'MAP_CHECK'], [62, 'ifeq', 191],
    [171, 'getproperty', 'charm'], [174, 'subtract'], [205, 'initproperty', 'pathStep']);
  check('shiftPathPoint', [24, 'callproperty', 'shift', 0], [79, 'getproperty', 'charm'],
    [82, 'add'], [96, 'callproperty', 'push', 1]);
  check('clearPath', [128, 'getproperty', 'charm'], [131, 'add'],
    [153, 'initproperty', 'path'], [162, 'initproperty', 'lastSpeed']);
});

test('原版移动先检查进村距离，严格跨点才归还，死亡和进村停止，复活重新寻路', () => {
  const constant = (cls, key) => inspect(raw, cls).static.find(t => t.name === key).value;
  assert.equal(constant('Monster', 'RE_FIND_PATH_STEP'), 2500);
  assert.equal(constant('Position', 'ENTER_DISTANCE'), 200);
  check('stepMove', [1620, 'getproperty', 'RE_FIND_PATH_STEP'], [1630, 'callproperty', 'findPath', 0],
    [1690, 'callproperty', 'stopMove', 0], [1898, 'getproperty', 'ENTER_DISTANCE'],
    [1901, 'ifnlt', 1918], [1909, 'callproperty', 'invasion', 0], [1922, 'getproperty', 'speed'],
    [1936, 'callproperty', 'checkTeleport', 2], [1958, 'callproperty', 'checkMove', 4]);
  check('checkMove', [182, 'callproperty', 'shiftPathPoint', 0], [233, 'callproperty', 'invasion', 0],
    [291, 'iflt', 78], [306, 'callproperty', 'checkStep', 3]);
  check('dead', [862, 'callproperty', 'stopMove', 0], [929, 'callproperty', 'stopMove', 0]);
  check('invasion', [62, 'callproperty', 'stopMove', 0]);
  check('stopMove', [11, 'callproperty', 'clearPath', 0]);
  check('startRelive', [197, 'callproperty', 'startMove', 0]);
  assert.equal(constant('BeatBackSkill', 'SHIFT_TIME'), .2);
  check('checkTeleport', [229, 'ifnlt', 265], [246, 'callproperty', 'teleport', 2],
    [255, 'callproperty', 'shiftPathPoint', 0]);
  check('checkShift', [455, 'callproperty', 'startMove', 0]);
  check('startMove', [11, 'callproperty', 'stopMove', 0], [38, 'callproperty', 'findPath', 0]);
});

test('原版 A* 懒读取传送缓存，实际传送独立取值且不刷新缓存', () => {
  const exact = (cls, method, ...rows) => {
    const { instructions } = inspect(raw, cls, method);
    for (const [offset, op, ...args] of rows) {
      assert.deepEqual(instructions.find(i => i.offset === offset), { offset, op, args }, cls + '.' + method + '+' + offset);
    }
    return instructions;
  };
  exact('OptimizeAStar', 'getArounds', [140,'pushfalse'], [141,'callproperty','getEndPos',1]);
  exact('Teleport', 'getEndPos', [14,'getproperty','m_endPos'], [16,'pushnull'],
    [17,'ifne',31], [26,'callproperty','nextEndPos',1], [29,'initproperty','m_endPos']);
  const next = exact('Teleport', 'nextEndPos', [62,'callproperty','random',0],
    [109,'getproperty','m_teleportCount'], [112,'divide'], [121,'modulo'],
    [135,'iffalse',160], [147,'increment_i'], [154,'setproperty','m_teleportCount'],
    [182,'pushbyte',0]);
  assert.ok(!next.some(i => i.args[0] === 'm_endPos'));
  exact('Teleport', 'init', [11,'initproperty','m_teleportCount'], [17,'initproperty','m_endPos']);
  exact('Teleport', 'next', [17,'setproperty','m_teleportCount'], [27,'initproperty','m_endPos']);
  exact('Monster', 'checkTeleport', [242,'callproperty','nextEndPos',0],
    [246,'callproperty','teleport',2], [255,'callproperty','shiftPathPoint',0]);
  exact('Monster', 'teleport', [311,'ifeq',360], [336,'callproperty','unshiftPathPoint',1],
    [345,'callproperty','findPath',0], [355,'callproperty','unshiftPathPoint',1]);
  exact('GameMap', 'showPath', [652,'callproperty','init',0], [689,'callproperty','next',0],
    [732,'callproperty','init',0]);
  exact('GameMap', 'checkAllMonsterPath', [541,'callproperty','init',0],
    [578,'callproperty','next',0], [621,'callproperty','init',0]);
});

test('原版空降选择顺序及兜底路径取点：非 BFS 距离、连续坐标和随机长度', () => {
  check('setFlyHeight', [382,'ifne',435], [427,'callproperty','getDisPos',3],
    [456,'callproperty','random',0], [511,'callproperty','getDisPos',3],
    [579,'callproperty','getDistance',2], [583,'convert_i'], [596,'ifnlt',615],
    [666,'pushshort',400], [669,'callproperty','getRandomPos',2], [688,'callproperty','getNearestSubPos',1],
    [719,'callproperty','findPath',0], [776,'getproperty','pathLength'], [780,'pushdouble',-.2],
    [782,'callproperty','getPathPos',3], [819,'callproperty','getRandomPos',2]);
  const exact=(cls,method,scope,...rows)=>{
    const {instructions}=inspect(raw,cls,method,scope);
    for(const [offset,op,...args] of rows)assert.deepEqual(instructions.find(i=>i.offset===offset),{offset,op,args});
  };
  exact('AirborneSkill','pathLength','instance',[13,'callproperty','pathLengthMin',0],
    [17,'callproperty','pathLengthMax',0],[20,'callproperty','getRandom',2]);
  exact('Tools','getRandom','static',[35,'ifne',41],[40,'returnvalue'],[74,'pushbyte',1],[91,'callproperty','random',0],[97,'callproperty','floor',1]);
  exact('GameMap','getPathPos','instance',[275,'callproperty','createCostMap',0],[279,'setproperty','costMap'],
    [314,'callproperty','random',0],[477,'getproperty','MAP_CHECK'],[480,'callproperty','findPath',1],
    [507,'subtract'],[550,'pushdouble',.75],[556,'callproperty','random',0],[566,'callproperty','round',1],
    [597,'callproperty','min',2],[601,'callproperty','max',2]);
});

test('原版 MAP_CHECK 替换共享 costMap，不清除现存狼路径，归还写入当前表',()=>{
  const {instructions}=inspect(raw,'GameMap','getPathPos');
  for(const [offset,op,...args] of [[141,'pushtrue'],[142,'callproperty','createFloorMap',1],
    [259,'setproperty','checkMap'],[275,'callproperty','createCostMap',0],[279,'setproperty','costMap'],
    [300,'setproperty','teleportLib'],[477,'getproperty','MAP_CHECK'],[480,'callproperty','findPath',1]])
    assert.deepEqual(instructions.find(i=>i.offset===offset),{offset,op,args});
  check('setPath',[59,'getproperty','MAP_CHECK'],[62,'ifeq',191]);
  check('shiftPathPoint',[43,'getproperty','costMap'],[63,'getproperty','costMap'],[82,'add']);
  check('clearPath',[92,'getproperty','costMap'],[112,'getproperty','costMap'],[131,'add']);
});

test('原版胆怯按 reachedPath 返回，popReachedPathPoint 不扣代价；MAP_CHECK 保持轮转规则',()=>{
  check('returnMove',[225,'callproperty','gridToSubGrid',1],[340,'getproperty','speed'],
    [804,'callproperty','popReachedPathPoint',0],[830,'ifne',848],[839,'callproperty','giveWay',1],
    [847,'returnvoid'],[918,'iflt',782],[934,'callproperty','checkStep',3],[958,'initproperty','subPos']);
  check('popReachedPathPoint',[24,'callproperty','pop',0],[54,'callproperty','unshift',1]);
  assert.ok(!inspect(raw,'Monster','popReachedPathPoint').instructions.some(i=>i.args[0]==='costMap'));
  check('giveWay',[129,'getproperty','STATUS_INTIMIDATE'],[132,'callproperty','removeStatus',1],[141,'callproperty','startMove',0]);
  const exact=(cls,method,...rows)=>{
    const {instructions}=inspect(raw,cls,method);
    for(const [offset,op,...args] of rows)assert.deepEqual(instructions.find(i=>i.offset===offset),{offset,op,args});
  };
  exact('GameMap','startFight',[909,'getproperty','teleportRule'],[912,'setproperty','teleportRule']);
  exact('OptimizeAStar','setMap',[154,'setproperty','m_map'],[162,'getproperty','TELEPORT_RULE_FOLLOWED'],[164,'initproperty','teleportRule']);
  exact('Teleport','nextEndPos',[34,'getproperty','teleportRule']);
});

test('原版传送检查先于 checkMove，DEFAULT 不改路径，非 DEFAULT 两次有扣款的插入',()=>{
  check('stepMove',[1936,'callproperty','checkTeleport',2],[1947,'returnvoid'],[1958,'callproperty','checkMove',4]);
  check('checkTeleport',[55,'callproperty','getTeleport',2],[225,'getlocal1'],[226,'getproperty','length'],
    [229,'ifnlt',265],[242,'callproperty','nextEndPos',0],[246,'callproperty','teleport',2],[255,'callproperty','shiftPathPoint',0]);
  check('teleport',[71,'setproperty','pos'],[299,'getproperty','teleportRule'],[311,'ifeq',360],
    [327,'callproperty','push',1],[336,'callproperty','unshiftPathPoint',1],
    [345,'callproperty','findPath',0],[355,'callproperty','unshiftPathPoint',1]);
  check('unshiftPathPoint',[26,'getproperty','costMap'],[62,'getproperty','charm'],[65,'subtract'],[79,'callproperty','unshift',1]);
  check('returnMove',[724,'callproperty','teleport',2],[733,'callproperty','popReachedPathPoint',0]);
  check('startMove',[11,'callproperty','stopMove',0],[30,'callproperty','push',1],[38,'callproperty','findPath',0]);
});

test('原版落地及飞行转生执行 jostle，位移叠加时取较长持续时间',()=>{
  check('stepMove',[852,'initproperty','height'],[859,'callproperty','jostle',0],[868,'callproperty','startMove',0],
    [873,'jump',929],[1370,'callproperty','checkShift',0]);
  check('jostle',[31,'callproperty','getNearestSubPos',1],[55,'callproperty','injured',1],
    [102,'getproperty','length'],[118,'pushshort',1000],[121,'divide'],[122,'callproperty','addShiftEvent',2]);
  check('startReincarnate',[341,'getproperty','canFly'],[352,'callproperty','initMonsterSkills',0],
    [361,'getproperty','canFly'],[373,'callproperty','jostle',0],[402,'callproperty','initMonster',0]);
  check('getShiftSubPos',[225,'callproperty','getTeleport',2],[254,'getproperty','isFly'],
    [279,'callproperty','canWalk',2],[322,'callproperty','isExport',2]);
  check('addShiftEvent',[43,'callproperty','secondToFrame',1],[101,'add'],[109,'add'],[127,'ifngt',140]);
  check('checkShift',[176,'callproperty','canAirborne',2],[211,'callproperty','gridToVector',2],
    [228,'callproperty','getShiftSubPos',2],[455,'callproperty','startMove',0]);
});


test('原版整数子格坐标、短轴移动与 A* 起点直接入开放表',()=>{
  const {instance}=inspect(raw,'BaseUnit');
  for(const field of ['subPosX','subPosY'])
    assert.equal(instance.find(x=>x.name===field).type,'int');
  const step=inspect(raw,'Position','checkStep','static').instructions;
  for(const [offset,op,...args] of [[87,'ifnlt',299],[105,'ifnge',189],[313,'ifnge',397]])
    assert.deepEqual(step.find(i=>i.offset===offset),{offset,op,args});
  const find=inspect(raw,'OptimizeAStar','find').instructions;
  for(const [offset,op,...args] of [[226,'returnvalue'],[230,'getlocal0'],[231,'getlocal1'],
    [232,'getlocal2'],[233,'pushbyte',0],[235,'pushbyte',0],[237,'pushbyte',0],[239,'callproperty','openNote',5]])
    assert.deepEqual(find.find(i=>i.offset===offset),{offset,op,args});
});
