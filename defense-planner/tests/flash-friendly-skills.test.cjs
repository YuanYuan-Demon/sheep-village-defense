'use strict';
const Battle = require('../src/simulation/battle.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = Battle;

const skill = { kind: 'massTreatment', warmup: 0, cooldown: 100, chance: 1,
  health: [1, 2, 3, 4], duration: 1, params: [10000, .1] };

function trace({ kind = 'massTreatment', range = 10000, rate = .1, invisible = false,
  invincible = false, targetShield = false } = {}) {
  const target = B.wolves.dahuil, caster = B.wolves.yemanl_A;
  const prior = target.events, old = caster.events;
  try {
    target.events = invisible ? [{ ...skill, kind: 'invisible', duration: 20, params: [] }]
      : targetShield ? [{ ...skill, kind: 'shield', params: [0, 20, .5] }] : [];
    caster.events = [{ ...skill, kind, params: kind === 'shield' ? [range, 5, .8] : [range, rate] }];
    const terrain = [[31, ...Array(21).fill(10), 32], Array(23).fill(10), Array(23).fill(20)];
    if (invincible) terrain[0][2] = terrain[0][3] = 21;
    const plan = B.prepare({ width: 23, height: 3, terrain, cells: { B2: { type: 'shaota', level: 1 } } });
    Object.assign(plan.roster[0], { x: 0, y: 1, range: 6, flash: true, lightning: false, damage: 10,
      cooldown: 10000, groundRate: 1, airRate: 1, stunChance: 0, firePower: 0, frostPower: 0,
      critChance: 0, poison: 0 });
    const events = [], config = { baseLevel: 1, score: 0, difficulty: 1, spacing: 100 };
    const result = B.simulate(plan, ['dahuil', 'yemanl_A'], { ...config, traceInterval: 1, onEvent: e => events.push(e) });
    assert.deepEqual(result, B.simulate(plan, ['dahuil', 'yemanl_A'], config));
    assert.equal(result.pending, 0);
    const state = wolf => events.find(e => e.type === 'state' && e.frame === 127 && e.wolf === wolf);
    assert.equal(events.find(e => e.type === 'cast-start' && e.wolf === 1).end, 127);
    const a = state(0), b = state(1);
    const edge = Math.trunc(Math.trunc(Math.hypot(a.x-b.x,a.y-b.y)*1000) - target.width/3);
    return { a, b, edge, heals: events.filter(e => e.type === 'heal' && e.caster === 1 && e.frame === 127) };
  } finally {
    if (prior === undefined) delete target.events; else target.events = prior;
    if (old === undefined) delete caster.events; else caster.events = old;
  }
}

test('群疗使用目标体宽及严格整数射程边界', () => {
  const { edge } = trace();
  assert.ok(edge > 0);
  assert.deepEqual(trace({ range: edge }).heals, []);
  assert.deepEqual(trace({ range: edge+1 }).heals.map(e => e.wolf), [0]);
});
test('隐身仍能被群疗，无敌地块不能被群疗', () => {
  const hidden = trace({ invisible: true });
  assert.ok(hidden.a.invisibleUntil > 127);
  assert.deepEqual(hidden.heals.map(e => e.wolf), [0]);
  const immune = trace({ invincible: true });
  assert.equal(immune.a.invincible, true);
  assert.deepEqual(immune.heals, []);
});
test('群疗整数恢复不足一点时至少恢复一点', () => {
  assert.deepEqual(trace({ rate: .0001 }).heals.map(e => [e.wolf, e.recovery]), [[0, 1]]);
});
test('护盾使用相同严格体宽范围，并按最低生命比例选择', () => {
  const { edge } = trace({ kind: 'shield' });
  const inside = trace({ kind: 'shield', range: edge+1 });
  assert.equal(inside.a.shield, .8);
  assert.equal(inside.b.shield, 0);
  const boundary = trace({ kind: 'shield', range: edge });
  assert.equal(boundary.a.shield, 0);
  assert.equal(boundary.b.shield, .8);
});
test('护盾不选无敌或已有盾的狼，隐身不影响目标资格', () => {
  const immune = trace({ kind: 'shield', invincible: true });
  assert.equal(immune.a.invincible, true);
  assert.equal(immune.a.shield, 0);
  assert.equal(immune.b.shield, .8);
  const hidden = trace({ kind: 'shield', invisible: true });
  assert.equal(hidden.a.shield, .8);
  const shielded = trace({ kind: 'shield', targetShield: true });
  assert.equal(shielded.a.shield, .5);
  assert.equal(shielded.b.shield, .8);
});
test('零范围护盾直接保护施法者', () => {
  const { a, b } = trace({ kind: 'shield', range: 0 });
  assert.equal(a.shield, 0);
  assert.equal(b.shield, .8);
});

test('群疗、护盾共用原版列表资格、体宽边界及整数恢复规则', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (className, name) => inspect(raw, className, name);
  const expectInstruction = (result, offset, op, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op, args });
  const cure = method('Monster', 'castCure');
  expectInstruction(cure, 115, 'callproperty', 'cureRange', 0);
  expectInstruction(cure, 123, 'getproperty', 'MIN_VALUE');
  expectInstruction(cure, 126, 'pushtrue');
  expectInstruction(cure, 127, 'callproperty', 'getMonsterList', 4);
  expectInstruction(cure, 179, 'getproperty', 'hpMax');
  expectInstruction(cure, 182, 'callproperty', 'cureRate', 0);
  expectInstruction(cure, 187, 'callproperty', 'cure', 1);
  const recovery = method('Monster', 'cure');
  assert.deepEqual(recovery.signature.parameters, ['int']);
  expectInstruction(recovery, 30, 'ifnle', 35);
  expectInstruction(recovery, 41, 'ifnle', 49);
  expectInstruction(recovery, 45, 'pushbyte', 1);
  expectInstruction(recovery, 66, 'callproperty', 'min', 2);
  const shield = method('Monster', 'castShield');
  expectInstruction(shield, 106, 'ifnle', 121);
  expectInstruction(shield, 117, 'jump', 318);
  expectInstruction(shield, 166, 'getproperty', 'MIN_VALUE');
  expectInstruction(shield, 169, 'pushtrue');
  expectInstruction(shield, 170, 'callproperty', 'getMonsterList', 4);
  expectInstruction(shield, 231, 'callproperty', 'hasStatus', 1);
  expectInstruction(shield, 279, 'ifnlt', 291);
  expectInstruction(shield, 310, 'ifne', 318);
  const list = method('Wave', 'getMonsterList');
  expectInstruction(list, 134, 'callproperty', 'isInvincible', 1);
  expectInstruction(list, 157, 'ifeq', 185);
  expectInstruction(list, 197, 'callproperty', 'isInternally', 2);
  const inside = method('Monster', 'isInternally');
  expectInstruction(inside, 367, 'callproperty', 'distance', 1);
  expectInstruction(inside, 380, 'ifnlt', 408);
  const immune = method('Monster', 'isInvincible');
  expectInstruction(immune, 32, 'getlocal0');
  expectInstruction(immune, 33, 'getproperty', 'isTeleporting');
  expectInstruction(immune, 62, 'callproperty', 'isInvincible', 2);
  expectInstruction(immune, 90, 'callproperty', 'hasStatus', 1);
  expectInstruction(immune, 102, 'iffalse', 108);
  expectInstruction(immune, 106, 'pushfalse');
});
