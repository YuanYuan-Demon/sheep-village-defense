'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { defaultSwf, readSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');

const raw = fs.readFileSync(defaultSwf);

function expectInstruction(result, offset, op, ...args) {
  assert.deepEqual(result.instructions.find(row => row.offset === offset), { offset, op, args });
}

test('原版 SWF：Blink 只推进路径，不开启传送无敌或隐身状态', () => {
  const swf = readSwf(raw);
  assert.equal(swf.sha256, '428f1f356028f053a699fbb135ccb7330f7dd25c84d1d3445cb8f543cc042f44');
  assert.equal(swf.version, 10);
  assert.equal(swf.displayFps, 24);
  assert.equal(swf.tagCount, 424);
  assert.equal(swf.abc.length, 413);

  const blink = inspect(raw, 'Monster', 'blink');
  assert.equal(blink.byteLength, 114);
  assert.deepEqual(blink.signature.parameters, ['Number']);
  expectInstruction(blink, 52, 'getproperty', 'path');
  expectInstruction(blink, 62, 'callproperty', 'gridToSubGrid', 1);
  expectInstruction(blink, 105, 'callproperty', 'checkMove', 5);
  expectInstruction(blink, 104, 'pushfalse');
  assert.ok(!blink.instructions.some(row => row.args.includes('isTeleporting')));
  assert.ok(!blink.instructions.some(row => row.args.includes('STATUS_HIDE')));

  const move = inspect(raw, 'Monster', 'checkMove');
  assert.equal(move.byteLength, 353);
  assert.deepEqual(move.signature.parameters, ['Point', 'Point', 'Point', 'Number', 'Boolean']);
  assert.deepEqual(move.signature.defaults, [true]);
  assert.ok(!move.instructions.some(row =>
    ['setproperty', 'initproperty'].includes(row.op) && row.args[0] === 'isTeleporting'));
  assert.ok(!move.instructions.some(row => row.args.includes('STATUS_HIDE')));
  assert.ok(!move.instructions.some(row => row.args.includes('isInvincible')));

  const event = inspect(raw, 'Monster', 'eventSkill');
  expectInstruction(event, 2451, 'callproperty', 'blink', 1);
  expectInstruction(event, 2332, 'getproperty', 'KIND_BLINK_IN');
  expectInstruction(event, 2468, 'getproperty', 'KIND_BLINK_OUT');
  assert.ok(!event.instructions.some(row =>
    row.offset >= 2220 && row.offset <= 2480 && row.args.includes('STATUS_HIDE')));

  const invincible = inspect(raw, 'Monster', 'isInvincible');
  assert.equal(invincible.byteLength, 118);
  expectInstruction(invincible, 33, 'getproperty', 'isTeleporting');
  expectInstruction(invincible, 43, 'pushtrue');
  expectInstruction(invincible, 62, 'callproperty', 'isInvincible', 2);
  expectInstruction(invincible, 87, 'getproperty', 'STATUS_HIDE');
  expectInstruction(invincible, 90, 'callproperty', 'hasStatus', 1);
  expectInstruction(invincible, 101, 'getlocal1');
  expectInstruction(invincible, 106, 'pushfalse');
  expectInstruction(invincible, 111, 'pushtrue');

  const checkTeleport = inspect(raw, 'Monster', 'checkTeleport');
  expectInstruction(checkTeleport, 88, 'initproperty', 'isTeleporting');
  expectInstruction(checkTeleport, 246, 'callproperty', 'teleport', 2);
  expectInstruction(checkTeleport, 285, 'initproperty', 'isTeleporting');
  const teleport = inspect(raw, 'Monster', 'teleport');
  expectInstruction(teleport, 365, 'initproperty', 'isTeleporting');

  const target = inspect(raw, 'Wave', 'getNearestMonster');
  expectInstruction(target, 178, 'callproperty', 'isInvincible', 1);
  const hit = inspect(raw, 'Monster', 'hit');
  expectInstruction(hit, 186, 'callproperty', 'isInvincible', 1);
});
