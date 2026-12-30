'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;
const unlimited = 2147483647 / 1000;

function trace(overrides, { killer = false, config = {}, magic = false } = {}) {
  const terrain = [[31, ...Array(21).fill(10), 32], ...Array.from({ length: 11 }, () => Array(23).fill(10))];
  const cells = killer
    ? { B2: { type: 'sandanta', level: 1 }, C2: { type: 'shaota', level: 1 } }
    : { B2: magic ? { type: 'xiangqianta', level: 1, gem: 'hong1' } : { type: 'paota', level: 1 } };
  const plan = B.prepare({ width: 23, height: 12, terrain, cells });
  Object.assign(plan.roster[0], { x: 0, y: 10, range: 40, height: .75, speed: .1,
    arc: -.01, guide: null, projectileRadius: -100, damage: 1, cooldown: 10000,
    groundRate: 1, airRate: 1, ...overrides });
  if (killer) Object.assign(plan.roster[1], { x: 0, y: 1, range: 6, flash: true,
    damage: 100000, groundRate: 1, airRate: 1, cooldown: 10000 });
  const events = [], order = killer ? ['dahuil', 'dahuil'] : ['dahuil'];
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
  assert.equal(states.at(-1).age, 69);
  assert.equal(states.at(-1).z, 0);
  assert.equal(events.find(event => event.type === 'impact').age, 69);
  assert.ok(!events.some(event => event.type === 'projectile-expired'));
});

test('落地帧先结算落点，普通弹和炮弹都不再水平移动', () => {
  for (const [cannon, speed, arc, height, origin, delta, age] of [
    [false, .045, -.001, .6, [2667, 889], [-42, -14], 77],
    [true, .025, -.01, .75, [3000, 1000], [-23, -7], 42],
  ]) {
    const { events, states } = trace({ cannon, speed, arc, height, x: 3, y: 1, range: 30, projectileRadius: 0 });
    const impact = events.find(event => event.type === 'impact');
    assert.deepEqual([impact.frame, impact.age, impact.wolf], [age - 1, age, undefined]);
    const previous = states.at(-2);
    assert.equal(previous.age, age - 1);
    assert.ok(previous.z > 0);
    assert.equal(states.at(-1).z, 0);
    assert.deepEqual([impact.x, impact.y], [previous.x, previous.y]);
    for (const state of states.slice(0, -1)) {
      assert.deepEqual([state.x, state.y], origin.map((v, i) => (v + state.age * delta[i]) / 1000));
    }
  }
});

test('分数导引在弹龄 50 时仍修正高度，51 时停止修正，65 时仍可直接命中', () => {
  const { events, states } = trace({ cannon: false, x: 3, y: 1, range: 30, projectileRadius: 0,
    speed: .025, arc: -.001, height: .8, guide: [.25, 0, 0] });
  const [before, last, after] = states.slice(48, 51);
  assert.deepEqual([before.age, last.age, after.age], [49, 50, 51]);
  assert.equal(before.vz, 0);
  // int((0 - 1) * .25) is zero. At 51 there is no longer a correction.
  assert.deepEqual([last.z, last.vz, after.z, after.vz], [.37, 0, .369, -.001]);
  close(after.vz, last.vz - .001);
  close(after.z, last.z + after.vz);
  const hit = events.find(event => event.type === 'impact');
  assert.deepEqual([hit.frame, hit.age, hit.wolf], [64, 65, 0]);
  assert.equal(hit.projectile, last.projectile);
  assert.ok(events.some(event => event.type === 'damage' && event.tower === 'B2'
    && event.frame === hit.frame && event.wolf === hit.wolf && event.source === 'direct'));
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

test('发射点按下坠加速度严格小于 -7、普通塔半宽、镶嵌塔四分之一宽区分', () => {
  for (const [arc, magic, offset] of [[-.008, false, 0], [-.007, false, .35],
    [-.006, true, .175], [-.008, true, 0]]) {
    const { states: [first] } = trace({ arc }, { magic });
    // The target has already moved two subunits along x. The small
    // horizontal component truncates to zero and the vertical one to -99.
    assert.equal(first.x, 0);
    close(first.y, 10 - offset - .099);
  }
});

test('目标死亡后有限射程保留航向及碰撞，只加水平速度和正常重力', () => {
  for (const range of [40, unlimited - .001]) {
    const { states } = trace({ cannon: false, arc: -.003, range, guide: [.25, 0, 1], height: .8 },
      { killer: true });
    assert.ok(states.every(event => event.active));
    assert.ok(states.length > 51);
    for (const [i, state] of states.slice(1, -1).entries()) {
      const prev = states[i];
      close(state.vz - prev.vz, -.003);
      close(state.z - prev.z, state.vz);
      assert.equal(state.x, 0);
      close(prev.y - state.y, (100 + state.age - 1) / 1000);
      close(state.x * (prev.y - 10), prev.x * (state.y - 10));
    }
  }
});

test('有限射程散弹可直接命中后来进入弹道的第二只狼', () => {
  const { events } = trace({ cannon: false, arc: -.003, guide: [.25, 0, 1],
    height: .8, projectileRadius: .08, y: 4, speed: .125 }, { killer: true });
  const hit = events.find(event => event.type === 'impact' && event.tower === 'B2');
  assert.deepEqual([hit.frame, hit.wolf, hit.age], [25, 1, 26]);
  assert.ok(events.some(event => event.type === 'damage' && event.tower === 'B2'
    && event.wolf === 1 && event.source === 'direct' && event.frame === hit.frame));
});

test('仅最大射程分数导引弹在目标死亡后失活，第 51 帧开始附加下坠', () => {
  const { events, states, result } = trace({ cannon: false, range: unlimited, arc: -.003, guide: [.25, 0, 1], height: .8 },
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

test('同塔同帧散射的逐帧轨迹可按独立编号关联至落点', () => {
  const { events, states } = trace({ cannon: false, scatterShots: 2, arc: -.003, speed: .15 });
  const impacts = events.filter(event => event.type === 'impact');
  assert.equal(impacts.length, 3);
  assert.deepEqual(new Set(impacts.map(event => event.projectile)), new Set([1, 2, 3]));
  for (const impact of impacts) {
    const path = states.filter(event => event.projectile === impact.projectile);
    assert.equal(path.length, impact.age);
    assert.ok(path.every((event, index) => event.age === index + 1 && event.target === 0));
    const last = path.at(-1);
    assert.deepEqual([last.x, last.y, last.frame], [impact.x, impact.y, impact.frame]);
  }
});

test('零导引与完全导引都跳过目标死亡的失活分支', () => {
  for (const ratio of [0, 1]) {
    const { states } = trace({ cannon: false, range: unlimited, guide: [ratio, 0, 1],
      arc: -.003, height: .8 }, { killer: true });
    assert.ok(states.length > 51);
    assert.ok(states.every(state => state.active));
    close(states[1].vz - states[0].vz, -.003);
  }
});

test('已失活的导引弹即使有其他狼进入碰撞半径也不直接命中', () => {
  const { events, states, result } = trace({ cannon: false, range: unlimited, arc: -.003, guide: [.25, 0, 1],
    height: .8, projectileRadius: 100 }, { killer: true });
  const second = events.find(event => event.type === 'spawn' && event.wolf === 1);
  assert.ok(states.some(event => event.frame >= second.frame && event.z > 0 && !event.active));
  assert.ok(!events.some(event => event.type === 'damage' && event.tower === 'B2'));
  assert.equal(result.leaks, 1);
});

test('失活导引炮弹落地仍先执行溅射', () => {
  const { events, states } = trace({ cannon: true, range: unlimited, arc: -.003, guide: [.25, 0, 1],
    height: .8, projectileRadius: 100, splashRadius: 100, splashMultiplier: 1 }, { killer: true });
  const impact = events.find(event => event.type === 'impact' && event.tower === 'B2');
  assert.equal(states.at(-1).active, false);
  assert.equal(states.at(-1).z, 0);
  assert.equal(impact.wolf, undefined);
  assert.ok(events.some(event => event.type === 'damage' && event.tower === 'B2'
    && event.source === 'splash' && event.wolf === 1 && event.frame === impact.frame));
});


test('直接弹丸碰撞按原版整数距离判定，等于半径命中而大一单位不命中', () => {
  for (const [y, age] of [
    [.998, 1], [.999, 2], [1.0005, 2], [1.0008, 2], [1.0012, 2], [1.0015, 2],
  ]) {
    const { events, states } = trace({ cannon: false, x: 0, y, arc: -.003, speed: .1,
      height: .3, projectileRadius: .4 });
    if (y <= .999) assert.equal(states[0].y, y === .998 ? .600 : .601);
    const hit = events.find(event => event.type === 'impact');
    assert.deepEqual([hit.frame, hit.age, hit.wolf], [age - 1, age, 0]);
    assert.ok(events.some(event => event.type === 'damage' && event.wolf === 0
      && event.frame === hit.frame && event.source === 'direct'));
  }
});
