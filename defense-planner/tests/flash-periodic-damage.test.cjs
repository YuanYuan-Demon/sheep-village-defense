'use strict';
const Battle = require('../src/simulation/battle.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = Battle;

// One controlled hit at frame zero; use real wolf resistances and a long,
// straight lane so no exit, skill or subsequent attack can affect the first tick.
function trace(id, effects) {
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
  const result = B.simulate(plan, [id], { baseLevel: 1, score: 0, difficulty: 1, spacing: 5,
    onEvent: event => events.push(event) });
  assert.equal(events.filter(event => event.type === 'fire').length, 1);
  assert.equal(result.pending, 0);
  return events;
}
const ticks = (events, source) => events.filter(event => event.type === 'damage' && event.source === source);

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
