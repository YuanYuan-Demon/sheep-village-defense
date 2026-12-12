'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { defaultSwf, readSwf, inspect, disassemble } = require('../scripts/flash-combat-evidence.cjs');

const raw = fs.readFileSync(defaultSwf);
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

test('Bullet.stepMove 先落体，再导引、移动与碰撞；失活弹不直接命中', () => {
  const step = method('Bullet', 'stepMove');
  assert.equal(step.byteLength, 508);
  expectInstruction(step, 28, 'increment_i');
  expectInstruction(step, 45, 'callproperty', 'fall', 0);
  expectInstruction(step, 50, 'ifnle', 100);
  expectInstruction(step, 58, 'callproperty', 'checkAoe', 0);
  expectInstruction(step, 92, 'callproperty', 'clear', 0);
  expectInstruction(step, 430, 'callproperty', 'updateDir', 1);
  expectInstruction(step, 438, 'callproperty', 'move', 0);
  expectInstruction(step, 500, 'callproperty', 'checkHit', 0);
  const hit = method('Bullet', 'checkHit');
  expectInstruction(hit, 50, 'getproperty', 'isAlive');
  expectInstruction(hit, 52, 'not');
  expectInstruction(hit, 57, 'returnvoid');
  const dir = method('Bullet', 'updateDir');
  assert.equal(dir.byteLength, 519);
  expectInstruction(dir, 193, 'getproperty', 'hp');
  expectInstruction(dir, 198, 'ifnle', 230);
  expectInstruction(dir, 227, 'pushfalse');
  expectInstruction(dir, 228, 'initproperty', 'isAlive');
  expectInstruction(dir, 405, 'ifnle', 480);
  expectInstruction(dir, 448, 'findpropstrict', 'Position');
  expectInstruction(dir, 462, 'callproperty', 'min', 2);
  expectInstruction(dir, 478, 'initproperty', 'heightSpeed');
  const fire = method('Tower', 'fire');
  expectInstruction(fire, 1081, 'setproperty', 'heightSpeed');
  expectInstruction(fire, 1106, 'negate');
  expectInstruction(fire, 1113, 'getproperty', 'MAX_LIFE_FRAME');
  expectInstruction(fire, 1117, 'callproperty', 'min', 2);
  expectInstruction(fire, 1120, 'setproperty', 'heightSpeed');
});
