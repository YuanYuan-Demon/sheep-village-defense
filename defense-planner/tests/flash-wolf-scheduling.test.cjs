'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

function trace(order, skill, effects, spacing = 1) {
  const wolf = B.wolves.dahuil, previous = wolf.events;
  try {
    if (skill) wolf.events = [skill];
    const terrain = [
      [31, ...Array(11).fill(10), 32], Array(13).fill(10), Array(13).fill(20),
    ];
    const board = { width: 13, height: 3, terrain,
      cells: effects ? { B2: { type: 'shaota', level: 1 } } : {} };
    const plan = B.prepare(board);
    if (effects) Object.assign(plan.roster[0], {
      x: 0, y: 1, range: 6, flash: true, damage: 10, cooldown: 10000,
      groundRate: 1, airRate: 1, firePower: 0, frostPower: 0, poison: 0, poisonTime: 300,
      ...effects,
    });
    const events = [];
    const result = B.simulate(plan, order, { baseLevel: 1, score: 0, difficulty: 1, spacing,
      traceInterval: 1, onEvent: event => events.push(event) });
    assert.equal(result.pending, 0);
    return events;
  } finally {
    if (previous === undefined) delete wolf.events;
    else wolf.events = previous;
  }
}
const state = (events, frame, wolf = 0) => events.find(event =>
  event.type === 'state' && event.frame === frame && event.wolf === wolf);
const skill = { warmup: 0, cooldown: 100, chance: 1, health: [4], duration: 1 };

test('毒伤在同一只狼完成当前帧移动后结算', () => {
  const events = trace(['dahuil'], null, { poison: .2 });
  const damage = events.find(event => event.type === 'damage' && event.source === 'poison');
  assert.deepEqual([damage.frame, damage.damage], [25, 2]);
  assert.equal(damage.progress, state(events, 25).progress);
  assert.ok(damage.progress > state(events, 24).progress);
});

test('先出场狼的技能读取后出场狼尚未移动的当前位置，不先移动全体', () => {
  // Keep the real target width. A longer spawn gap makes the strict
  // body-edge radius distinguish the two movement/skill schedules.
  const run = range => trace(['dahuil', 'abl'], { ...skill, kind: 'links',
    warmup: 2, params: [range, .2] }, undefined, 20);
  const short = run(260), long = run(273);
  const cast = short.find(event => event.type === 'cast');
  assert.equal(cast.frame, 53);
  const edge = (a, b) => Math.trunc(Math.trunc(Math.hypot(a.x - b.x, a.y - b.y) * 1000)
    - B.wolves.abl.width / 3);
  const before = edge(state(short, 53, 0), state(short, 52, 1));
  const after = edge(state(short, 53, 0), state(short, 53, 1));
  assert.equal(B.wolves.abl.width, 550);
  assert.deepEqual([before, after], [272, 251]);
  assert.ok(after < 260 && 260 <= before && before < 273);
  assert.equal(short.some(event => event.type === 'link'), false);
  assert.deepEqual(long.filter(event => event.type === 'link').map(({ frame, caster, wolf }) =>
    [frame, caster, wolf]), [[53, 0, 1]]);
});

test('施法检查相位、逐帧回调及 200 ms 移动锁衰减分别结算', () => {
  const events = trace(['dahuil'], { ...skill, kind: 'massTreatment', params: [10000, .1] });
  const starts = events.filter(event => event.type === 'cast-start');
  const casts = events.filter(event => event.type === 'cast');
  assert.deepEqual(starts.map(({ frame, end }) => [frame, end]), [[3, 27]]);
  assert.deepEqual(casts.map(({ frame }) => frame), [27]);
  assert.ok(state(events, 3).progress > state(events, 2).progress);
  assert.equal(state(events, 26).casting, 'massTreatment');
  assert.equal(state(events, 27).casting, undefined);
  assert.equal(state(events, 27).castLocked, true);
  assert.equal(state(events, 29).castLocked, true);
  assert.equal(state(events, 30).castLocked, false);
  assert.equal(state(events, 30).progress, state(events, 3).progress);
  assert.ok(state(events, 31).progress > state(events, 30).progress);
});

test('冰火衰减帧先用旧冰冻值计算移动，下一帧才使用衰减后的值', () => {
  const events = trace(['dahuil'], null, { frostPower: 10000 });
  const before = state(events, 9), tick = state(events, 10), after = state(events, 11);
  assert.deepEqual([before.burn, tick.burn, after.burn], [-10000, -5000, -5000]);
  const velocity = B.wolves.dahuil.speed / 1000;
  const rate = B.wolves.dahuil.frost ?? 1;
  const expectedSpeed = (prev, burn) => Math.max(.001,
    prev.speed * .9 + velocity * Math.max(0, 1 - Math.sqrt(Math.sqrt(-burn)) * .03 * rate) * .1);
  assert.ok(Math.abs(tick.speed - expectedSpeed(before, before.burn)) < 1e-12);
  assert.ok(Math.abs(after.speed - expectedSpeed(tick, tick.burn)) < 1e-12);
  assert.ok(Math.abs(tick.progress - before.progress - tick.speed) < 1e-12);
});

test('冰冻四次方根使用确定的平方根顺序，逐帧速度精确相等', () => {
  for (const frostPower of [21100.22850036621, 8064.875]) {
    const events = trace(['dahuil'], null, { frostPower });
    const first = state(events, 0), next = state(events, 1);
    assert.equal(first.burn, -frostPower);
    const rate = B.wolves.dahuil.frost ?? 1;
    const velocity = B.wolves.dahuil.speed / 1000;
    const slow = Math.sqrt(Math.sqrt(frostPower)) * .03 * rate;
    const expected = Math.max(.001, first.speed * .9 + velocity * Math.max(0, 1 - slow) * .1);
    assert.equal(next.speed, expected);
    assert.equal(next.progress, first.progress + expected);
  }
});
