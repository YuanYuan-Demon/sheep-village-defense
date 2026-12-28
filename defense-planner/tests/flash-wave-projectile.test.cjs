'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

function trace({ wall = false, order = ['dahuil'], overrides = {}, phase = 0, routeStart = 1 } = {}) {
  const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 3 }, () => Array(23).fill(10))];
  const cells = { A2: { type: 'bodongta', level: 1 } };
  if (wall) cells.C2 = { type: 'wall' };
  const plan = B.prepare({ width: 23, height: 4, terrain, cells });
  // Controlled static trajectory, with a turn away from the wall when present.
  const route = wall
    ? [[1, 1], [1, 0], ...Array.from({ length: 21 }, (_, i) => [i + 2, 0])]
    : Array.from({ length: 23 - routeStart }, (_, i) => [i + routeStart, 1]);
  plan.routes = { ground: order.map(() => route), air: order.map(() => route) };
  Object.assign(plan.roster[0], { damage: 1, cooldown: 10000, ...overrides });
  const events = [];
  const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 25, entranceRule: 0, phase };
  const result = B.simulate(plan, order, { ...settings, traceProjectiles: true, onEvent: e => events.push(e) });
  assert.deepEqual(B.simulate(plan, order, settings), result);
  assert.equal(result.pending, 0);
  return { events, states: events.filter(e => e.type === 'projectile-state'),
    hits: events.filter(e => e.type === 'impact' && e.wolf !== undefined) };
}

test('波动弹从塔心开始，先移动，再于超过射程的下一帧清理', () => {
  const { events, states } = trace();
  assert.equal(states[0].x, .21);
  assert.equal(states[0].y, 1);
  assert.equal(states[0].age, 1);
  assert.equal(states.at(-2).x, 5.67);
  assert.equal(states.at(-2).age, 27);
  assert.equal(states.at(-1).x, 5.67);
  assert.equal(states.at(-1).age, 28);
  assert.equal(states.at(-1).active, false);
  assert.equal(events.find(e => e.type === 'projectile-expired').age, 28);
});

test('距离刚好等于射程减半格时仍移动，下一帧清理', () => {
  const { states } = trace({ overrides: { speed: .5 } });
  assert.equal(states[10].x, 5.5);
  assert.equal(states[11].x, 6);
  assert.equal(states[12].x, 6);
  assert.equal(states[12].active, false);
});

test('进入阻挡格的当帧仍检测碰撞，下一帧在当前位置清理', () => {
  const { states, events } = trace({ wall: true });
  assert.equal(states.at(-2).x, 1.68);
  assert.equal(states.at(-2).active, true);
  assert.equal(states.at(-1).x, 1.68);
  assert.equal(states.at(-1).age, 9);
  assert.equal(events.find(e => e.type === 'projectile-expired').age, 9);
});

test('同位置两只狼按枚举顺序逐帧命中，同一弹不重复命中', () => {
  const { hits } = trace({ order: ['dahuil', 'dahuil'] });
  assert.deepEqual(hits.map(e => e.wolf), [0, 1]);
  assert.equal(hits[1].frame, hits[0].frame + 1);
  assert.equal(hits[0].projectile, hits[1].projectile);
});

test('命中数量达到贯穿上限时立即结束弹丸', () => {
  const { hits, states } = trace({ order: ['dahuil', 'dahuil'], overrides: { pierceHits: 1 } });
  assert.deepEqual(hits.map(e => e.wolf), [0]);
  assert.equal(states.at(-1).age, hits[0].age);
});

test('负射程命中不按弹丸高度过滤地面狼', () => {
  const { hits } = trace({ overrides: { height: 2 } });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].wolf, 0);
});

test('波动弹使用新位置的距离而不是上帧至本帧的扫掠线段', () => {
  const { hits } = trace({ overrides: { speed: 2, projectileRadius: .1 } });
  assert.deepEqual(hits, []);
});

function traceSpecialWolf(id, descending) {
  const wolf = B.wolves[id], saved = { ...wolf };
  try {
    Object.assign(wolf, { events: [], speed: 10 });
    // The real 7–9 ring around J1 includes B2, directly east of the tower.
    const terrain = [[31, ...Array(8).fill(10), 32],
      ...Array.from({ length: 3 }, () => Array(10).fill(10))];
    const plan = B.prepare({ width: 10, height: 4, terrain,
      cells: { A2: { type: 'bodongta', level: 1 } } });
    if (!descending) plan.routes.air = [Array.from({ length: 9 }, (_, i) => [i + 1, 1])];
    Object.assign(plan.roster[0], { damage: 1, cooldown: 10000 });
    const settings = { baseLevel: 1, score: 0, difficulty: 1, spacing: 25, entranceRule: 0, traceInterval: 1, combatSeed: 0x367a8eb5 };
    const events = [];
    const result = B.simulate(plan, [id], { ...settings, traceProjectiles: true, onEvent: e => events.push(e) });
    assert.deepEqual(B.simulate(plan, [id], settings), result);
    assert.equal(result.pending, 0);
    return { events, result };
  } finally {
    for (const key of Object.keys(wolf)) if (!Object.hasOwn(saved, key)) delete wolf[key];
    Object.assign(wolf, saved);
  }
}

test('空降下降中的狼仍是地面目标，波动弹不能用 airborne 排除', () => {
  const { events } = traceSpecialWolf('sujiangl', true);
  const spawn = events.find(e => e.type === 'spawn' && e.id === 'sujiangl');
  assert.equal(spawn.airborne, true);
  assert.equal(spawn.bottom, 2);
  assert.deepEqual([spawn.x,spawn.y],[1,1]);
  const impact = events.find(e => e.type === 'impact' && e.wolf === 0);
  assert.ok(impact, 'descending ground wolf should be hit by the wave projectile');
  assert.ok(events.some(e => e.type === 'damage' && e.wolf === 0 && e.frame === impact.frame),
    'a descending ground wolf must receive ground-rate damage');
  const state = events.find(e => e.type === 'state' && e.wolf === 0 && e.frame === impact.frame);
  assert.equal(state.airborne, true, 'the wolf must still be descending when hit');
});

test('真正飞行的狼不属于波动塔地面索敌与命中目标', () => {
  const { events } = traceSpecialWolf('amstl', false);
  const spawn = events.find(e => e.type === 'spawn' && e.id === 'amstl');
  assert.equal(spawn.airborne, true);
  assert.equal(events.some(e => e.type === 'fire'), false);
  assert.equal(events.some(e => e.type === 'impact' && e.wolf === 0), false);
});
