'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

// One controlled hit at the requested phase on a long, straight lane.
function trace(id, effects, phase = 0) {
  const terrain = [
    [31, ...Array(11).fill(10), 32],
    Array(13).fill(10),
    Array(13).fill(20),
  ];
  const board = { width: 13, height: 3, terrain, cells: { B2: { type: 'shaota', level: 1 } } };
  const plan = B.prepare(board);
  Object.assign(plan.roster[0], {
    x: 0, y: 1, range: 6, flash: true, damage: 10, cooldown: 10000,
    groundRate: 1, airRate: 1, firePower: 0, frostPower: 0, poison: 0, poisonTime: 300,
    ...effects,
  });
  const events = [];
  const result = B.simulate(plan, [id], { baseLevel: 1, score: 0, difficulty: 1, spacing: 5, phase,
    traceInterval: 1,
    onEvent: event => events.push(event) });
  assert.equal(events.filter(event => event.type === 'fire').length, 1);
  assert.equal(result.pending, 0);
  return events;
}
const ticks = (events, source) => events.filter(event => event.type === 'damage' && event.source === source);

test('盗墓老大隐身前中的毒和燃烧继续结算，毒伤到期同帧先扣血再移除', () => {
  const events = trace('daomu1', { poison: .2, poisonTime: 50, firePower: 64 }, 20);
  const hide = events.find(e => e.type === 'cast' && e.skill === 'invisible');
  assert.deepEqual([hide.frame, hide.invisibleUntil], [53, 200]);
  assert.deepEqual(ticks(events, 'direct').map(e => e.frame), [20]);
  assert.deepEqual(ticks(events, 'poison').map(e => [e.frame, e.damage]), [[25, 2], [50, 2], [75, 2]]);
  assert.equal(ticks(events, 'burn').find(e => e.frame === 60).damage, 9);
  const poison = frame => events.find(e => e.type === 'state' && e.frame === frame).poison;
  assert.deepEqual(poison(74), [{ damage: 2, until: 75 }]);
  assert.deepEqual(poison(75), []);
});

test('不同命中相位沿用全局衰减时钟和 Number 减法，四秒毒在末帧仍生效', () => {
  for (const [duration, phase, end, lastTick] of [
    [50, 0, 55, 50], [50, 19, 70, 50], [50, 21, 75, 75],
    [100, 0, 100, 100], [100, 4, 100, 100], [300, 0, 305, 300],
  ]) {
    const events = trace('daomu1', { poison: .2, poisonTime: duration }, phase);
    assert.deepEqual(ticks(events, 'poison').map(e => e.frame),
      Array.from({ length: lastTick / 25 }, (_, i) => (i + 1) * 25));
    const state = frame => events.find(e => e.type === 'state' && e.frame === frame);
    assert.deepEqual(state(end - 1).poison, [{ damage: 2, until: end }]);
    assert.deepEqual(state(end).poison, []);
  }
});

test('燃烧先乘抗火倍率再向下取整：欧若狼 24 灼烧值在第 10 帧扣 4 血', () => {
  assert.equal(B.wolves.huangjinl.fire, .95);
  const hits = ticks(trace('huangjinl', { firePower: 24 }), 'burn');
  assert.deepEqual(hits.slice(0, 2).map(({ frame, damage }) => [frame, damage]), [[10, 4], [35, 3]]);
});

test('弱火倍率同样在取整前参与：大灰狼首次燃烧扣 6 血', () => {
  assert.equal(B.wolves.dahuil.fire, 1.32);
  const hits = ticks(trace('dahuil', { firePower: 24 }), 'burn');
  assert.deepEqual(hits.slice(0, 2).map(({ frame, damage }) => [frame, damage]), [[10, 6], [35, 4]]);
});

test('正值但不足 1 的燃烧伤害不扣血，免火也不扣血', () => {
  assert.equal(B.wolves.shanzeil.fire, .36);
  assert.deepEqual(ticks(trace('shanzeil', { firePower: 5 }), 'burn'), []);
  assert.equal(B.wolves.hyy.fire, 0);
  assert.deepEqual(ticks(trace('hyy', { firePower: 24 }), 'burn'), []);
});

test('不足 1 的毒伤不扣血；达到 1 后正常扣血并沿用现有周期', () => {
  assert.equal(B.wolves.abl.poison, .98);
  assert.deepEqual(ticks(trace('abl', { poison: .1 }), 'poison'), []);
  const hits = ticks(trace('abl', { poison: .2 }), 'poison');
  assert.deepEqual(hits.slice(0, 3).map(({ frame, damage }) => [frame, damage]), [[25, 1], [50, 1], [75, 1]]);
});

test('持续伤害不改变直接命中的最低伤害规则', () => {
  const events = trace('abl', { damage: .5 });
  assert.deepEqual(ticks(events, 'direct').map(({ damage }) => damage), [1]);
});
