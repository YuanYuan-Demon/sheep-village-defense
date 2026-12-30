'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

function trace(order, overrides = {}) {
  const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 11 }, () => Array(23).fill(10))];
  const plan = B.prepare({ width: 23, height: 12, terrain, cells: { B2: { type: 'paota', level: 1 } } });
  // Artificial airRate=1 isolates the geometric eligibility rule, not a real cannon configuration.
  Object.assign(plan.roster[0], { x: 0, y: 3, range: 30, height: 1.3, speed: .1,
    arc: -.01, guide: null, projectileRadius: .1, splashRadius: 100, splashMultiplier: .5,
    damage: 10, cooldown: 10000, groundRate: 1, airRate: 1, ...overrides });
  const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 1 };
  const events = [];
  const result = B.simulate(plan, order, { ...settings, traceProjectiles: true, onEvent: event => events.push(event) });
  assert.deepEqual(result, B.simulate(plan, order, settings));
  assert.equal(result.pending, 0);
  const impact = events.find(event => event.type === 'impact');
  const z = events.find(event => event.type === 'projectile-state' && event.frame === impact.frame).z;
  const damage = events.filter(event => event.type === 'damage');
  assert.ok(damage.every(event => event.frame === impact.frame));
  return { impact, z, damage: damage.map(event => [event.wolf, event.source, event.damage]) };
}

test('空中爆炸按高度选择溅射对象，直击目标不重复受伤', () => {
  const { impact, z, damage } = trace(['amstl', 'amstl']);
  assert.equal(impact.wolf, 1);
  assert.ok(z >= 1.1 && z <= 2.3);
  assert.deepEqual(damage, [[1, 'direct', 10], [0, 'splash', 5]]);
});

test('空中爆炸不波及高度不符的地面狼，落地爆炸不波及飞行狼', () => {
  const high = trace(['amstl', 'dahuil']);
  assert.ok(high.z > B.wolves.dahuil.height / 1000);
  assert.deepEqual(high.damage, [[0, 'direct', 10]]);
  const low = trace(['amstl', 'dahuil'], { projectileRadius: -100 });
  assert.equal(low.z, 0);
  assert.equal(low.impact.wolf, undefined);
  assert.deepEqual(low.damage, [[1, 'splash', 5]]);
});

test('溅射半径严格排除相等的整数距离，落地高度零包含在地面狼区间', () => {
  for (const [splashRadius, expected] of [
    [.295, []], [.296, [[1, 'splash', 5]]], [.299, [[1, 'splash', 5]]], [.3, [[1, 'splash', 5]]],
    [.316, [[1, 'splash', 5]]], [.317, [[0, 'splash', 5], [1, 'splash', 5]]],
    [.32, [[0, 'splash', 5], [1, 'splash', 5]]], [.321, [[0, 'splash', 5], [1, 'splash', 5]]],
  ]) {
    const { impact, z, damage } = trace(['dahuil', 'dahuil'], { height: .3, splashRadius });
    assert.deepEqual([impact.age, impact.x, impact.y], [32, 0, -.069]);
    assert.equal(impact.wolf, undefined);
    assert.equal(z, 0);
    assert.deepEqual(damage, expected);
  }
});

test('原版溅射使用 getMonsterList、高度区间、严格水平半径与命中列表', () => {
  const { readDefaultSwf, inspect } = require('../scripts/flash-combat-reader.ts');
  const raw = readDefaultSwf();
  const method = (className, name) => inspect(raw, className, name);
  function op(result, offset, name, ...args) {
    assert.deepEqual(result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  }
  const height = method('Monster', 'isHeightFit');
  assert.equal(height.byteLength, 59);
  op(height, 31, 'ifnle', 54);
  op(height, 45, 'ifnge', 54);
  const aoe = method('Bullet', 'checkAoe');
  op(aoe, 154, 'getproperty', 'radii');
  op(aoe, 158, 'getproperty', 'height');
  op(aoe, 160, 'pushtrue');
  op(aoe, 161, 'callproperty', 'getMonsterList', 4);
  op(aoe, 204, 'getproperty', 'nextEffectRate');
  op(aoe, 206, 'pushtrue');
  op(aoe, 207, 'callproperty', 'hitMonster', 3);
  const list = method('Wave', 'getMonsterList');
  assert.deepEqual(list.signature.defaults, [-2147483648, false]);
  op(list, 134, 'callproperty', 'isInvincible', 1);
  op(list, 172, 'callproperty', 'isHeightFit', 1);
  op(list, 197, 'callproperty', 'isInternally', 2);
  op(list, 212, 'callproperty', 'push', 1);
  const internal = method('Monster', 'isInternally');
  assert.deepEqual(internal.signature.defaults, [0, '3']);
  op(internal, 367, 'callproperty', 'distance', 1);
  op(internal, 380, 'ifnlt', 408);
  op(internal, 390, 'ifne', 396);
  op(internal, 402, 'ifngt', 408);
  const invincible = method('Monster', 'isInvincible');
  op(invincible, 33, 'getproperty', 'isTeleporting');
  op(invincible, 62, 'callproperty', 'isInvincible', 2);
  op(invincible, 87, 'getproperty', 'STATUS_HIDE');
  op(invincible, 102, 'iffalse', 108);
  op(invincible, 106, 'pushfalse');
  const hit = method('Bullet', 'hitMonster');
  op(hit, 57, 'callproperty', 'indexOf', 1);
  op(hit, 69, 'returnvoid');
  op(hit, 77, 'callproperty', 'hit', 3);
  op(hit, 268, 'callproperty', 'push', 1);
  const monsterHit = method('Monster', 'hit');
  op(monsterHit, 186, 'callproperty', 'isInvincible', 1);
  op(monsterHit, 263, 'getproperty', 'isFly');
  op(monsterHit, 276, 'getproperty', 'airRate');
  op(monsterHit, 292, 'getproperty', 'floorRate');
});
