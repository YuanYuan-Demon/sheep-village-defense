'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { readDefaultSwf, readSwf, inspect, disassemble } = require('../scripts/flash-combat-reader.ts');

const raw = readDefaultSwf();
const sha = '428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44';
const method = (className, name) => inspect(raw, className, name);
function expectInstruction(result, offset, op, ...args) {
  assert.deepEqual(result.instructions.find(row => row.offset === offset), { offset, op, args });
}
function constant(className, name) {
  const result = inspect(raw, className);
  return result.static.find(row => row.name === name)?.value;
}

test('固定原版 SWF 归档身份及 ABC 标签完整性', () => {
  const swf = readSwf(raw);
  assert.equal(swf.sha256, sha);
  assert.equal(swf.version, 10);
  assert.equal(swf.displayFps, 24);
  assert.equal(swf.tagCount, 424);
  assert.equal(swf.abc.length, 413);
  assert.equal(constant('GameMap', 'REFRESH_RATE'), 40);
});

test('MapTimer.action 的原版每狼移动、状态和主动技能相位及后续处理顺序', () => {
  const result = method('MapTimer', 'action');
  assert.equal(result.byteLength, 1069);
  assert.equal(result.instructions.length, 509);
  for (const [offset, name, argc] of [
    [244, 'addWolf', 0], [393, 'stepMove', 0], [430, 'statusDecay', 1],
    [456, 'eventSkill', 0], [530, 'checkFire', 0], [556, 'statusDecay', 1],
    [619, 'checkAttack', 0], [696, 'checkFire', 0], [761, 'checkSpring', 0],
    [826, 'checkWoodenBox', 0], [891, 'stepMove', 0],
  ]) expectInstruction(result, offset, 'callproperty', name, argc);
  expectInstruction(result, 412, 'pushbyte', 5);
  expectInstruction(result, 414, 'modulo');
  expectInstruction(result, 415, 'pushbyte', 0);
  expectInstruction(result, 417, 'ifne', 438);
  expectInstruction(result, 442, 'pushbyte', 5);
  expectInstruction(result, 444, 'modulo');
  expectInstruction(result, 445, 'pushbyte', 3);
  expectInstruction(result, 447, 'ifne', 460);
  expectInstruction(result, 538, 'pushbyte', 5);
  expectInstruction(result, 541, 'pushbyte', 0);
  expectInstruction(result, 916, 'findpropstrict', 'mainEventDic');
  expectInstruction(result, 994, 'call', 1);
  expectInstruction(result, 1034, 'decrement');
});

test('BaseUnit.statusDecay 的毒伤与冰火相位和伤害取整顺序', () => {
  const result = method('BaseUnit', 'statusDecay');
  assert.equal(result.byteLength, 1630);
  assert.equal(result.instructions.length, 708);
  expectInstruction(result, 236, 'pushbyte', 5);
  expectInstruction(result, 239, 'pushbyte', 0);
  expectInstruction(result, 241, 'ifne', 462);
  expectInstruction(result, 393, 'multiply');
  expectInstruction(result, 394, 'convert_i');
  expectInstruction(result, 404, 'ifnlt', 412);
  expectInstruction(result, 419, 'callproperty', 'injured', 1);
  expectInstruction(result, 474, 'pushbyte', 5);
  expectInstruction(result, 477, 'pushbyte', 2);
  expectInstruction(result, 479, 'ifne', 791);
  expectInstruction(result, 669, 'multiply');
  expectInstruction(result, 670, 'convert_i');
  expectInstruction(result, 680, 'ifnlt', 688);
  expectInstruction(result, 695, 'callproperty', 'injured', 1);
  expectInstruction(result, 786, 'getproperty', 'DECAY_RATE');
});

test('原版毒伤按强度排序，同值延时，先读首项扣血再做全局 0.2 秒衰减', () => {
  assert.equal(constant('BaseUnit', 'STATUS_TIME'), .2);
  assert.equal(constant('PoisonSkill', 'DEFAULT_DURATION'), 0);
  assert.equal(inspect(raw, 'BaseStatus').instance.find(t => t.name === 'statusTime').type, 'Number');
  const hit = method('Monster', 'hit');
  expectInstruction(hit, 1799, 'getproperty', 'STATUS_POISON');
  expectInstruction(hit, 1804, 'getproperty', 'duration');
  expectInstruction(hit, 1809, 'constructprop', 'MonsterStatus', 3);
  expectInstruction(hit, 1824, 'callproperty', 'addStatus', 1);
  const add = method('BaseUnit', 'addStatus');
  expectInstruction(add, 795, 'getproperty', 'STATUS_POISON');
  expectInstruction(add, 992, 'lookupswitch', 773, 463, 463, 463, 463, 647, 685, 685, 685, 729, 773);
  expectInstruction(add, 504, 'getproperty', 'statusValue');
  expectInstruction(add, 507, 'getproperty', 'statusValue');
  expectInstruction(add, 509, 'ifne', 588);
  expectInstruction(add, 579, 'callproperty', 'max', 2);
  expectInstruction(add, 582, 'setproperty', 'statusTime');
  expectInstruction(add, 621, 'getproperty', 'DATA_STATUS_VALUE');
  expectInstruction(add, 627, 'getproperty', 'DESCENDING');
  expectInstruction(add, 633, 'getproperty', 'NUMERIC');
  expectInstruction(add, 636, 'callproperty', 'sortOn', 2);
  const decay = method('BaseUnit', 'statusDecay');
  expectInstruction(decay, 285, 'pushbyte', 0);
  expectInstruction(decay, 386, 'getproperty', 'statusValue');
  expectInstruction(decay, 465, 'jump', 1431);
  expectInstruction(decay, 1517, 'getproperty', 'STATUS_TIME');
  expectInstruction(decay, 1519, 'subtract');
  expectInstruction(decay, 1520, 'setproperty', 'statusTime');
  expectInstruction(decay, 1531, 'ifnle', 1555);
  expectInstruction(decay, 1543, 'callproperty', 'splice', 2);
  const injured = method('Monster', 'injured');
  expectInstruction(injured, 51, 'subtract');
  expectInstruction(injured, 52, 'initproperty', 'hp');
  for (const body of [decay, injured]) {
    assert.ok(!body.instructions.some(i => i.args.includes('isInvincible') || i.args.includes('STATUS_HIDE')));
  }
});

test('Bullet.fall 超过 50 帧并非直接删除，而是条件性增加向下加速度', () => {
  assert.equal(constant('Bullet', 'MAX_LIFE_FRAME'), 50);
  assert.equal(constant('Bullet', 'MAX_HEIGHT'), 5000);
  assert.equal(constant('BulletData', 'FALL_ACC_SPEED_THRESHOLD'), -7);
  const result = method('Bullet', 'fall');
  assert.equal(result.byteLength, 376);
  expectInstruction(result, 240, 'findpropstrict', 'MAX_LIFE_FRAME');
  expectInstruction(result, 244, 'greaterthan');
  expectInstruction(result, 254, 'getproperty', 'isAlive');
  expectInstruction(result, 256, 'not');
  expectInstruction(result, 258, 'iffalse', 278);
  expectInstruction(result, 273, 'getproperty', 'FALL_ACC_SPEED_THRESHOLD');
  expectInstruction(result, 275, 'add');
  expectInstruction(result, 276, 'initproperty', 'heightSpeed');
  expectInstruction(result, 288, 'getproperty', 'fallAccSpeed');
  expectInstruction(result, 306, 'initproperty', 'height');
  expectInstruction(result, 343, 'getproperty', 'MAX_HEIGHT');
  expectInstruction(result, 355, 'initproperty', 'heightSpeed');
  expectInstruction(result, 375, 'returnvalue');
});

test('解析器拒绝截断、未知指令和非指令边界跳转，不输出伪造的完整反汇编', () => {
  assert.throws(() => readSwf(raw.subarray(0, 7)), /Truncated/);
  assert.throws(() => readSwf(Buffer.concat([Buffer.from('ZWS'), raw.subarray(3)])), /Only CWS/);
  const abc = { bodies: new Map([[0, Buffer.from([0xff])]]) };
  assert.throws(() => disassemble(abc, 0), /Unsupported opcode/);
  abc.bodies.set(0, Buffer.from([0x10, 0xfe, 0xff, 0xff, 0x47]));
  assert.throws(() => disassemble(abc, 0), /Branch does not target/);
});

test('原版空降使用欧氏圆环、有效格、独立坐标扰动及最近可走点', () => {
  const ring = inspect(raw, 'Position', 'getRingPosList', 'static');
  expectInstruction(ring, 135, 'getproperty', 'length');
  expectInstruction(ring, 138, 'greaterequals');
  expectInstruction(ring, 149, 'getproperty', 'length');
  expectInstruction(ring, 152, 'lessequals');
  const pick = method('GameMap', 'getDisPos');
  expectInstruction(pick, 83, 'callproperty', 'getRingPosList', 3);
  expectInstruction(pick, 150, 'callproperty', 'isEffective', 2);
  expectInstruction(pick, 199, 'callproperty', 'random', 0);
  expectInstruction(pick, 208, 'callproperty', 'floor', 1);
  const nearest = method('GameMap', 'getNearestSubPos');
  assert.deepEqual(nearest.signature.defaults, [4]);
  expectInstruction(nearest, 99, 'callproperty', 'getCirclePosList', 2);
  expectInstruction(nearest, 103, 'callproperty', 'sortPosList', 2);
  expectInstruction(nearest, 161, 'callproperty', 'canWalk', 2);
  expectInstruction(nearest, 183, 'callproperty', 'getTeleport', 2);
  expectInstruction(nearest, 204, 'callproperty', 'getNearestSubPosInPos', 2);
  assert.deepEqual(inspect(raw, 'Position', 'getNearestSubPosInPos', 'static').signature.defaults, [400]);
  const randomPos = inspect(raw, 'Position', 'getRandomPos', 'static');
  expectInstruction(randomPos, 53, 'callproperty', 'random', 0);
  expectInstruction(randomPos, 77, 'callproperty', 'random', 0);
  const spawn = method('Monster', 'setFlyHeight');
  expectInstruction(spawn, 427, 'callproperty', 'getDisPos', 3);
  expectInstruction(spawn, 511, 'callproperty', 'getDisPos', 3);
  expectInstruction(spawn, 666, 'pushshort', 400);
  expectInstruction(spawn, 669, 'callproperty', 'getRandomPos', 2);
  expectInstruction(spawn, 688, 'callproperty', 'getNearestSubPos', 1);
  expectInstruction(spawn, 719, 'callproperty', 'findPath', 0);
  expectInstruction(spawn, 780, 'pushdouble', -0.2);
  expectInstruction(spawn, 782, 'callproperty', 'getPathPos', 3);
});

test('原版地面通行检查障碍物，普通最近落脚点不检查临时占用', () => {
  const walk = method('GameMap', 'canWalk');
  assert.deepEqual(walk.signature.defaults, [false]);
  expectInstruction(walk, 68, 'callproperty', 'canWalk', 0);
  expectInstruction(walk, 85, 'callproperty', 'getTower', 2);
  expectInstruction(walk, 102, 'callproperty', 'getWall', 2);
  expectInstruction(walk, 119, 'callproperty', 'getBarrier', 2);
  expectInstruction(walk, 134, 'iffalse', 165);
  const barrier = method('GameMap', 'addBarrier');
  assert.deepEqual(barrier.signature.defaults, [true]);
  expectInstruction(barrier, 54, 'callproperty', 'getPosIdList', 0);
  expectInstruction(barrier, 73, 'setproperty', '[runtime]');
  expectInstruction(barrier, 102, 'setproperty', '[runtime]');
  expectInstruction(method('Barrier', 'updateBarrier'), 81, 'callproperty', 'addBarrier', 1);
  expectInstruction(method('GameMap', 'createFloorMap'), 147, 'callproperty', 'canWalk', 3);
  expectInstruction(method('Monster', 'checkShift'), 455, 'callproperty', 'startMove', 0);
});

test('仅允许不可达的编译器尾部跳转，不接受可达的 EOF 或异常入口', () => {
  const abc = { bodies: new Map([[0, Buffer.from([0x47, 0x10, 0, 0, 0])]]) };
  assert.equal(disassemble(abc, 0).byteLength, 5);
  abc.exceptionTargets = new Map([[0, [1]]]);
  assert.throws(() => disassemble(abc, 0), /Branch does not target/);
  abc.exceptionTargets.clear();
  abc.bodies.set(0, Buffer.from([0x10, 0, 0, 0]));
  assert.throws(() => disassemble(abc, 0), /Branch does not target/);
  // Direct incoming branch makes the otherwise dead jump reachable.
  abc.bodies.set(0, Buffer.from([0x10, 1, 0, 0, 0x47, 0x10, 0, 0, 0]));
  assert.throws(() => disassemble(abc, 0), /Branch does not target/);
});

test('MonsterEventSkill 预热和冷却按调用计数，达到边界的调用返回 false', () => {
  const init = method('MonsterEventSkill', 'init');
  expectInstruction(init, 11, 'pushbyte', 0);
  expectInstruction(init, 13, 'initproperty', 'm_warmupNum');
  expectInstruction(init, 19, 'pushbyte', 0);
  expectInstruction(init, 21, 'initproperty', 'm_cooldownNum');
  const meta = inspect(raw, 'MonsterEventSkill');
  for (const name of ['m_warmupNum', 'm_cooldownNum']) {
    assert.equal(meta.instance.find(row => row.name === name).type, 'int');
  }
  const tick = method('MonsterEventSkill', 'warmupAndCooldown');
  assert.equal(tick.byteLength, 87);
  expectInstruction(tick, 14, 'callproperty', 'warmup', 0);
  expectInstruction(tick, 17, 'pushbyte', 5);
  expectInstruction(tick, 20, 'ifnlt', 47);
  expectInstruction(tick, 32, 'increment_i');
  expectInstruction(tick, 36, 'setproperty', 'm_warmupNum');
  expectInstruction(tick, 45, 'pushfalse');
  expectInstruction(tick, 55, 'ifngt', 82);
  expectInstruction(tick, 67, 'decrement_i');
  expectInstruction(tick, 71, 'setproperty', 'm_cooldownNum');
  expectInstruction(tick, 80, 'pushfalse');
  expectInstruction(tick, 85, 'pushtrue');
  const check = method('MonsterEventSkill', 'checkEvent');
  expectInstruction(check, 11, 'callproperty', 'warmupAndCooldown', 0);
  expectInstruction(check, 22, 'callproperty', 'canEvent', 0);
  expectInstruction(check, 36, 'callproperty', 'random', 0);
  expectInstruction(check, 43, 'ifnle', 101);
  expectInstruction(check, 52, 'callproperty', 'cooldown', 0);
  expectInstruction(check, 55, 'pushbyte', 5);
  expectInstruction(check, 58, 'initproperty', 'm_cooldownNum');
});

test('Monster.eventSkill 阻塞时仍推进技能计数，且继续枚举技能', () => {
  const result = method('Monster', 'eventSkill');
  expectInstruction(result, 308, 'ifngt', 313);
  expectInstruction(result, 438, 'getproperty', 'STATUS_SILENCE');
  expectInstruction(result, 465, 'getproperty', 'STATUS_VERTIGO');
  expectInstruction(result, 492, 'getproperty', 'STATUS_CAST');
  expectInstruction(result, 514, 'getproperty', 'isTeleporting');
  expectInstruction(result, 611, 'getproperty', 'castEvent');
  expectInstruction(result, 627, 'callproperty', 'warmupAndCooldown', 0);
  expectInstruction(result, 635, 'jump', 4032);
  expectInstruction(result, 678, 'callproperty', 'checkEvent', 0);
  expectInstruction(result, 779, 'jump', 4032);
  expectInstruction(result, 1947, 'callproperty', 'warmupAndCooldown', 0);
  expectInstruction(result, 4035, 'hasnext2', 33, 32);
  expectInstruction(result, 4038, 'iftrue', 545);
});

test('Tower.fire 先用塔心距离计算初速、限制向上速度并写入射程，再按弹道偏移发射点', () => {
  assert.equal(constant('Position', 'SUB_GRID_AMOUNT'), 1000);
  assert.equal(constant('Tower', 'TOWER_WIDTH'), 700);
  const fire = method('Tower', 'fire');
  expectInstruction(fire, 85, 'getproperty', 'range');
  expectInstruction(fire, 89, 'setlocal', 4);
  expectInstruction(fire, 863, 'getproperty', 'length');
  expectInstruction(fire, 866, 'convert_i');
  expectInstruction(fire, 1081, 'setproperty', 'heightSpeed');
  expectInstruction(fire, 1103, 'getproperty', 'fallAccSpeed');
  expectInstruction(fire, 1106, 'negate');
  expectInstruction(fire, 1113, 'getproperty', 'MAX_LIFE_FRAME');
  expectInstruction(fire, 1117, 'callproperty', 'min', 2);
  expectInstruction(fire, 1120, 'setproperty', 'heightSpeed');
  expectInstruction(fire, 1128, 'getlocal', 4);
  expectInstruction(fire, 1130, 'setproperty', 'range');
  expectInstruction(fire, 1139, 'callproperty', 'initBullet', 1);
  const init = method('Bullet', 'initBullet');
  expectInstruction(init, 52, 'callproperty', 'updateDir', 2);
  expectInstruction(init, 61, 'getproperty', 'sourceSubPos');
  const pos = method('Bullet', 'sourceSubPos');
  expectInstruction(pos, 38, 'getproperty', 'fallAccSpeed');
  expectInstruction(pos, 44, 'getproperty', 'FALL_ACC_SPEED_THRESHOLD');
  expectInstruction(pos, 46, 'ifnlt', 56);
  expectInstruction(pos, 53, 'getproperty', 'subPos');
  expectInstruction(pos, 55, 'returnvalue');
  expectInstruction(pos, 74, 'getproperty', 'TOWER_WIDTH');
  expectInstruction(pos, 97, 'getproperty', 'isMagicTower');
  expectInstruction(method('TowerData', 'isMagicTower'), 11, 'pushstring', 'xiangqianta');
  expectInstruction(pos, 99, 'iffalse', 112);
  expectInstruction(pos, 107, 'pushdouble', .5);
  expectInstruction(pos, 109, 'multiply');
  for (const offset of [223, 248]) {
    expectInstruction(pos, offset, 'pushbyte', 2);
    expectInstruction(pos, offset + 2, 'divide');
  }
});

test('Bullet.updateDir 在分数导引、目标死亡且射程小于 int.MAX_VALUE 时先返回', () => {
  const aim = method('Bullet', 'aimAt');
  expectInstruction(aim, 189, 'getproperty', 'fallAccSpeed');
  expectInstruction(aim, 191, 'negate');
  expectInstruction(aim, 196, 'getproperty', 'MAX_LIFE_FRAME');
  expectInstruction(aim, 199, 'callproperty', 'min', 2);
  const guide = method('Bullet', 'updateDir');
  expectInstruction(guide, 111, 'ifnge', 163);
  expectInstruction(guide, 159, 'jump', 480);
  expectInstruction(guide, 169, 'ifeq', 480);
  expectInstruction(guide, 193, 'getproperty', 'hp');
  expectInstruction(guide, 198, 'ifnle', 230);
  expectInstruction(guide, 206, 'getproperty', 'range');
  expectInstruction(guide, 210, 'getproperty', 'int');
  expectInstruction(guide, 212, 'getproperty', 'MAX_VALUE');
  expectInstruction(guide, 215, 'ifnlt', 223);
  expectInstruction(guide, 222, 'returnvoid');
  expectInstruction(guide, 227, 'pushfalse');
  expectInstruction(guide, 228, 'initproperty', 'isAlive');
  expectInstruction(guide, 401, 'findpropstrict', 'MAX_LIFE_FRAME');
  expectInstruction(guide, 405, 'ifnle', 480);
  expectInstruction(guide, 447, 'getlocal1');
  expectInstruction(guide, 448, 'findpropstrict', 'Position');
  expectInstruction(guide, 462, 'callproperty', 'min', 2);
  expectInstruction(guide, 478, 'initproperty', 'heightSpeed');
  const hit = method('Bullet', 'checkHit');
  expectInstruction(hit, 50, 'getproperty', 'isAlive');
  expectInstruction(hit, 52, 'not');
  expectInstruction(hit, 57, 'returnvoid');
  const move = method('Bullet', 'stepMove');
  expectInstruction(move, 28, 'increment_i');
  expectInstruction(move, 45, 'callproperty', 'fall', 0);
  expectInstruction(move, 50, 'ifnle', 100);
  expectInstruction(move, 58, 'callproperty', 'checkAoe', 0);
  expectInstruction(move, 92, 'callproperty', 'clear', 0);
  expectInstruction(move, 99, 'returnvoid');
  expectInstruction(move, 418, 'getproperty', 'bulletAccSpeed');
  expectInstruction(move, 421, 'initproperty', 'speed');
  expectInstruction(move, 430, 'callproperty', 'updateDir', 1);
  expectInstruction(move, 438, 'callproperty', 'move', 0);
  expectInstruction(move, 500, 'callproperty', 'checkHit', 0);
});


test('Monster.distance 两次整数截断，Wave 单目标查询包含最大距离并保留首个等距对象', () => {
  const distance = method('Monster', 'distance');
  expectInstruction(distance, 45, 'getproperty', 'length');
  expectInstruction(distance, 47, 'convert_i');
  expectInstruction(distance, 56, 'getproperty', 'width');
  expectInstruction(distance, 59, 'pushbyte', 3);
  expectInstruction(distance, 61, 'divide');
  expectInstruction(distance, 62, 'subtract');
  expectInstruction(distance, 63, 'convert_i');
  const nearest = method('Wave', 'getNearestMonster');
  assert.equal(nearest.signature.parameters.length, 7);
  assert.equal(nearest.signature.defaults.at(-1), false);
  expectInstruction(nearest, 176, 'getlocal', 7);
  expectInstruction(nearest, 178, 'callproperty', 'isInvincible', 1);
  expectInstruction(nearest, 401, 'callproperty', 'distance', 1);
  expectInstruction(nearest, 415, 'lessthan');
  expectInstruction(nearest, 428, 'greaterthan');
  expectInstruction(nearest, 476, 'greaterthan');
  expectInstruction(nearest, 489, 'lessthan');
  const hit = method('Bullet', 'checkHit');
  expectInstruction(hit, 226, 'getproperty', 'radii');
  expectInstruction(hit, 230, 'getproperty', 'height');
  expectInstruction(hit, 239, 'getproperty', 'MIN_VALUE');
  expectInstruction(hit, 244, 'callproperty', 'getNearestMonster', 6);
});

test('原版列表查询严格排除射程边界，溅射使用独立的 getMonsterList', () => {
  const list = method('Wave', 'getNearestMonsterList');
  expectInstruction(list, 370, 'callproperty', 'distance', 1);
  expectInstruction(list, 383, 'lessthan');
  expectInstruction(list, 396, 'greaterthan');
  const aoe = method('Bullet', 'checkAoe');
  expectInstruction(aoe, 154, 'getproperty', 'radii');
  expectInstruction(aoe, 158, 'getproperty', 'height');
  expectInstruction(aoe, 160, 'pushtrue');
  expectInstruction(aoe, 161, 'callproperty', 'getMonsterList', 4);
  expectInstruction(aoe, 207, 'callproperty', 'hitMonster', 3);
});

test('乌云先筛选炮塔，仅无目标时推进计数；回调使用施法前保存的塔', () => {
  const event = method('Monster', 'eventSkill');
  expectInstruction(event, 1712, 'callproperty', 'range', 0);
  expectInstruction(event, 1723, 'getproperty', 'STATUS_CLOUD');
  expectInstruction(event, 1732, 'getproperty', 'averageTowerAbility');
  expectInstruction(event, 1735, 'pushbyte', 2);
  expectInstruction(event, 1737, 'divide');
  expectInstruction(event, 1738, 'callproperty', 'getNearestTower', 5);
  expectInstruction(event, 1759, 'iffalse', 1942);
  expectInstruction(event, 1768, 'callproperty', 'checkEvent', 0);
  expectInstruction(event, 1781, 'getproperty', 'castCloud');
  expectInstruction(event, 1784, 'getlocal', 22);
  expectInstruction(event, 1786, 'getlocal', 7);
  expectInstruction(event, 1788, 'newarray', 2);
  expectInstruction(event, 1796, 'callproperty', 'startCast', 3);
  expectInstruction(event, 1947, 'callproperty', 'warmupAndCooldown', 0);
  const cast = method('Monster', 'castCloud');
  expectInstruction(cast, 57, 'pushbyte', 1);
  expectInstruction(cast, 59, 'getproperty', '[runtime]');
  expectInstruction(cast, 110, 'callproperty', 'cloudTime', 0);
  expectInstruction(cast, 128, 'getlocal3');
  expectInstruction(cast, 131, 'callproperty', 'addStatus', 1);
  const nearest = method('GameMap', 'getNearestTower');
  expectInstruction(nearest, 189, 'lessthan');
  expectInstruction(nearest, 210, 'greaterthan');
  expectInstruction(nearest, 257, 'callproperty', 'hasStatus', 1);
  expectInstruction(nearest, 280, 'callproperty', 'distance', 1);
  expectInstruction(nearest, 284, 'convert_i');
  expectInstruction(nearest, 294, 'ifnlt', 320);
  expectInstruction(nearest, 340, 'ifngt', 346);
  const dist = method('Tower', 'distance');
  expectInstruction(dist, 49, 'getproperty', 'length');
  expectInstruction(dist, 52, 'convert_i');
  expectInstruction(dist, 60, 'getproperty', 'TOWER_WIDTH');
  expectInstruction(dist, 62, 'pushbyte', 2);
  expectInstruction(dist, 64, 'divide');
  expectInstruction(dist, 65, 'subtract');
  expectInstruction(dist, 66, 'convert_i');
  assert.equal(constant('Tower', 'TOWER_WIDTH'), 700);
});

test('负射程弹从塔心发射，先检查当前位置，单帧仅查询一次最近怪物', () => {
  const fire = method('Tower', 'fire');
  expectInstruction(fire, 598, 'ifnlt', 797);
  expectInstruction(fire, 685, 'getproperty', 'subPos');
  expectInstruction(fire, 688, 'setproperty', 'subPos');
  expectInstruction(fire, 732, 'callproperty', 'initHitList', 0);
  expectInstruction(fire, 793, 'jump', 1203);
  const fall = method('Bullet', 'fall');
  expectInstruction(fall, 89, 'pushdouble', 0.5);
  expectInstruction(fall, 100, 'ifngt', 110);
  expectInstruction(fall, 109, 'returnvalue');
  expectInstruction(fall, 131, 'callproperty', 'getTower', 2);
  expectInstruction(fall, 166, 'callproperty', 'canWalk', 2);
  expectInstruction(fall, 181, 'returnvalue');
  const move = method('Bullet', 'stepMove');
  assert.equal(move.instructions.filter(row => row.op === 'callproperty' && row.args[0] === 'checkHit').length, 1);
  expectInstruction(move, 45, 'callproperty', 'fall', 0);
  expectInstruction(move, 438, 'callproperty', 'move', 0);
  expectInstruction(move, 500, 'callproperty', 'checkHit', 0);
});

test('贯穿查询忽略隐身和高度，按 hitList 排除已命中，达到贯穿数才清理', () => {
  const hit = method('Bullet', 'checkHit');
  expectInstruction(hit, 156, 'pushtrue');
  expectInstruction(hit, 183, 'getproperty', 'MIN_VALUE');
  expectInstruction(hit, 186, 'getproperty', 'm_hitList');
  expectInstruction(hit, 197, 'getlocal1');
  expectInstruction(hit, 198, 'callproperty', 'getNearestMonster', 7);
  expectInstruction(hit, 267, 'callproperty', 'hitMonster', 3);
  expectInstruction(hit, 339, 'getproperty', 'throughoutNum');
  expectInstruction(hit, 344, 'getproperty', 'length');
  expectInstruction(hit, 346, 'ifnge', 354);
  expectInstruction(hit, 353, 'returnvoid');
  const near = method('Wave', 'getNearestMonster');
  expectInstruction(near, 178, 'callproperty', 'isInvincible', 1);
  expectInstruction(near, 211, 'callproperty', 'indexOf', 1);
  expectInstruction(near, 236, 'ifeq', 264);
  const inv = method('Monster', 'isInvincible');
  expectInstruction(inv, 87, 'getproperty', 'STATUS_HIDE');
  expectInstruction(inv, 102, 'iffalse', 108);
  expectInstruction(inv, 106, 'pushfalse');
  expectInstruction(inv, 111, 'pushtrue');
  const monsterHit = method('Monster', 'hit');
  expectInstruction(monsterHit, 186, 'callproperty', 'isInvincible', 1);
  const record = method('Bullet', 'hitMonster');
  expectInstruction(record, 268, 'callproperty', 'push', 1);
});

test('普通弹的初速、坐标、高度和每帧位移写入 int，狼的平滑速度保留 Number', () => {
  const fields = (cls, names) => {
    const { instance } = inspect(raw, cls);
    return names.map(name => instance.find(t => t.name === name).type);
  };
  assert.deepEqual(fields('BaseUnit', ['subPosX', 'subPosY', 'height']), ['int', 'int', 'int']);
  assert.deepEqual(fields('Bullet', ['speed', 'heightSpeed', 'speedRadians']), ['int', 'int', 'Number']);
  assert.deepEqual(fields('Monster', ['lastSpeed']), ['Number']);
  assert.equal(method('Monster', 'speed').signature.returnType, 'Number');
  assert.equal(method('Monster', 'focusHeight').signature.returnType, 'int');
  const fire = method('Tower', 'fire');
  expectInstruction(fire, 866, 'convert_i');
  expectInstruction(fire, 1017, 'setproperty', 'speed');
  expectInstruction(fire, 1043, 'getproperty', 'speed');
  expectInstruction(fire, 1046, 'divide');
  const move = method('Bullet', 'move');
  for (const [axis, fn, read, write] of [['X', 'cos', 17, 21], ['Y', 'sin', 33, 37]]) {
    const component = 'subPos' + axis + 'Speed';
    const getter = method('Bullet', component);
    assert.equal(getter.signature.returnType, 'int');
    expectInstruction(getter, 17, 'callproperty', fn, 1);
    expectInstruction(getter, 21, 'getproperty', 'speed');
    expectInstruction(move, read, 'getproperty', component);
    expectInstruction(move, write, 'initproperty', 'subPos' + axis);
  }
  const fall = method('Bullet', 'fall');
  expectInstruction(fall, 232, 'initproperty', 'heightSpeed');
  expectInstruction(fall, 291, 'initproperty', 'heightSpeed');
  expectInstruction(fall, 306, 'initproperty', 'height');
  const guide = method('Bullet', 'updateDir');
  expectInstruction(guide, 467, 'initproperty', 'height');
  expectInstruction(guide, 478, 'initproperty', 'heightSpeed');
});
