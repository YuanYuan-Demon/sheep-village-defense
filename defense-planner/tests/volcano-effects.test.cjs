'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/simulation/battle.ts');
const { fireVolcanoes } = require('../src/simulation/volcano-effects.ts');
const { deriveVolcanoes } = require('../scripts/furnace-volcano-diagnostic.ts');
const sources = deriveVolcanoes(require('../../data/maps/barriers.json').barrier.data);
const small = { ...sources[1], x: 0, y: 0 };
const wolf = (index, props = {}) => ({
  index, x: 0, y: 0, hp: 100, maxHP: 1000, burn: 0, invisibleUntil: 0, data: { width: 600 }, ...props
});

test('每座火山按完整周期重置，首只狼入场时不扣冷却，17 格只算三个实例', () => {
  const towers = sources.map(v => ({ key: v.anchor, x: v.x, y: v.y, cloudUntil: 0 }));
  const events = [];
  for (let frame = 0; frame <= 501; frame++)
    fireVolcanoes(frame, { sources, burn: false, cloud: true }, [], towers, e => events.push(e));
  assert.deepEqual(events.map(e => [e.frame, e.anchor, e.tower, e.until]), [
    [167,'D7','D7',266], [167,'I7','I7',266], [250,'F3','F3',401],
    [334,'D7','D7',431], [334,'I7','I7',431], [500,'F3','F3',651],
    [501,'D7','D7',601], [501,'I7','I7',601],
  ]);
});

test('燃烧按体缘严格筛选，允许高空，排除死亡、隐身和无敌，取最大生命并叠加到冰霜', () => {
  const wolves = [
    wolf(0, { x: 2.1999, burn: -600, airborne: true, bottom: 10000, invisibleUntil: 167 }),
    wolf(1, { x: 2.2 }), wolf(2, { hp: 0 }), wolf(3, { invincible: true }), wolf(4, { invisibleUntil: 168 }),
    wolf(5, { maxHP: 999999 }), wolf(6, { maxHP: 1011 }),
  ];
  const events = [];
  fireVolcanoes(167, { sources: [small], burn: true, cloud: false }, wolves, [], e => events.push(e));
  assert.deepEqual(events.map(e => [e.wolf, e.power, e.darkUntil]), [
    [0,400,220], [5,25000000,220], [6,(1011 * .02) ** 2,220],
  ]);
  assert.deepEqual(wolves.map(w => w.burn), [-200,0,0,0,0,25000000,(1011 * .02) ** 2]);
  assert.ok(wolves.every(w => w.hp === 100 || w.index === 2));
});

test('封塔边界严格排除，取消连击，覆盖同塔时不会提前解除既有云雾', () => {
  const towers = [2.3499, 2.35, 1].map((x, i) => ({
    key: 'T' + i, x, y: 0, cloudUntil: i === 2 ? 400 : 0, combo: { due: 168 },
  }));
  const events = [];
  fireVolcanoes(167, { sources: [small], burn: false, cloud: true }, [], towers, e => events.push(e));
  assert.deepEqual(events.map(e => [e.tower, e.until]), [['T0',266],['T2',400]]);
  assert.deepEqual(towers.map(t => t.combo), [null,{ due: 168 },null]);
  assert.equal(towers[1].cloudUntil, 0);
});

test('塔先射击再被封，衰减帧过后才恢复，空镶嵌塔也受影响，无火塔时仍按热量相位结算', () => {
  const terrain = [[31, ...Array(21).fill(10), 32], Array(23).fill(10), Array(23).fill(20)];
  const cells = { B2: { type: 'shaota', level: 1 }, C2: { type: 'xiangqianta', level: 1 } };
  const plan = B.prepare({ width: 23, height: 3, terrain, cells });
  Object.assign(plan.roster[0], { range: 100, damage: 1, cooldown: 1, comboChance: 0,
    firePower: 0, frostPower: 0, flash: false, lightning: false, groundRate: 1, airRate: 1 });
  const config = { score: 1799, difficulty: 1, spacing: 50, phase: 167 };
  const volcanoes = { sources: [{ ...small, range: 100000 }], burn: true, cloud: true };
  const baseline = B.simulate(plan, ['dahuil'], config);
  const events = [];
  const result = B.simulate(plan, ['dahuil'], { ...config, volcanoes, onEvent: e => events.push(e) });
  assert.deepEqual(events.filter(e => e.frame === 167 && (e.type === 'fire' || e.type.startsWith('volcano-')))
    .map(e => [e.type, e.tower]), [
      ['fire','B2'], ['volcano-burn',undefined], ['volcano-cloud','B2'], ['volcano-cloud','C2'],
    ]);
  assert.deepEqual(events.filter(e => e.type === 'fire').slice(0,2).map(e => e.frame), [167,266]);
  assert.equal(events.find(e => e.source === 'burn').frame, 185);
  assert.deepEqual(B.simulate(plan, ['dahuil'], { ...config, volcanoes }), result);
  assert.deepEqual(B.simulate(plan, ['dahuil'], config), baseline);
  assert.notEqual(baseline.leakHP, result.leakHP);
});
