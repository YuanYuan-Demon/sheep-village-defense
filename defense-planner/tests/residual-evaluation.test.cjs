'use strict';
const Battle = require('../src/simulation/battle.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');
const B = Battle, S = Stability, L = LayoutSolver;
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

test('烈焰熔炉旧终止策略真实关底未结算 BOSS 保留生命值与进度，不误判为零漏胜利', async () => {
  const board = structuredClone(require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json'));
  board.limits = { ...board.limits, samples: 1, randomBossSamples: 1, bossSamples: 1 };
  const { boss } = await S.evaluateLayout(board, undefined, { terminationPolicy: 'legacy' });
  assert.equal(boss.stats.waves, 1);
  assert.equal(boss.stats.wins, 0);
  assert.equal(boss.stats.leaks, 0);
  assert.equal(boss.stats.pending, 1);
  assert.equal(boss.stats.pendingUnits, 1);
  assert.equal(boss.stats.pendingBosses, 1);
  assert.ok(boss.stats.pendingHP > 0);
  assert.ok(boss.stats.pendingProgress >= 0 && boss.stats.pendingProgress <= 1);
  assert.equal(boss.stats.frameLimitWaves, 1);
});

test('真实限时正式复测拒绝同胜率廉价弱阵并接受更强高价阵', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n.......#\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 1000, gems: {}, supports: false, samples: 2,
    randomBossSamples: 0, bossSamples: 0, searchSeconds: 1, profile: true };
  let time = 0, phase = 'reference';
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', () => phase === 'weak'
    ? { leaks: 2, leakHP: 2000, pending: 0, minMargin: 0 }
    : { leaks: 0, leakHP: 0, pending: 1, pendingUnits: 1,
      pendingHP: phase === 'reference' ? 100 : 10, termination: 'frame-limit', minMargin: 0 });
  const strongCells = { C2: { type: 'shaota', level: 2 } };
  t.mock.method(L, 'evolve', async (candidate, _, rules, check, verify) => {
    phase = 'weak';
    assert.equal(await verify({ ...candidate, cells: {} }), false);
    phase = 'strong';
    assert.equal(await verify({ ...candidate, cells: strongCells }), true);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'economy' }, caps, .99);
  assert.deepEqual(result.board.cells, strongCells);
  assert.equal(result.review.stats.wins, 0);
  assert.equal(result.review.stats.pendingHP, 20);
  assert.equal(result.timed.metTarget, false);
  assert.equal(result.timed.reviewed, 3);
  assert.deepEqual(result.timed.profile.convergence.at(-1).residualRates, [0, 1, 10]);
});

test('临近硬上限时待转生的 BOSS 按子单位默认倍率计算剩余血量', () => {
  const board = { width:4, height:2, terrain:[[31,10,10,32],[10,10,10,10]],
    cells:{ B2:{ type:'xiangqianta',level:1,gem:'huang4' } } };
  const plan = B.prepare(board);
  Object.assign(plan.roster[0], { damage:100000, range:4, cooldown:1 });
  const config = { score:0, baseLevel:1, difficulty:1.3, spacing:99990, randomBossIndex:1 };
  const events = [];
  const result = B.simulate(plan, ['xiaohuil','daomu6'], { ...config, onEvent:e=>events.push(e) });
  assert.equal(result.termination,'frame-limit');
  assert.deepEqual([result.leaks,result.pendingBosses,result.pendingUnits],[0,1,1]);
  assert.equal(events.find(e=>e.type==='spawn'&&e.id==='daomu6').hp,421);
  assert.ok(events.some(e=>e.type==='pending'&&e.id==='daomu6'&&e.rebornAt>result.frames));
  assert.equal(result.pendingHP,900+450+108);
});
