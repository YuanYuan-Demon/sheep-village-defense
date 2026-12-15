'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

// Real wolf species with deterministic event-skill fixtures; override only
// schedule/range to isolate the selection and settlement, not real balance.
function trace({ range = 3000, damage = 10, order = ['dahuil', 'yemanl_A'],
  otherChance = 0, invincible = false, hidden = false, smooth } = {}) {
  const ids = ['yemanl_A', 'sdsl_B', 'dahuil'];
  const saved = ids.map(id => B.wolves[id].events);
  const previousSmooth = B.wolves.dahuil.strsmooth;
  try {
    if (smooth) B.wolves.dahuil.strsmooth = smooth;
    const skill = { kind: 'links', warmup: 0, cooldown: 100, chance: 1, health: [1, 2, 3, 4],
      duration: 14, params: [range, .4] };
    B.wolves.yemanl_A.events = [skill];
    B.wolves.sdsl_B.events = [{ ...skill, chance: otherChance }];
    if (hidden) B.wolves.dahuil.events = [{ kind: 'invisible', warmup: 0, cooldown: 100, chance: 1,
      health: [1, 2, 3, 4], duration: 14, params: [] }];
    const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 11 }, () => Array(23).fill(10))];
    if (invincible) terrain[0][2] = 21;
    const plan = B.prepare({ width: 23, height: 12, terrain, cells: { B2: { type: 'shaota', level: 1 } } });
    Object.assign(plan.roster[0], { x: 2.4, y: 1, range: 6, flash: false, lightning: false, damage,
      cooldown: 10000, groundRate: 1, airRate: 1, critChance: 0, firePower: 0, frostPower: 0, poison: 0,
      arc: -.01, speed: .1, height: .75, projectileRadius: 1, guide: null });
    const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 100,
      phase: order.length === 3 ? 210 : 110, combatSeed: 1 };
    const events = [];
    const result = B.simulate(plan, order, { ...settings, traceInterval: 1, onEvent: e => events.push(e) });
    assert.deepEqual(result, B.simulate(plan, order, settings));
    assert.equal(result.pending, 0);
    assert.equal(events.filter(e => e.type === 'fire').length, 1);
    return { events, links: events.filter(e => e.type === 'link'),
      hits: events.filter(e => e.type === 'damage').map(e => [e.frame, e.wolf, e.source, e.damage]) };
  } finally {
    if (previousSmooth === undefined) delete B.wolves.dahuil.strsmooth;
    else B.wolves.dahuil.strsmooth = previousSmooth;
    ids.forEach((id, i) => {
      if (saved[i] === undefined) delete B.wolves[id].events;
      else B.wolves[id].events = saved[i];
    });
  }
}

test('灵魂链接范围使用目标体宽校正和严格整数上界', () => {
  const { links, events } = trace({ range: 1869 });
  const states = events.filter(e => e.type === 'state' && e.frame === 103);
  assert.equal(states.length, 2);
  assert.equal(Math.trunc(Math.trunc(Math.hypot(states[0].x - states[1].x, states[0].y - states[1].y) * 1000)
    - B.wolves.dahuil.width / 3), 1868);
  assert.deepEqual(links, [{ frame: 103, type: 'link', wolf: 0, caster: 1, until: 1853 }]);
  assert.deepEqual(trace({ range: 1868 }).links, []);
});
test('拥有链接技能的狼不是被链接目标，已有链接不重复覆盖', () => {
  const order = ['dahuil', 'sdsl_B', 'yemanl_A'];
  const initial = trace({ order, range: 6000, otherChance: 0 });
  assert.deepEqual(initial.links.map(e => [e.frame, e.wolf, e.caster]), [[203, 0, 2]]);
  const both = trace({ order, range: 6000, otherChance: 1 });
  assert.deepEqual(both.links.map(e => [e.frame, e.wolf, e.caster]), [[103, 0, 1]]);
});
test('无敌地块上的狼不被链接；隐藏狼仍然可被链接', () => {
  const terrain = trace({ invincible: true });
  assert.ok(terrain.events.some(e => e.type === 'state' && e.frame === 103 && e.wolf === 0 && e.invincible));
  assert.deepEqual(terrain.links, []);
  const hidden = trace({ hidden: true });
  assert.ok(hidden.events.some(e => e.type === 'state' && e.frame === 103 && e.wolf === 0 && e.invisibleUntil > 103));
  assert.deepEqual(hidden.links.map(e => [e.frame, e.wolf, e.caster]), [[103, 0, 1]]);
});
test('承伤狼先扣血，被攻击狼后扣血，常规伤害分摊保持比例', () => {
  assert.deepEqual(trace().hits, [[125, 1, 'soul-link', 4], [125, 0, 'direct', 6]]);
});
test('零或一点整数伤害时两只狼仍分别执行 injured 最低伤害1', () => {
  for (const damage of [.5, 1]) {
    assert.deepEqual(trace({ damage }).hits, [[125, 1, 'soul-link', 1], [125, 0, 'direct', 1]]);
  }
});
test('承伤狼在同次分摊死亡后，本次被攻击狼的剩余伤害仍结算', () => {
  const { events, hits } = trace({ damage: 100000 });
  assert.deepEqual(hits, [[125, 1, 'soul-link', 40000], [125, 0, 'direct', 60000]]);
  assert.deepEqual(events.filter(e => e.frame === 125 && ['damage', 'defeat'].includes(e.type))
    .map(e => [e.type, e.wolf]), [['damage', 1], ['defeat', 1], ['damage', 0], ['defeat', 0]]);
});
test('组合回归：特殊减伤先于灵魂链接，最低伤害在两次 injured 中各自应用', () => {
  assert.deepEqual(trace({ damage: 100, smooth: [.7, 2000] }).hits,
    [[125, 1, 'soul-link', 12], [125, 0, 'direct', 18]]);
  assert.deepEqual(trace({ damage: 1, smooth: [.99, 250000] }).hits,
    [[125, 1, 'soul-link', 1], [125, 0, 'direct', 1]]);
});
test('原版灵魂链接技能选取、分摊顺序与状态清理字节码', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (cls, name) => inspect(raw, cls, name);
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  op(method('LinksSkill', 'range'), 33, 'pushbyte', 5);
  op(method('LinksSkill', 'shieldRate'), 33, 'pushbyte', 6);
  const event = method('Monster', 'eventSkill');
  op(event, 3443, 'getproperty', 'STATUS_LINKS');
  op(event, 3452, 'pushbyte', 5);
  op(event, 3500, 'callproperty', 'range', 0);
  op(event, 3508, 'getproperty', 'MIN_VALUE');
  op(event, 3511, 'pushtrue');
  op(event, 3512, 'callproperty', 'getMonsterList', 4);
  op(event, 3532, 'getproperty', 'STATUS_LINKS_2');
  op(event, 3611, 'getproperty', 'KIND_LINKS');
  op(event, 3616, 'pushnull');
  op(event, 3617, 'equals');
  op(event, 3634, 'getproperty', 'STATUS_LINKS_2');
  op(event, 3637, 'callproperty', 'hasStatus', 1);
  op(event, 3641, 'not');
  const hit = method('Monster', 'hit');
  op(hit, 893, 'getproperty', 'STATUS_LINKS_2');
  op(hit, 917, 'getproperty', 'KIND_LINKS');
  op(hit, 922, 'pushnull');
  op(hit, 923, 'equals');
  op(hit, 1061, 'getproperty', 'statusValue');
  op(hit, 1065, 'callproperty', 'floor', 1);
  op(hit, 1079, 'lessthan');
  op(hit, 1084, 'pushbyte', 1);
  op(hit, 1104, 'subtract');
  op(hit, 1120, 'getproperty', 'mTank');
  op(hit, 1134, 'callproperty', 'injured', 1);
  op(hit, 1252, 'callproperty', 'injured', 1);
  const decay = method('BaseUnit', 'statusDecay');
  op(decay, 1173, 'getproperty', 'mTank');
  op(decay, 1185, 'getproperty', 'hp');
  op(decay, 1190, 'ifnle', 1203);
  op(decay, 1201, 'setproperty', 'statusTime');
});
