'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { readDefaultSwf, readSwf, readAbc, disassemble } = require('../scripts/flash-combat-reader.ts');
const swf = readSwf(readDefaultSwf());
const classes = new Map();
function readClass(name) {
  if (!classes.has(name)) {
    const entry = swf.abc.find(e => e.name === name || e.name.endsWith('/' + name));
    assert.ok(entry, name);
    const abc = readAbc(entry.bytes);
    const cls = abc.classes.find(c => c.name.endsWith('::' + name));
    assert.ok(cls, name);
    classes.set(name, { abc, cls });
  }
  return classes.get(name);
}
function verify(name, member, checks) {
  const { abc, cls } = readClass(name);
  const id = member === '<cinit>' ? cls.cinit : cls.instance.find(t => t.name === member)?.method;
  assert.notEqual(id, undefined, name + '.' + member);
  const { instructions } = disassemble(abc, id);
  for (const [offset, op, ...args] of checks)
    assert.deepEqual(instructions.find(i => i.offset === offset), { offset, op, args }, name + '.' + member + '@' + offset);
  return { instructions, signature: abc.methodSignatures[id] };
}

test('原版冰霜即时降速读取技能，后续移动和衰减读取累计灼冻值', () => {
  verify('BurnColdSkill', 'burnColdValue', [[73,'convert_i'],[97,'negate']]);
  verify('BurnColdSkill', 'cold', [[73,'convert_i'],[86,'getproperty','COLD_POW'],[95,'getproperty','COLD_RATIO']]);
  verify('Monster', 'hit', [
    [1898,'getproperty','burnColdValue'],[1902,'multiply'],[1914,'constructprop','BurnColdStatus',1],
    [1929,'callproperty','addStatus',1],[2050,'getproperty','lastSpeed'],[2057,'getproperty','cold'],
    [2067,'multiply'],[2086,'initproperty','lastSpeed'],
  ]);
  verify('Monster', 'speed', [[422,'getproperty','THRESHOLD_VALUE'],[536,'getproperty','cold']]);
  verify('BaseUnit', 'statusDecay', [
    [753,'getproperty','THRESHOLD_VALUE'],[771,'setproperty','statusTime'],
    [786,'getproperty','DECAY_RATE'],[789,'setproperty','statusValue'],
  ]);
});

test('原版眩晕概率带倍率，持续时间不带倍率，重复状态分派不续眩晕', () => {
  verify('MapTimer', 'action', [[393,'callproperty','stepMove',0],[430,'callproperty','statusDecay',1]]);
  verify('Monster', 'hit', [
    [2879,'getproperty','chances'],[2888,'getlocal2'],[2889,'multiply'],[2915,'getproperty','duration'],
    [2923,'multiply'],[2939,'getproperty','STATUS_VERTIGO'],[2961,'callproperty','addStatus',1],
  ]);
  const { instructions } = verify('BaseUnit', 'addStatus', [
    [78,'iffalse',436],[296,'getproperty','STATUS_VERTIGO'],[675,'add'],[676,'setproperty','statusValue'],
    [774,'jump',1027],[879,'getproperty','STATUS_BURN_COLD'],
  ]);
  assert.ok(!instructions.some(i => i.offset >= 436 && i.offset < 1027 && i.args.includes('STATUS_VERTIGO')));
});

test('原版击退只对距离施加伤害倍率，按子弹方向尝试位移，失败才暂停', () => {
  const { instructions } = verify('Monster', 'hit', [
    [2256,'getproperty','chances'],[2264,'multiply'],[2275,'callproperty','random',0],[2281,'ifnle',2458],
    [2297,'getproperty','beatBackDistance'],[2306,'getlocal2'],[2307,'multiply'],[2316,'getproperty','speedRadians'],
    [2321,'callproperty','getShiftSubPos',2],[2343,'callproperty','pause',0],[2388,'callproperty','addShiftEvent',2],
  ]);
  assert.ok(!instructions.some(i => i.offset >= 2254 && i.offset < 2281 && i.op === 'getlocal2'));
  assert.deepEqual(verify('Monster', 'getShiftSubPos', []).signature.defaults, [null,3]);
  verify('Monster', 'addShiftEvent', [[101,'add'],[109,'add'],[127,'ifngt',140]]);
  verify('Monster', 'stepMove', [[1370,'callproperty','checkShift',0],[1535,'getproperty','STATUS_VERTIGO']]);
  verify('Monster', 'checkShift', [[455,'callproperty','startMove',0]]);
  verify('Monster', 'pause', [[23,'pushdouble',.2],[31,'callproperty','addStatus',1],[40,'callproperty','breakCast',0]]);
});

test('原版闪电每跳按体缘筛选，再在焦点高度重新判定命中并写回整型伤害', () => {
  assert.equal(readClass('Bullet').cls.instance.find(t => t.name === 'damage').type, 'int');
  verify('BounceAttackSkill', '<cinit>', [[42,'pushshort',3000],[45,'initproperty','MAX_DISTANCE']]);
  verify('Bullet', 'checkHit', [
    [244,'callproperty','getNearestMonster',6],[421,'ifnge',618],[469,'getproperty','MAX_DISTANCE'],
    [475,'getproperty','MIN_VALUE'],[478,'getproperty','m_hitList'],[490,'getproperty','EFFECT_TYPE_LIGHTNING'],
    [492,'callproperty','getNearestMonster',6],[586,'getproperty','nextEffectRate'],[589,'initproperty','damage'],
    [598,'callproperty','aimAt',1],
  ]);
  verify('Bullet', 'aimAt', [[71,'initproperty','subPos'],[79,'getproperty','focusHeight'],[87,'callproperty','checkHit',0]]);
  verify('Wave', 'getNearestMonster', [[401,'callproperty','distance',1],[415,'lessthan'],[476,'greaterthan']]);
  verify('Monster', 'distance', [[47,'convert_i'],[56,'getproperty','width'],[59,'pushbyte',3],[61,'divide'],[63,'convert_i']]);
});
