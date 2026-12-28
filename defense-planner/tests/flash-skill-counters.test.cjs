'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

const skill = { kind: 'invisible', warmup: 0, cooldown: 100, chance: 1,
  health: [1, 2, 3, 4], duration: 1, params: [] };

function trace(skills, { order = ['dahuil'], spacing = 1, tower, revive } = {}) {
  const wolf = B.wolves.dahuil, prior = wolf.events, oldRevive = wolf.revive;
  try {
    wolf.events = skills;
    if (revive) wolf.revive = revive;
    const terrain = [[31, ...Array(21).fill(10), 32], Array(23).fill(10), Array(23).fill(20)];
    const plan = B.prepare({ width: 23, height: 3, terrain, cells: tower ? { B2: { type: 'shaota', level: 1 } } : {} });
    if (tower) Object.assign(plan.roster[0], { x: 0, y: 1, range: 6, flash: true,
      damage: 1, cooldown: 10000, groundRate: 1, airRate: 1, stunChance: 0, firePower: 0, frostPower: 0,
      poison: 0, ...tower });
    const events = [];
    const result = B.simulate(plan, order, { baseLevel: 1, score: 0, difficulty: 1, spacing,
      traceInterval: 1, onEvent: event => events.push(event) });
    assert.equal(result.pending, 0);
    return events;
  } finally {
    if (prior === undefined) delete wolf.events; else wolf.events = prior;
    if (oldRevive === undefined) delete wolf.revive; else wolf.revive = oldRevive;
  }
}
const casts = (events, wolf = 0, kind = 'invisible') => events.filter(event =>
  event.type === 'cast' && event.wolf === wolf && event.skill === kind).map(event => event.frame);

test('fractional warmup counts checks and threshold-reaching tick cannot cast', () => {
  const events = trace([{ ...skill, warmup: 1.5 }]);
  assert.equal(casts(events)[0], 43);
});

test('cooldown zero-reaching tick is unavailable; fractional cooldown truncates to int', () => {
  assert.deepEqual(casts(trace([{ ...skill, cooldown: .2 }])).slice(0, 4), [3, 13, 23, 33]);
  assert.deepEqual(casts(trace([{ ...skill, cooldown: .3 }])).slice(0, 4), [3, 13, 23, 33]);
});

test('late spawn has its own warmup count, rather than a global deadline', () => {
  const events = trace([{ ...skill, warmup: 1.5 }], { order: ['dahuil', 'dahuil'], spacing: 4 });
  assert.deepEqual([casts(events, 0)[0], casts(events, 1)[0]], [43, 48]);
});

test('instant skills may both fire in one tick, with independent cooldowns', () => {
  const events = trace([{ ...skill, cooldown: .2 }, { ...skill, kind: 'sprint', params: [.1], cooldown: .4 }]);
  assert.deepEqual(casts(events).slice(0, 3), [3, 13, 23]);
  assert.deepEqual(casts(events, 0, 'sprint').slice(0, 3), [3, 18, 33]);
  assert.deepEqual(events.filter(event => event.type === 'cast' && event.frame === 3).map(event => event.skill),
    ['invisible', 'sprint']);
});

test('warmup advances under stun without attempting a blocked skill', () => {
  const events = trace([{ ...skill, warmup: .8 }], { tower: { stunChance: 100, stunTime: 10 } });
  const state = events.find(event => event.type === 'state' && event.frame === 3);
  assert.ok(state.stunnedUntil > 3);
  assert.equal(casts(events)[0], 23);
});

test('a pending cast prevents another skill, but not its clock', () => {
  const events = trace([{ ...skill, kind: 'massTreatment', params: [10000, .1] }, { ...skill, warmup: 1 }]);
  assert.deepEqual(events.filter(event => event.type === 'cast-start').map(event => [event.frame, event.end]), [[3, 27]]);
  assert.equal(casts(events, 0, 'massTreatment')[0], 27);
  assert.equal(casts(events)[0], 33);
});

test('a revivable corpse advances its clock without casting before revival', () => {
  const events = trace([{ ...skill, warmup: 8.2 }], { revive: [1, .6], tower: { damage: 10000 } });
  assert.equal(events.find(event => event.type === 'death').frame, 0);
  assert.equal(events.find(event => event.type === 'revive').frame, 200);
  assert.equal(casts(events)[0], 208);
});

const cloudSkill = { ...skill, kind: 'cloud', params: [3000, 2] };

test('cloud without a target neither casts nor consumes another skill random draw', () => {
  const other = { ...skill, chance: .5, cooldown: .2, duration: .2 };
  const events = trace([cloudSkill, other]);
  assert.deepEqual(events.filter(event => event.skill === 'cloud'), []);
  assert.deepEqual(casts(events), casts(trace([other])));
  assert.ok(casts(events).length > 1);
});

test('cloud locks the chosen tower at cast start even if another caster seals it first', () => {
  const events = trace([cloudSkill], { order: ['dahuil', 'dahuil'], spacing: 1, tower: {} });
  assert.deepEqual(events.filter(event => event.type === 'cast-start' && event.skill === 'cloud')
    .map(event => [event.frame, event.wolf, event.tower, event.end]),
    [[3, 0, 'B2', 27], [3, 1, 'B2', 27]]);
  assert.deepEqual(events.filter(event => event.type === 'cloud')
    .map(event => [event.frame, event.wolf, event.tower]), [[27, 0, 'B2'], [27, 1, 'B2']]);
});

test('cloud warmup advances while no tower is in range', () => {
  const tower = { x: 4, y: 1 };
  const delayed = { ...cloudSkill, warmup: .2, params: [1500, 2] };
  const events = trace([delayed], { tower });
  const first = events.find(event => event.type === 'cast-start' && event.skill === 'cloud');
  assert.ok(first && first.frame > 8);
  const expected = events.find(event => event.type === 'state' && event.frame % 5 === 3
    && event.frame >= 8 && Math.trunc(Math.hypot(event.x - tower.x, event.y - tower.y) * 1000) - 350 <= 1500);
  assert.equal(first.frame, expected.frame);
});

test('cloud uses integer tower-edge distance and includes the exact range boundary', () => {
  const state = trace([]).find(event => event.type === 'state' && event.frame === 3);
  const cloud = { ...cloudSkill, params: [1500, 2] };
  const first = distance => trace([cloud], { tower: { x: state.x + distance, y: state.y } })
    .find(event => event.type === 'cast-start' && event.skill === 'cloud').frame;
  assert.equal(first(1.8505), 3);
  assert.ok(first(1.8515) > 3);
});

test('cloud cooldown continues while the only tower is sealed; retries after expiry', () => {
  const events = trace([{ ...cloudSkill, cooldown: .2, params: [100000, 2] }], { tower: {} });
  assert.deepEqual(events.filter(event => event.type === 'cast-start' && event.skill === 'cloud')
    .map(event => event.frame).slice(0, 2), [3, 78]);
});

test('盗墓老大第 53 帧隐身，第 200 帧普通塔恢复索敌，下一次隐身在第 308 帧', () => {
  const tower = { range: 30, flash: false, cooldown: 1 };
  const events = trace([], { order: ['daomu1'], tower });
  const windows = events.filter(e => e.type === 'cast' && e.skill === 'invisible');
  assert.deepEqual(windows.slice(0, 2).map(e => [e.frame,e.invisibleUntil]), [[53,200],[308,455]]);
  const fires = events.filter(e => e.type === 'fire').map(e => e.frame);
  assert.ok(fires.includes(52) && fires.includes(200));
  assert.ok(!fires.some(frame => frame >= 53 && frame < 200));
  const light = trace([], { order: ['daomu1'], tower: { ...tower, flash: true } });
  assert.ok(light.some(e => e.type === 'damage' && e.frame === 53));
  assert.ok(light.some(e => e.type === 'damage' && e.frame === 199));
});
