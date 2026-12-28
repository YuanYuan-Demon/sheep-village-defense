'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B = Battle;

function trace({ order = ['dahuil'], tower = {}, phase = 0, spacing = 1 } = {}) {
  const ids = [...new Set(order)];
  const prior = ids.map(id => ({ id, speed: B.wolves[id].speed, events: B.wolves[id].events }));
  try {
    for (const id of ids) { B.wolves[id].speed = 22; B.wolves[id].events = []; }
    const terrain = [[31, ...Array(21).fill(10), 32], Array(23).fill(10), Array(23).fill(20)];
    const plan = B.prepare({ width: 23, height: 3, terrain, cells: { B2: { type: 'shaota', level: 1 } } });
    Object.assign(plan.roster[0], { x: 0, y: 0, range: 20, minRange: .35, damage: 1,
      cooldown: 10000, groundRate: 1, airRate: 1, flash: false, lightning: false,
      comboChance: 0, extraTargets: 0, critChance: 0, stunChance: 0, firePower: 0, frostPower: 0, poison: 0, ...tower });
    const events = [], config = { baseLevel: 1, score: 0, difficulty: 1, spacing, phase };
    const result = B.simulate(plan, order, { ...config, traceInterval: 1, onEvent: e => events.push(e) });
    assert.deepEqual(B.simulate(plan, order, config), result);
    assert.equal(result.pending, 0);
    return events;
  } finally {
    for (const p of prior) {
      B.wolves[p.id].speed = p.speed;
      if (p.events === undefined) delete B.wolves[p.id].events; else B.wolves[p.id].events = p.events;
    }
  }
}
const fires = events => events.filter(e => e.type === 'fire').map(e => [e.frame, e.wolf]);
const state = (events, frame, wolf = 0) => events.find(e => e.type === 'state' && e.frame === frame && e.wolf === wolf);
const baseline = () => trace({ phase: 10000, order: ['dahuil', 'dahuil'] });

test('单目标上界包含整数距离恰好等于射程的狼，列表和光镶排除', () => {
  const { x, y } = state(baseline(), 0);
  const tower = { x: x + 1.2005, y, range: 1, minRange: .35 };
  assert.equal(fires(trace({ tower }))[0][0], 0);
  for (const options of [{ extraTargets: 1 }, { flash: true }]) {
    assert.ok(fires(trace({ tower: { ...tower, ...options } }))[0][0] > 0);
  }
});
test('首次索敌严格排除整数距离等于最小射程的狼', () => {
  const { x, y } = state(baseline(), 0);
  const tower = { x: x - .5505, y, range: 20, minRange: .35 };
  assert.ok(fires(trace({ tower }))[0][0] > 0);
});
test('整数距离相同的首次索敌保留 aliveList 首个对象', () => {
  const order = ['dahuil', 'dahuil'];
  const states = baseline().filter(e => e.type === 'state' && e.frame === 1);
  const tower = { x: states[1].x, y: 1 };
  const ds = states.map(s => Math.hypot(s.x - tower.x, s.y - tower.y));
  assert.ok(ds[0] > ds[1]);
  assert.equal(Math.trunc(ds[0] * 1000), Math.trunc(ds[1] * 1000));
  assert.deepEqual(fires(trace({ order, phase: 1, tower }))[0], [1, 0]);
});
test('旧目标到达最大射程时失去锁定，重新选择更近对象', () => {
  const { x, y } = state(baseline(), 1);
  const tower = { x: x - 1.2, y, range: 1, cooldown: 1 };
  assert.deepEqual(fires(trace({ order: ['dahuil', 'dahuil'], tower })).slice(0, 2), [[0, 0], [1, 1]]);
});
test('非零最小射程的边界同时排除旧目标和新目标，向外一个子格允许保留', () => {
  const { x, y } = state(baseline(), 1);
  const tower = { x: x + .5505, y, range: 20, minRange: .35, cooldown: 1, extraTargets: 1 };
  const retained = fires(trace({ tower }));
  assert.deepEqual(retained[0], [0, 0]);
  assert.ok(retained[1][0] > 1);
  assert.deepEqual(retained[1], fires(trace({ tower, phase: 1 }))[0]);
  assert.deepEqual(fires(trace({ tower: { ...tower, x: x + .5515 } })).slice(0, 2), [[0, 0], [1, 0]]);
});

test('原版三类索敌边界及 Tower.checkFire 保留目标的闭包证据', () => {
  const { readDefaultSwf, inspect, readSwf, readAbc, disassemble } = require('../scripts/flash-combat-reader.ts');
  const raw = readDefaultSwf();
  const method = (cls, name) => inspect(raw, cls, name);
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  const single = method('Wave', 'getNearestMonster');
  op(single, 401, 'callproperty', 'distance', 1);
  op(single, 415, 'lessthan');
  op(single, 428, 'greaterthan');
  op(single, 476, 'greaterthan');
  const list = method('Wave', 'getNearestMonsterList');
  op(list, 370, 'callproperty', 'distance', 1);
  op(list, 383, 'lessthan');
  op(list, 396, 'greaterthan');
  op(list, 432, 'ifnlt', 440);
  const inside = method('Monster', 'isInternally');
  op(inside, 367, 'callproperty', 'distance', 1);
  op(inside, 380, 'ifnlt', 408);
  op(inside, 390, 'ifne', 396);
  op(inside, 394, 'pushtrue');
  op(inside, 399, 'getlocal', 8);
  op(inside, 401, 'getlocal3');
  op(inside, 402, 'ifngt', 408);
  op(inside, 406, 'pushtrue');
  op(inside, 411, 'pushfalse');
  const dist = method('Monster', 'distance');
  op(dist, 47, 'convert_i');
  op(dist, 56, 'getproperty', 'width');
  op(dist, 59, 'pushbyte', 3);
  op(dist, 63, 'convert_i');
  const check = method('Tower', 'checkFire');
  op(check, 622, 'newfunction', 79);
  op(check, 748, 'callproperty', 'getNearestMonsterList', 5);
  op(check, 1035, 'callproperty', 'getNearestMonsterList', 6);
  op(check, 1415, 'callproperty', 'getNearestMonster', 6);
  const swf = readSwf(raw);
  const abc = readAbc(swf.abc.find(entry => entry.name.endsWith('/Tower')).bytes);
  const retained = disassemble(abc, 79);
  op(retained, 52, 'getproperty', 'isAwayAim');
  op(retained, 94, 'callproperty', 'isInternally', 4);
  op(retained, 115, 'callproperty', 'isInvincible', 1);
});

test('原版点名先排除无敌和隐身，再向整张塔表写目标，冷却到期才检查旧目标', () => {
  const { readDefaultSwf, readSwf, readAbc, disassemble, inspect } = require('../scripts/flash-combat-reader.ts');
  const raw = readDefaultSwf();
  const op = (result, offset, name, ...args) => assert.deepEqual(
    result.instructions.find(row => row.offset === offset), { offset, op: name, args });
  const click = inspect(raw, 'Monster', 'mouseClick');
  op(click, 381, 'pushfalse');
  op(click, 382, 'callproperty', 'isInvincible', 1);
  op(click, 386, 'iffalse', 391);
  op(click, 390, 'returnvoid');
  op(click, 395, 'pushfalse');
  op(click, 396, 'initproperty', 'isAwayAim');
  op(click, 409, 'callproperty', 'allTowerAiming', 1);
  const all = inspect(raw, 'GameMap', 'allTowerAiming');
  op(all, 29, 'getproperty', 'towerLib');
  op(all, 42, 'nextvalue');
  op(all, 54, 'getlocal1');
  op(all, 55, 'setproperty', 'target');
  op(all, 64, 'iftrue', 38);
  const abc = readAbc(readSwf(raw).abc.find(entry => entry.name.endsWith('/Tower')).bytes);
  const tower = abc.classes.find(c => c.name.endsWith('::Tower'));
  assert.deepEqual(tower.instance.find(t => t.name === 'target'), { name: 'target', kind: 0, type: 'Monster' });
  const fire = disassemble(abc, tower.instance.find(t => t.name === 'checkFire').method);
  op(fire, 301, 'call', 1);
  op(fire, 561, 'getproperty', 'm_cooldownNum');
  op(fire, 565, 'ifngt', 570);
  op(fire, 569, 'returnvoid');
  op(fire, 622, 'newfunction', 79);
  op(fire, 765, 'call', 0);
  op(fire, 1319, 'call', 0);
  op(fire, 1438, 'getproperty', 'target');
  op(fire, 1440, 'callproperty', 'fire', 1);
});
