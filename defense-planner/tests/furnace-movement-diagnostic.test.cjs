'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { inspect, readDefaultSwf } = require('../scripts/flash-combat-reader.ts');
const { createBanditControl, instrumentMovement, compare, run } = require('../scripts/furnace-movement-diagnostic.ts');
const board = require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
const battleFile = path.resolve(__dirname, '../src/simulation/battle.ts');

function wolf(x, y, route, speedSub) {
  return { x, y, route, speedSub, speed: speedSub / 1000, progress: 0, flying: false };
}

test('原版 A* 普通回溯排除起点，起终点相同时保留出口', () => {
  const raw = readDefaultSwf();
  const check = (name, rows) => {
    const { instructions } = inspect(raw, 'OptimizeAStar', name);
    for (const [offset, op, ...args] of rows) {
      assert.deepEqual(instructions.find(r => r.offset === offset), { offset, op, args });
    }
  };
  check('find', [
    [204, 'iffalse', 227], [217, 'constructprop', 'Point', 2], [220, 'constructprop', 'Array', 1],
    [223, 'constructprop', 'Path', 1], [226, 'returnvalue'],
    [745, 'getlocal1'], [746, 'getlocal2'], [750, 'callproperty', 'getPath', 3],
  ]);
  check('getPath', [
    [116, 'jump', 183], [144, 'callproperty', 'unshift', 1], [152, 'getproperty', 'm_fatherList'],
    [188, 'getlocal1'], [189, 'equals'], [190, 'not'], [194, 'iftrue', 205],
    [201, 'getlocal2'], [202, 'equals'], [203, 'not'], [205, 'iftrue', 120],
  ]);
});

test('出口边界严格小于 200，正好到达与越过最后路点分开结算', () => {
  const motion = createBanditControl(board, 'subgrid');
  const make = speed => wolf(11.8, 5, [[11, 5], [12, 5]], speed);
  const unit = make(17.8);
  assert.equal(motion.atExit(unit), false);
  assert.equal(motion.forward(unit, 1, assert.fail), false);
  assert.equal(unit.x, 11.817);
  assert.equal(motion.atExit(unit), true);
  assert.equal(motion.atExit(wolf(11.88, 4.84, [[12, 5]], 1)), false);
  const exact = make(200);
  assert.equal(motion.forward(exact, 1, assert.fail), false);
  assert.equal(exact.x, 12);
  assert.equal(motion.atExit(exact), true);
  assert.equal(motion.forward(make(201), 1, assert.fail), true);
});

test('仅改出口判定时保留连续插值，落在出口上不会读取越界路段', () => {
  const motion = createBanditControl(board, 'exit-first');
  const unit = wolf(11.8, 5, [[11, 5], [12, 5]], 17.8);
  unit.progress = .8;
  assert.equal(motion.atExit(unit), false);
  assert.equal(motion.forward(unit, 1, w => { w.x = 11 + w.progress; }), false);
  assert.equal(unit.x, 11.8178);
  assert.equal(motion.atExit(unit), true);
  const exact = wolf(11, 5, [[11, 5], [12, 5]], 1000);
  assert.equal(motion.forward(exact, 1, assert.fail), false);
  assert.equal(exact.x, 12);
});

test('转弯用剩余步长，击退换路后仅 direct 跳过回格心段', () => {
  for (const variant of ['subgrid', 'direct']) {
    const motion = createBanditControl(board, variant);
    const w = wolf(1.99, 4, [[1, 4], [2, 4], [2, 3]], 20.7);
    assert.equal(motion.forward(w, 1, assert.fail), false);
    assert.deepEqual([w.x, w.y], [2, 3.989]);
    Object.assign(w, wolf(2.1, 4.2, [[2 + 1 / Math.sqrt(5), 4 + 2 / Math.sqrt(5)], [2, 4], [3, 4]], 10.7), { approach: true });
    assert.equal(motion.forward(w, 2, assert.fail), false);
    assert.deepEqual([w.x, w.y], variant === 'direct' ? [2.1, 4.189] : [2.089, 4.2]);
    assert.equal(w.route.length, 3);
    Object.assign(w, wolf(11.8, 5, [[11, 5], [12, 5]], 10));
    assert.equal(motion.forward(w, 3, assert.fail), false);
    assert.equal(w.x, 11.81);
  }
});

test('配对只计算完整、可达的波次，拒绝不同批次', () => {
  const row = { samples: 5, waveDigest: 'same', variant: 'baseline' };
  const before = { ...row, failed: [{ i: 0, termination: 'complete' }, { i: 2, termination: 'frame-limit', pending: 1 }] };
  const after = { ...row, failed: [{ i: 1, termination: 'complete' }, { i: 3, termination: 'no-progress' },
    { i: 4, termination: 'complete', noRoute: 1 }] };
  assert.deepEqual(compare(before, after), { from: 'baseline', gained: [0], lost: [1], excluded: [2, 3, 4] });
  assert.throws(() => compare(before, { ...after, waveDigest: 'other' }), /Wave mismatch/);
  assert.throws(() => compare(before, { ...after, samples: 4 }), /Wave mismatch/);
});

test('临时插桩要求唯一标记和受支持地形，兼容 CRLF', async () => {
  const code = fs.readFileSync(battleFile, 'utf8').replace(/\r?\n/g, '\r\n');
  assert.match(instrumentMovement(code, 'direct'), /banditMotion.forward/);
  assert.throws(() => instrumentMovement(code + code, 'direct'), /marker/);
  assert.throws(() => instrumentMovement(code.replace('let arrived = false;', ''), 'subgrid'), /marker/);
  assert.throws(() => createBanditControl({ ...board, terrain: [[41]] }, 'direct'), /terrain/);
  await assert.rejects(run(1, 'other'), /variant/);
  await assert.rejects(run(0), /samples/);
});

test('真实 22-01 首波四组共用队列与种子，保留击退并隔离正式源码', async () => {
  const before = fs.readFileSync(battleFile);
  const rows = await run(1);
  assert.deepEqual(rows.map(r => r.variant), ['baseline', 'exit-first', 'subgrid', 'direct']);
  assert.ok(rows.every(r => r.samples === 1 && r.waveDigest === rows[0].waveDigest && r.banditShifts > 0));
  for (const r of rows) {
    assert.equal(r.pending + r.noRoute, 0);
    assert.equal(r.wins + r.failed.length, 1);
    assert.equal(r.banditExits.length, r.leaksByWolf.shanzeil ?? 0);
  }
  assert.deepEqual(fs.readFileSync(battleFile), before);
});
