'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;
const skill = { kind: 'invisible', warmup: 0, cooldown: 100, chance: 1, duration: 1,
  health: [1, 2, 3, 4], params: [] };

function trace(skills, { damage = 0, pathMode = 'static', unreachable = false } = {}) {
  const id = 'flashEligibilityFixture';
  B.wolves[id] = { ...B.wolves.dahuil, events: skills, hp_factor: { a: 300, b: 0, c: 0 } };
  try {
    const terrain = unreachable ? [[31, 20, 32]] : [[31, ...Array(21).fill(10), 32],
      Array(23).fill(10), Array(23).fill(20)];
    const plan = B.prepare({ width: terrain[0].length, height: terrain.length, terrain,
      cells: damage ? { B2: { type: 'shaota', level: 1 } } : {} });
    if (damage) Object.assign(plan.roster[0], { x: 0, y: 1, range: 6, flash: true, lightning: false,
      damage, cooldown: 10000, groundRate: 1, airRate: 1, critChance: 0, stunChance: 0,
      firePower: 0, frostPower: 0, poison: 0 });
    const config = { baseLevel: 1, score: 0, difficulty: 1, spacing: 1, pathMode };
    const events = [];
    const result = B.simulate(plan, [id], { ...config, onEvent: e => events.push(e) });
    assert.deepEqual(B.simulate(plan, [id], config), result);
    return { events, result };
  } finally { delete B.wolves[id]; }
}

test('血量颜色区间在 1/3、2/3 和满血处精确分界', () => {
  const kinds = ['sprint', 'invisible', 'blink', 'taunt'];
  const skills = [1, 2, 3, 4].map((health, i) => ({ ...skill, kind: kinds[i], health: [health],
    params: i === 0 ? [.1] : i === 2 ? [100] : i === 3 ? [1000, .5] : [] }));
  for (const [hp, expected] of [[99,1],[100,1],[101,2],[199,2],[200,2],[201,3],[299,3],[300,4]]) {
    const { events, result } = trace(skills, { damage: 300 - hp });
    assert.equal(result.pending, 0);
    assert.equal(events.find(e => e.type === 'spawn').hp, 300);
    if (hp !== 300) assert.equal(events.find(e => e.type === 'damage').hp, hp);
    assert.deepEqual(events.filter(e => e.type === 'cast' && e.frame === 3).map(e => e.skill), [kinds[expected - 1]]);
  }
});
test('无路闪烁不消耗概率、不产生空施法，仍按未结算处理', () => {
  const blink = { ...skill, kind: 'blink', params: [2000], cooldown: .2 };
  const other = { ...skill, chance: .5, cooldown: .2 };
  const config = { pathMode: 'dynamic', unreachable: true };
  const a = trace([blink, other], config), b = trace([other], config);
  assert.equal(a.events.find(e => e.type === 'path').path, null);
  assert.equal(a.result.pendingUnits, 1);
  assert.equal(a.result.leaks, 0);
  assert.deepEqual(a.events.filter(e => e.type === 'cast' || e.type === 'blink'),
    b.events.filter(e => e.type === 'cast' || e.type === 'blink'));
  assert.ok(b.events.filter(e => e.type === 'cast').length > 1);
});
test('有路闪烁仍正常触发，静态和动态均结算', () => {
  for (const pathMode of ['static', 'dynamic']) {
    const { events, result } = trace([{ ...skill, kind: 'blink', params: [2000] }], { pathMode });
    assert.equal(result.pending, 0);
    assert.equal(events.find(e => e.type === 'cast').frame, 3);
    assert.equal(events.find(e => e.type === 'blink').frame, 3);
  }
});

test('原版血量颜色常量、闪烁路径资格与普通阻塞计时字节码', () => {
  const fs = require('node:fs');
  const { defaultSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');
  const raw = fs.readFileSync(defaultSwf);
  const method = (cls, name) => inspect(raw, cls, name);
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  const constant = (cls, name) => inspect(raw, cls).static.find(row => row.name === name)?.value;
  assert.equal(constant('BloodSlot', 'HP_GREEN_SCALE'), 2 / 3);
  assert.equal(constant('BloodSlot', 'HP_YELLOW_SCALE'), 1 / 3);
  for (const [name, value] of [['RED',1],['YELLOW',2],['GREEN',3],['FULL',4]])
    assert.equal(constant('MonsterSkillData', 'EVENT_' + name), value);
  const hp = method('Monster', 'hpType');
  op(hp, 24, 'divide');
  op(hp, 33, 'ifne', 50);
  op(hp, 46, 'getproperty', 'EVENT_FULL');
  op(hp, 60, 'getproperty', 'HP_GREEN_SCALE');
  op(hp, 63, 'ifngt', 80);
  op(hp, 76, 'getproperty', 'EVENT_GREEN');
  op(hp, 90, 'getproperty', 'HP_YELLOW_SCALE');
  op(hp, 93, 'ifngt', 110);
  op(hp, 106, 'getproperty', 'EVENT_YELLOW');
  op(hp, 119, 'getproperty', 'EVENT_RED');
  const event = method('Monster', 'eventSkill');
  op(event, 627, 'callproperty', 'warmupAndCooldown', 0);
  op(event, 635, 'jump', 4032);
  op(event, 2252, 'getproperty', 'path');
  op(event, 2261, 'istypelate');
  op(event, 2274, 'getproperty', 'path');
  op(event, 2281, 'istypelate');
  op(event, 2297, 'getproperty', 'length');
  op(event, 2301, 'greaterthan');
  op(event, 2303, 'iffalse', 2628);
  op(event, 2312, 'callproperty', 'checkEvent', 0);
  op(event, 2451, 'callproperty', 'blink', 1);
  op(event, 2631, 'jump', 4032);
});
