'use strict';
const Battle = require('../src/simulation/battle.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = Battle;

// Synthetic one-hit tower isolates the rounding stages from flight and RNG.
// A real yellow gem is not a flash tower; this is intentionally a test fixture.
function trace(effects) {
  const terrain = [[31, ...Array(11).fill(10), 32], Array(13).fill(10), Array(13).fill(20)];
  const plan = B.prepare({ width: 13, height: 3, terrain, cells: { B2: { type: 'shaota', level: 1 } } });
  Object.assign(plan.roster[0], {
    x: 0, y: 1, range: 6, flash: true, damage: 3, cooldown: 10000,
    groundRate: 1, airRate: 1, critChance: 1, critBonus: .8, critEffect: 1,
    firePower: 0, frostPower: 0, poison: 0, ...effects,
  });
  const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 5 };
  const events = [];
  const result = B.simulate(plan, ['dahuil'], { ...settings, onEvent: event => events.push(event) });
  assert.deepEqual(result, B.simulate(plan, ['dahuil'], settings));
  assert.equal(result.pending, 0);
  assert.equal(events.filter(event => event.type === 'fire').length, 1);
  return events.filter(event => event.type === 'damage' && event.source === 'direct')
    .map(event => [event.frame, event.damage]);
}

test('暴击先截断基础伤害，再将暴击倍率结果向上取整', () => {
  assert.deepEqual(trace({ damage: 3 }), [[0, 6]]);
  assert.deepEqual(trace({ damage: 3.9 }), [[0, 6]]);
});

test('地面攻击倍率参与第一次取整，不能留到暴击之后', () => {
  assert.deepEqual(trace({ damage: 9, groundRate: .5, critBonus: 1 }), [[0, 8]]);
});

test('不足一的基础伤害先归零，暴击后才应用既有最低伤害', () => {
  assert.deepEqual(trace({ damage: .5, critBonus: 3 }), [[0, 1]]);
  assert.deepEqual(trace({ damage: .5, critChance: 0 }), [[0, 1]]);
});

test('非暴击仍仅对基础伤害向零截断', () => {
  assert.deepEqual(trace({ damage: 3.9, critChance: 0 }), [[0, 3]]);
});

test('原版 Monster.hit 暴击取整、抗暴击倍率、独立状态倍率和 injured 最低伤害', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (className, name) => inspect(raw, className, name);
  function op(result, offset, name, ...args) {
    assert.deepEqual(result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  }
  const hit = method('Monster', 'hit');
  assert.equal(hit.byteLength, 3546);
  op(hit, 263, 'getproperty', 'isFly');
  op(hit, 276, 'getproperty', 'airRate');
  op(hit, 292, 'getproperty', 'floorRate');
  op(hit, 302, 'getproperty', 'damage');
  op(hit, 306, 'multiply');
  op(hit, 308, 'getproperty', 'defense');
  op(hit, 311, 'divide');
  op(hit, 312, 'convert_i');
  op(hit, 313, 'setlocal', 4);
  op(hit, 392, 'getproperty', 'KIND_RESIST_CRIT');
  op(hit, 429, 'getproperty', 'KIND_WEAK_CRIT');
  op(hit, 458, 'callproperty', 'getResist', 0);
  op(hit, 489, 'subtract');
  op(hit, 490, 'multiply');
  op(hit, 507, 'ifnle', 697);
  op(hit, 518, 'getlocal', 4);
  op(hit, 522, 'getproperty', 'damageEffectRate');
  op(hit, 525, 'multiply');
  op(hit, 526, 'callproperty', 'ceil', 1);
  op(hit, 530, 'convert_i');
  op(hit, 531, 'setlocal', 4);
  op(hit, 598, 'getproperty', 'buffEffectRate');
  op(hit, 601, 'add');
  op(hit, 602, 'multiply');
  op(hit, 710, 'getproperty', 'KIND_RESIST_STRSMOOTH');
  op(hit, 1134, 'callproperty', 'injured', 1);
  op(hit, 1252, 'callproperty', 'injured', 1);
  const injured = method('Monster', 'injured');
  op(injured, 32, 'pushbyte', 1);
  op(injured, 34, 'ifnle', 42);
  op(injured, 38, 'pushbyte', 1);
  op(injured, 51, 'subtract');
  const fly = method('Monster', 'isFly');
  op(fly, 13, 'getproperty', 'height');
  op(fly, 16, 'pushbyte', 0);
  op(fly, 18, 'ifngt', 24);
  const crit = method('CritSkill', 'damageEffectRate');
  op(crit, 25, 'multiply');
  op(crit, 28, 'getproperty', 'DEFAULT_DAMAGE_EFFECT_RATE');
  op(crit, 30, 'add');
  op(crit, 31, 'pushbyte', 1);
  op(crit, 33, 'add');
});
