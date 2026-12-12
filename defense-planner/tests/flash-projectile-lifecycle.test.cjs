'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B = globalThis.Battle;

function trace(overrides, { killer = false, config = {}, secondWolf = false } = {}) {
  const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 11 }, () => Array(23).fill(10))];
  const cells = killer
    ? { B2: { type: 'sandanta', level: 1 }, C2: { type: 'shaota', level: 1 } }
    : { B2: { type: 'paota', level: 1 } };
  const plan = B.prepare({ width: 23, height: 12, terrain, cells });
  Object.assign(plan.roster[0], { x: 0, y: 10, range: 40, height: .75, speed: .1,
    arc: -.01, guide: null, projectileRadius: -100, damage: 1, cooldown: 10000,
    groundRate: 1, airRate: 1, ...overrides });
  if (killer) Object.assign(plan.roster[1], { x: 0, y: 1, range: 6, flash: true,
    damage: 100000, groundRate: 1, airRate: 1, cooldown: 10000 });
  const events = [], order = killer || secondWolf ? ['dahuil', 'dahuil'] : ['dahuil'];
  const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 25, ...config };
  const result = B.simulate(plan, order, { ...settings, traceProjectiles: true, onEvent: event => events.push(event) });
  assert.deepEqual(B.simulate(plan, order, settings), result);
  assert.equal(result.pending, 0);
  return { events, result, states: events.filter(event => event.type === 'projectile-state') };
}
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test('正射程普通弹在第 50 帧后仍参与飞行直至自然落地', () => {
  const { events, states } = trace({ cannon: false, arc: -.003, height: .8, speed: .15 });
  assert.equal(states[49].age, 50);
  assert.ok(states[50].z > 0);
  assert.equal(states[50].active, true);
  close(states[50].vz - states[49].vz, -.003);
  assert.equal(states.at(-1).age, 70);
  assert.equal(states.at(-1).z, 0);
  assert.equal(events.find(event => event.type === 'impact').age, 70);
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('初始向上速度限幅、高度封顶 5 格并清除向上速度', () => {
  const { states } = trace({ y: 11, speed: .05 });
  close(states[0].vz, .5 - .01);
  const top = states.findIndex(event => event.z === 5);
  assert.ok(top >= 0);
  assert.equal(states[top].vz, 0);
  close(states[top + 1].vz, -.01);
  close(states[top + 1].z, 4.99);
  assert.ok(states.every(event => event.z >= 0 && event.z <= 5));
  assert.equal(states.at(-1).z, 0);
});

test('导引弹目标死亡后禁用直接碰撞，仍飞行且第 51 帧开始附加下坠', () => {
  const { events, states, result } = trace({ cannon: false, arc: -.003, guide: [.25, 0, 1], height: .8 },
    { killer: true });
  assert.equal(result.defeated, 1);
  assert.ok(states.every(event => !event.active));
  close(states[50].vz - states[49].vz, -.010);
  close(states[51].vz - states[50].vz, -.010);
  assert.equal(states.at(-1).age, 59);
  assert.equal(states.at(-1).z, 0);
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('显式炮弹旧寿命参数只作为诊断覆盖，不再默认截断', () => {
  const { states, events } = trace({}, { config: { cannonLifetime: 20 } });
  assert.equal(states.at(-1).age, 20);
  assert.ok(states.at(-1).z > 0);
  assert.equal(events.find(event => event.type === 'projectile-expired').age, 20);
  assert.ok(!events.some(event => event.type === 'impact'));
});

test('已失活的导引弹即使有其他狼进入碰撞半径也不直接命中', () => {
  const { events, states, result } = trace({ cannon: false, arc: -.003, guide: [.25, 0, 1],
    height: .8, projectileRadius: 100 }, { killer: true });
  const second = events.find(event => event.type === 'spawn' && event.wolf === 1);
  assert.ok(states.some(event => event.frame >= second.frame && event.z > 0 && !event.active));
  assert.ok(!events.some(event => event.type === 'damage' && event.tower === 'B2'));
  assert.equal(result.leaks, 1);
});

test('失活导引炮弹落地仍先执行溅射', () => {
  const { events, states } = trace({ cannon: true, arc: -.003, guide: [.25, 0, 1],
    height: .8, projectileRadius: 100, splashRadius: 100, splashMultiplier: 1 }, { killer: true });
  const impact = events.find(event => event.type === 'impact' && event.tower === 'B2');
  assert.equal(states.at(-1).active, false);
  assert.equal(states.at(-1).z, 0);
  assert.equal(impact.wolf, undefined);
  assert.ok(events.some(event => event.type === 'damage' && event.tower === 'B2'
    && event.source === 'splash' && event.wolf === 1 && event.frame === impact.frame));
});
