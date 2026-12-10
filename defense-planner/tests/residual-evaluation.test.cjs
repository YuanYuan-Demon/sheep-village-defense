'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');
const B = globalThis.Battle, S = globalThis.Stability, L = globalThis.LayoutSolver;
const stats = (wins, extra = {}) => ({ waves: 10, wins, pending: 0, leaks: 0, leakHP: 0, ...extra });
const entry = (cost, mode) => ({ cost, modes: [mode, null, null] });
const deficit = (modes, target) => {
  const d = modes.map((s, i) => s?.waves ? Math.max(0, (i ? 1 : target) - s.wins / s.waves) : 0);
  return { worst: Math.max(...d), total: d.reduce((a,b) => a+b, 0) };
};
const train = (e, verified = false) => L.trainingState({ cost: e.cost, training: e.modes[0] }, .99, 1000, deficit, true, verified);

test('未达标且零漏率相同，正式与训练均优先残余防守而非低价', () => {
  const strong = entry(900, stats(0, { leaks: 10, leakHP: 1000 }));
  const cheap = entry(10, stats(0, { leaks: 200, leakHP: 1000000 }));
  assert.ok(S.compareCandidates(strong, cheap, .99) < 0);
  assert.ok(S.compareEconomy(strong, cheap, .99) < 0);
  assert.ok(L.compareTrainingStates(train(strong), train(cheap)) < 0);
  assert.ok(S.compareEconomy(entry(100, strong.modes[0]), strong, .99) < 0);
  const higherWins = entry(1000, stats(1, { leaks: 1000, leakHP: 1e9 }));
  assert.ok(S.compareEconomy(higherWins, strong, .99) < 0);
});

test('未结算与漏狼按同一残余威胁评价，不奖励提前放狼', () => {
  const held = entry(100, stats(0, { pending: 10, pendingUnits: 10, pendingBosses: 10, pendingHP: 100 }));
  const leaked = entry(100, stats(0, { leaks: 10, bossLeaks: 10, leakHP: 1000 }));
  assert.ok(S.compareEconomy(held, leaked, .99) < 0);
  assert.ok(L.compareTrainingStates(train(held), train(leaked)) < 0);
  assert.equal(S.compareCandidates(held, entry(100, stats(0, { leaks: 10, bossLeaks: 10, leakHP: 100 })), .99), 0);
  const moreBoss = entry(1, stats(0, { pending: 1, pendingUnits: 11, pendingBosses: 11, pendingHP: 1 }));
  assert.ok(S.compareEconomy(held, moreBoss, .99) < 0);
  const old = stats(0, { pending: 4, leaks: 3, leakHP: 10 });
  assert.deepEqual(L.residualThreat(old), [0,7,10]);
});

test('正式达标后仅 economy 以成本优先，训练仍需正式达标门槛', () => {
  const strong = entry(900, stats(99, { waves: 100, leaks: 1, leakHP: 10 }));
  const cheap = entry(100, stats(99, { waves: 100, leaks: 1, leakHP: 100 }));
  assert.ok(S.compareCandidates(strong, cheap, .99) < 0);
  assert.ok(S.compareEconomy(cheap, strong, .99) < 0);
  assert.ok(L.compareTrainingStates(train(strong), train(cheap)) < 0);
  assert.ok(L.compareTrainingStates(train(cheap, true), train(strong, true)) < 0);
});

test('战斗帧上限保留未出场单位的生命值与随机 BOSS 身份', () => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  const plan = B.prepare(board);
  const config = { score: 39, difficulty: 1.3, spacing: 100001, randomBossIndex: 1 };
  const result = B.simulate(plan, ['xiaohuil', 'dahuil'], config);
  assert.equal(result.termination, 'frame-limit');
  assert.equal(result.pending, 1);
  assert.equal(result.pendingUnits, 1);
  assert.equal(result.pendingBosses, 1);
  assert.ok(result.pendingHP > 0);
  assert.equal(result.pendingProgress, 0);
  assert.equal(result.leaks, 1);
  const settled = B.simulate(plan, ['xiaohuil'], { ...config, randomBossIndex: undefined });
  assert.equal(settled.termination, 'complete');
  assert.equal(settled.pendingUnits, 0);
  assert.equal(settled.pendingHP, 0);
});

test('正式报告分别聚合未结算波次数与单位数、BOSS、HP，胜负不变', async t => {
  const board = S.loadBoard('m1');
  board.limits = { ...board.limits, samples: 2, randomBossSamples: 0, bossSamples: 0 };
  t.mock.method(B, 'simulate', () => ({ leaks: 1, leakHP: 7, bossLeaks: 0, pending: 3,
    pendingUnits: 2, pendingBosses: 1, pendingHP: 50, pendingProgress: .5, termination: 'frame-limit', minMargin: 0 }));
  const { stats: report } = await S.evaluateLayout(board);
  assert.deepEqual([report.waves, report.wins, report.pending, report.pendingUnits, report.pendingBosses,
    report.pendingHP, report.pendingProgress, report.frameLimitWaves], [2,0,2,4,2,100,1,2]);
  assert.deepEqual(L.residualThreat(report), [2,6,114]);
});
