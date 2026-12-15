'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

const skill = { kind: 'invisible', warmup: 0, cooldown: 100, chance: 1, health: [1, 2, 3, 4], duration: 1, params: [] };
function trace({ phase = 0, order = ['dahuil'], skills = [], comboChance = 1, killFirst = false } = {}) {
  const wolf = B.wolves.dahuil, prior = wolf.events;
  try {
    wolf.events = skills;
    const terrain = [[31, ...Array(21).fill(10), 32], Array(23).fill(10), Array(23).fill(20)];
    const cells = { B2: { type: 'shaota', level: 1, gem: 'hei2' } };
    if (killFirst) cells.C2 = { type: 'shaota', level: 1 };
    const plan = B.prepare({ width: 23, height: 3, terrain, cells });
    Object.assign(plan.roster[0], { x: 0, y: 1, range: 20, flash: false, lightning: false, damage: 1,
      cooldown: 20, groundRate: 1, airRate: 1, comboChance, comboShots: 2, critChance: 0, stunChance: 0,
      poison: 0, firePower: 0, frostPower: 0 });
    if (killFirst) Object.assign(plan.roster[1], { x: 0, y: 1, range: 20, flash: true, damage: 1e6, cooldown: 10000 });
    const events = [], config = { baseLevel: 1, score: 0, difficulty: 1, spacing: 1, phase };
    const result = B.simulate(plan, order, { ...config, onEvent: e => events.push(e) });
    assert.equal(result.pending, 0);
    assert.deepEqual(B.simulate(plan, order, config), result);
    return { events, shots: events.filter(e => e.type === 'fire' && e.tower === 'B2') };
  } finally {
    if (prior === undefined) delete wolf.events; else wolf.events = prior;
  }
}
test('黑哨连击每两帧执行，最后一次回调同帧推进普通冷却', () => {
  const { shots } = trace();
  assert.deepEqual(shots.slice(0, 6).map(e => e.frame), [0, 2, 4, 23, 25, 27]);
  assert.deepEqual(shots.slice(0, 6).map(e => Boolean(e.combo)), [false, true, true, false, true, true]);
});
test('连击保留原目标，不因死亡转射下一只狼', () => {
  const { events, shots } = trace({ order: ['dahuil', 'dahuil'], killFirst: true });
  assert.equal(events.find(e => e.type === 'defeat').frame, 0);
  assert.deepEqual(shots.slice(0, 3).map(e => [e.frame, e.wolf]), [[0, 0], [2, 0], [4, 0]]);
  assert.equal(shots[3].wolf, 1);
});
test('连击回调不重新进行普通隐身资格判断', () => {
  const { shots } = trace({ phase: 1, skills: [{ ...skill, duration: 10 }] });
  assert.deepEqual(shots.slice(0, 3).map(e => [e.frame, e.wolf]), [[1, 0], [3, 0], [5, 0]]);
});
test('乌云打断尚未执行的连击，并暂停正射程塔的普通冷却', () => {
  const cloud = { ...skill, kind: 'cloud', duration: .04, params: [10000, .4] };
  const { events, shots } = trace({ phase: 3, skills: [cloud] });
  const seal = events.find(e => e.type === 'cloud');
  assert.deepEqual([seal.frame, seal.until], [5, 15]);
  assert.deepEqual(shots.slice(0, 2).map(e => e.frame), [3, 33]);
  assert.equal(Boolean(shots[1].combo), false);
});
test('无连击普通冷却在乌云期间同样暂停', () => {
  const cloud = { ...skill, kind: 'cloud', duration: .04, params: [10000, .4] };
  const { shots } = trace({ phase: 3, skills: [cloud], comboChance: 0 });
  assert.deepEqual(shots.slice(0, 3).map(e => e.frame), [3, 33, 53]);
});

test('原版连击延时、目标引用、同帧冷却及乌云打断字节码', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (cls, name) => inspect(raw, cls, name);
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  const combo = inspect(raw, 'ComboAttackSkill');
  assert.equal(combo.static.find(t => t.name === 'DEFAULT_RATE').value, .08);
  const clock = inspect(raw, 'MapTimer', 'secondToFrame', 'static');
  assert.equal(clock.signature.returnType, 'int');
  op(clock, 22, 'divide');
  const cast = method('Tower', 'startCast');
  op(cast, 45, 'callproperty', 'secondToFrame', 1);
  op(cast, 49, 'pushbyte', 2);
  op(cast, 52, 'callproperty', 'round', 1);
  op(cast, 58, 'initproperty', 'castEvent');
  const callback = method('Tower', 'castComboAttack');
  op(callback, 32, 'pushbyte', 0);
  op(callback, 64, 'callproperty', 'fire', 1);
  op(callback, 73, 'decrement_i');
  op(callback, 82, 'ifngt', 112);
  op(callback, 107, 'callproperty', 'startCast', 3);
  const check = method('Tower', 'checkFire');
  op(check, 150, 'pushfalse');
  op(check, 151, 'ifne', 156);
  op(check, 155, 'returnvoid');
  op(check, 270, 'ifnle', 333);
  op(check, 301, 'call', 1);
  op(check, 348, 'decrement');
  op(check, 554, 'subtract');
  op(check, 555, 'initproperty', 'm_cooldownNum');
  op(check, 1554, 'newarray', 2);
  op(check, 1565, 'callproperty', 'startCast', 3);
  const fire = method('Tower', 'fire');
  op(fire, 1333, 'getproperty', 'COOLDOWN_NUM');
  op(fire, 1336, 'initproperty', 'm_cooldownNum');
  const status = method('BaseUnit', 'addStatus');
  op(status, 263, 'callproperty', 'rest', 0);
  op(status, 380, 'getproperty', 'STATUS_CLOUD');
  const rest = method('Tower', 'rest');
  op(rest, 25, 'pushfalse');
  op(rest, 32, 'pushnull');
  op(rest, 33, 'initproperty', 'castEvent');
});
