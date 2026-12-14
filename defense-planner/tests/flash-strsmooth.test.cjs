'use strict';
const Battle = require('../src/simulation/battle.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = Battle;

// Test-only attack/terrain overrides isolate one hit. Use the real dio data;
// the hard-skin variant injects the unused original skill into a wolf fixture.
function trace(id, effects, smooth) {
  const data = B.wolves[id], previous = data.strsmooth;
  if (smooth) data.strsmooth = smooth;
  try {
    const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 11 }, () => Array(23).fill(10))];
    const plan = B.prepare({ width: 23, height: 12, terrain, cells: { B2: { type: 'shaota', level: 1 } } });
    Object.assign(plan.roster[0], {
      x: 0, y: 1, range: 6, flash: false, lightning: false, damage: 100,
      cooldown: 10000, groundRate: 1, airRate: 1, critChance: 0, critBonus: 0, critEffect: 1,
      firePower: 0, frostPower: 0, poison: 0, poisonTime: 300,
      arc: -.01, speed: .1, height: .75, projectileRadius: 1, guide: null, ...effects,
    });
    const settings = { baseLevel: 1, score: 0, difficulty: 1000, spacing: 5, combatSeed: 1 };
    const events = [];
    const result = B.simulate(plan, [id], { ...settings, onEvent: event => events.push(event) });
    assert.deepEqual(result, B.simulate(plan, [id], settings));
    assert.equal(result.pending, 0);
    assert.equal(events.filter(e => e.type === 'fire').length, 1);
    const hits = events.filter(e => e.type === 'damage' && e.wolf === 0);
    assert.equal(hits.filter(e => e.source === 'direct').length, 1);
    return hits;
  } finally {
    if (smooth) {
      if (previous === undefined) delete data.strsmooth;
      else data.strsmooth = previous;
    }
  }
}
const direct = (id, effects, smooth) => trace(id, effects, smooth).find(e => e.source === 'direct').damage;

test('迪奥的原始 STRSMOOTH 配置进入生成数据，不再属于未建模技能', () => {
  assert.deepEqual(B.wolves.dio.strsmooth, [.99, 250000]);
  assert.equal(B.wolves.dio.light, 101);
  assert.ok(!B.wolves.dio.otherSkills.includes('Invincible_Z1'));
  assert.equal(B.wolves.dahuil.strsmooth, undefined);
});
test('无敌是每次命中减伤99%，而非免疫：最低实际伤害仍为1', () => {
  assert.equal(direct('dio', { damage: 100 }), 1);
  assert.equal(direct('dio', { damage: 1 }), 1);
  assert.equal(direct('dio', { damage: .5 }), 1);
});
test('光弱点先参与伤害，减伤不能超出250000配置上限', () => {
  assert.equal(direct('dio', { flash: true, damage: 100 }), 101);
  assert.equal(direct('dio', { flash: true, damage: 3000 }), 53000);
});
test('暴击取整在 STRSMOOTH 之前，普通狼伤害不变', () => {
  assert.equal(direct('dio', { damage: 100, critChance: 1, critBonus: 1 }), 2);
  assert.equal(direct('dahuil', { damage: 100, critChance: 1, critBonus: 1 }), 200);
});
test('硬化皮肤使用70%和2000上限；非正上限跳过减伤分支', () => {
  assert.equal(direct('dahuil', { damage: 100 }, [.7, 2000]), 30);
  assert.equal(direct('dahuil', { damage: 10000 }, [.7, 2000]), 8000);
  assert.equal(direct('dahuil', { damage: 100 }, [.7, 0]), 100);
});
test('燃烧和毒伤不经过本次 Monster.hit 特殊减伤分支', () => {
  const hits = trace('dio', { firePower: 24, poison: .2 });
  assert.deepEqual(hits.slice(0, 6).map(e => [e.frame, e.source, e.damage]),
    [[0, 'direct', 1], [10, 'burn', 4], [25, 'poison', 20],
      [35, 'burn', 3], [50, 'poison', 20], [60, 'burn', 2]]);
});
test('原版 STRSMOOTH 的比例、上限初始化及伤害减免顺序', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (cls, name) => inspect(raw, cls, name);
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  const resist = method('ResistanceSkill', 'getResist');
  op(resist, 33, 'pushbyte', 0);
  op(resist, 35, 'callproperty', 'getLevelParam', 2);
  const cap = method('ResistanceSkill', 'getMaxHP');
  op(cap, 33, 'pushbyte', 1);
  op(cap, 35, 'callproperty', 'getLevelParam', 2);
  const init = method('Monster', 'initMonster');
  op(init, 268, 'getproperty', 'KIND_RESIST_STRSMOOTH');
  op(init, 290, 'getproperty', 'KIND_RESIST_STRSMOOTH');
  op(init, 302, 'callproperty', 'getMaxHP', 0);
  op(init, 306, 'setproperty', 'maxHP');
  const hit = method('Monster', 'hit');
  op(hit, 530, 'convert_i');
  op(hit, 710, 'getproperty', 'KIND_RESIST_STRSMOOTH');
  op(hit, 742, 'getproperty', 'maxHP');
  op(hit, 747, 'ifngt', 883);
  op(hit, 762, 'callproperty', 'getResist', 0);
  op(hit, 766, 'multiply');
  op(hit, 767, 'callproperty', 'floor', 1);
  op(hit, 779, 'pushbyte', 1);
  op(hit, 781, 'lessthan');
  op(hit, 786, 'pushbyte', 1);
  op(hit, 806, 'getproperty', 'maxHP');
  op(hit, 809, 'greaterthan');
  op(hit, 816, 'getproperty', 'maxHP');
  op(hit, 837, 'subtract');
  op(hit, 838, 'convert_i');
  op(hit, 893, 'getproperty', 'STATUS_LINKS_2');
  op(hit, 1252, 'callproperty', 'injured', 1);
  const injured = method('Monster', 'injured');
  op(injured, 34, 'ifnle', 42);
  op(injured, 38, 'pushbyte', 1);
  const tower = method('Tower', 'fire');
  op(tower, 386, 'callproperty', 'hit', 3);
  const bullet = method('Bullet', 'hitMonster');
  op(bullet, 77, 'callproperty', 'hit', 3);
  const trap = method('Trap', 'attackEffect');
  op(trap, 186, 'callproperty', 'injured', 1);
  op(trap, 305, 'callproperty', 'injured', 1);
});
