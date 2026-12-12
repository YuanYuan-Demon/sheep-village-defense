'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = globalThis.Battle;

function trace(type, tower, { order = ['dahuil'], killer = false, cannonLifetime } = {}) {
  const terrain = [[31, ...Array(29).fill(10), 32], Array(31).fill(10), Array(31).fill(20)];
  const cells = { B2: { type, level: 1 } };
  if (killer) cells.C2 = { type: 'shaota', level: 1 };
  const plan = B.prepare({ width: 31, height: 3, terrain, cells });
  Object.assign(plan.roster[0], { x: 3, y: 1, range: 30, damage: 1, cooldown: 10000,
    airRate: 1, groundRate: 1, projectileRadius: 0, ...tower });
  if (killer) Object.assign(plan.roster[1], { x: 0, y: 0, range: 1, flash: true,
    damage: 10000, cooldown: 10000, airRate: 1, groundRate: 1 });
  const events = [];
  const config = { baseLevel: 1, score: 0, difficulty: 1, spacing: 4, cannonLifetime };
  const result = B.simulate(plan, order, { ...config, onEvent: event => events.push(event) });
  assert.deepEqual(result, B.simulate(plan, order, config));
  assert.equal(result.pending, 0);
  return { events, result };
}
const impacts = events => events.filter(event => event.type === 'impact' && event.tower === 'B2');

test('正射程普通弹超过 50 帧仍可飞行，落地帧不先执行水平移动', () => {
  const { events } = trace('shaota', { speed: .045, arc: -.001, height: .6 });
  const [impact] = impacts(events);
  assert.deepEqual([impact.frame, impact.age, impact.wolf], [78, 79, undefined]);
  // First horizontal offset is .35; only the previous 78 flight steps move.
  const fromTower = Math.hypot(impact.x - 3, impact.y - 1);
  assert.ok(Math.abs(fromTower - (.35 + 78 * .045)) < 1e-10);
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('炮弹初始垂直速度和最大高度受限，超上界清零垂直速度后自然落地', () => {
  const { events } = trace('paota', { speed: .025, arc: -.01, height: .75 });
  const [impact] = impacts(events);
  assert.deepEqual([impact.frame, impact.age, impact.wolf], [41, 42, undefined]);
  assert.ok(Math.abs(Math.hypot(impact.x - 3, impact.y - 1) - 41 * .025) < 1e-10);
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('导引弹在超过 50 帧后仍能命中，按自身 guideRatio 修正高度', () => {
  const { events } = trace('sandanta', { speed: .025, arc: -.001, height: .8, guide: [.25, 0, 0] });
  const [impact] = impacts(events);
  assert.deepEqual([impact.frame, impact.age, impact.wolf], [63, 64, 0]);
  assert.ok(events.some(event => event.type === 'damage' && event.tower === 'B2' && event.frame === 63));
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('导引目标同帧死亡时弹丸失去直接碰撞资格，不误伤后续狼', () => {
  const { events, result } = trace('sandanta', { speed: .045, arc: -.001, height: .8, guide: [.25, 0, 0] },
    { order: ['dahuil', 'dahuil'], killer: true });
  const inactive = events.filter(event => event.type === 'projectile-inactive');
  assert.deepEqual(inactive.map(({ frame, tower, wolf, age }) => [frame, tower, wolf, age]), [[0, 'B2', 0, 1]]);
  assert.ok(!events.some(event => event.type === 'damage' && event.tower === 'B2'));
  assert.deepEqual([result.defeated, result.leaks, result.pending], [1, 1, 0]);
});

test('显式指定旧炮弹寿命只作为诊断覆盖，默认不强制删除', () => {
  const tower = { speed: .025, arc: -.01, height: .75 };
  const { events } = trace('paota', tower, { cannonLifetime: 10 });
  assert.equal(impacts(events).length, 0);
  assert.deepEqual(events.filter(event => event.type === 'projectile-expired').map(e => [e.frame, e.age]), [[9, 10]]);
});
