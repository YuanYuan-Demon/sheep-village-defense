'use strict';
const Battle = require('../src/simulation/battle.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, workload } = require('../scripts/benchmark.cjs');
const B = Battle;
const S = Stability;

test('性能基准参数和卡西村大样本配置固定，评估模式使用已有合法阵', () => {
  const options = parse(['--case', 'kaxi-22k-large', '--seed', '0', '--seconds', '60']);
  assert.equal(options.seed, 0);
  assert.throws(() => parse(['--seed', '-1']));
  assert.throws(() => parse(['--seconds', '0']));
  assert.throws(() => parse(['--case', 'unknown']));
  const { board, caps } = workload(options.case, 'timed');
  assert.deepEqual(board.cells, {});
  assert.deepEqual([caps.samples, caps.randomBossSamples, caps.bossSamples], [2048, 256, 128]);
  const review = workload(options.case, 'review');
  assert.ok(S.withinBudget(B.budget(review.board.cells), review.caps));
});

test('限时性能统计区分完整复测、数学筛除、重复和中断，且不改变结果', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 128, randomBossSamples: 0, bossSamples: 0,
    searchSeconds: 1, searchSeed: 12345 };
  let time = 0, simulations = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', () => {
    const pass = simulations++ < caps.samples;
    time++;
    return { leaks: pass ? 0 : 1, pending: 0, leakHP: pass ? 0 : 10, minMargin: 1 };
  });
  t.mock.method(LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    assert.equal(await verify({ ...candidate, cells: {} }, false, '测试算子'), false);
    assert.equal(await verify({ ...candidate, cells: {} }, false, '测试算子'), false);
    time = 1000;
    await verify({ ...candidate, cells: { C2: { type: 'wall' } } }, false, '测试算子');
  });
  const source = { ...board, searchMode: 'timed' };
  const plain = await S.search(source, caps, .99);
  assert.equal(plain.timed.profile, undefined);
  time = 0; simulations = 0;
  const result = await S.search(source, { ...caps, profile: true }, .99);
  const { profile, ...timed } = result.timed;
  assert.deepEqual(timed, plain.timed);
  assert.deepEqual(result.review, plain.review);
  assert.deepEqual(result.board, plain.board);
  assert.deepEqual(profile.reviews, { calls: 4, complete: 1, screened: 1, duplicate: 1, invalid: 0, interrupted: 1, improved: 1 });
  assert.equal(profile.sources['参考阵'].reviewWaves, 128);
  assert.equal(profile.sources['测试算子'].reviewWaves, 1);
  assert.equal(profile.sources['测试算子'].improvements, 0);
  assert.equal(profile.stages.reviewMs, 129);
  assert.deepEqual(profile.reviewScheduling, { priorityWaves: 0, mathematicalRejected: 1, statisticalRejected: 0, costRejected: 0 });
  await assert.rejects(S.search(source, { ...caps, searchSeed: -1 }, .99), /搜索种子/);
});

test('真实限时调度的算子归因、训练与复测计数守恒，种子零有效', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  let tick = 0;
  t.mock.method(performance, 'now', () => tick);
  t.mock.method(B, 'simulate', () => ({ leaks: 0, pending: 0, leakHP: 0, minMargin: 1 }));
  const caps = { silver: 200, gems: {}, supports: false, samples: 4,
    randomBossSamples: 0, bossSamples: 0, searchSeconds: 1, searchSeed: 0, profile: true };
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99, () => { tick++; });
  const { profile, ...timed } = result.timed;
  const sources = Object.values(profile.sources);
  const sum = key => sources.reduce((total, source) => total + source[key], 0);
  assert.equal(profile.searchSeed, 0);
  assert.ok(sum('calls') > 0);
  assert.ok(sources.every(source => source.legal <= source.generated));
  assert.equal(sum('trained'), timed.tested);
  assert.equal(sum('trainingWaves'), timed.trainingWaves);
  assert.equal(sum('reviewCalls'), profile.reviews.calls);
  assert.equal(sum('reviewWaves'), timed.reviewWaves);
  assert.equal(sum('completedReviews'), timed.reviewed);
  assert.equal(sum('improvements'), profile.reviews.improved);
  assert.equal(sum('trainingMs'), profile.stages.trainingMs);
  assert.equal(sum('reviewMs'), profile.stages.reviewMs);
  assert.equal(sum('operatorMs'), profile.stages.operatorMs);
  assert.equal(timed.timedOut, true);
  assert.ok(result.review);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
});


test('复测优先重放历史失败波且不重复仿真，完整报告保持原始样本顺序', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n.......#\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 80, randomBossSamples: 0, bossSamples: 0,
    searchSeconds: 1, profile: true };
  const waves = S.sampleWaves(B.maps.m1, caps.samples, 0x0cb715e1);
  const indices = new Map(waves.map((wave, index) => [wave.combatSeed, index]));
  let time = 0, candidateIndex = 0;
  const played = [[], [], []];
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', (_, __, { combatSeed }) => {
    const i = indices.get(combatSeed);
    played[candidateIndex].push(i);
    const fail = candidateIndex === 0 ? i === 79 : candidateIndex === 1 ? i === 79 || i === 0 : false;
    return { leaks: fail ? 1 : 0, pending: 0, leakHP: fail ? 10 : 0, minMargin: 1 + i / 100 };
  });
  t.mock.method(LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    candidateIndex = 1;
    assert.equal(await verify({ ...candidate, cells: {} }), false);
    candidateIndex = 2;
    assert.equal(await verify({ ...candidate, cells: { B2: { type: 'wall' } } }), true);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.deepEqual(played[1], [79, 0]);
  assert.equal(played[2].length, caps.samples);
  assert.equal(new Set(played[2]).size, caps.samples);
  assert.ok(played[2].slice(0, 2).includes(79));
  assert.equal(result.timed.reviewWaves, 162);
  assert.equal(result.timed.reviewed, 2);
  assert.equal(result.timed.profile.reviewScheduling.mathematicalRejected, 1);
  const expected = await S.evaluateLayout({ ...result.board, limits: caps });
  assert.deepEqual(result.review, expected);
});

test('逐波剪枝不把最低成本模式的普通目标误当作逐类胜场不退步', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 10, randomBossSamples: 0, bossSamples: 0,
    searchSeconds: 1, profile: true };
  let time = 0, candidate = false, played = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', () => {
    const fail = candidate && played++ === 0;
    return { leaks: fail ? 1 : 0, pending: 0, leakHP: fail ? 10 : 0, minMargin: 1 };
  });
  t.mock.method(LayoutSolver, 'evolve', async (board, _, rules, check, verify) => {
    candidate = true;
    assert.equal(await verify({ ...board, cells: {} }), true);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'economy' }, caps, .9);
  assert.deepEqual(result.board.cells, {});
  assert.equal(result.review.stats.wins, 9);
  assert.equal(result.timed.reviewWaves, 20);
  assert.equal(result.timed.profile.reviewScheduling.mathematicalRejected, 0);
});


test('三类波型按剩余失败容限调度，随机 BOSS 首波失败立即淘汰', async t => {
  const board = S.loadBoard('m2A');
  board.cells = { F2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 4, randomBossSamples: 3, bossSamples: 2,
    searchSeconds: 1, profile: true };
  let time = 0, candidate = false, ordinary = 0;
  const played = [];
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', (_, __, config) => {
    const mode = config.bossWave ? 'boss' : config.randomBossIndex !== undefined ? 'mixed' : 'ordinary';
    if (candidate) played.push(mode);
    const fail = candidate ? mode === 'mixed' : mode === 'ordinary' && ordinary++ === 0;
    return { leaks: fail ? 1 : 0, pending: 0, leakHP: fail ? 10 : 0, minMargin: 1 };
  });
  t.mock.method(LayoutSolver, 'evolve', async (board, _, rules, check, verify) => {
    candidate = true;
    assert.equal(await verify({ ...board, cells: {} }), false);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.deepEqual(played, ['mixed']);
  assert.deepEqual([result.review.stats.wins, result.review.randomBoss.stats.wins, result.review.boss.stats.wins], [3, 3, 2]);
  assert.equal(result.timed.reviewWaves, 10);
  assert.equal(result.timed.profile.reviewScheduling.mathematicalRejected, 1);
});

test('未结算单位与漏狼同样触发逐波剪枝', async t => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 64, randomBossSamples: 0, bossSamples: 0,
    searchSeconds: 1, profile: true };
  let time = 0, candidate = false;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', () => ({ leaks: 0, pending: candidate ? 1 : 0, leakHP: 0, minMargin: 1 }));
  t.mock.method(LayoutSolver, 'evolve', async (board, _, rules, check, verify) => {
    candidate = true;
    assert.equal(await verify({ ...board, cells: {} }), false);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.equal(result.timed.reviewWaves, 65);
  assert.equal(result.timed.profile.reviewScheduling.mathematicalRejected, 1);
  assert.equal(result.review.stats.pending, 0);
});

test('复杂地图基准使用玩家真实总造价和库存，支持旧/新调度对照', () => {
  for (const [name, map, silver] of [['aiyier-32w', 'm5', 378716], ['andiya-10w', 'm3', 105196]]) {
    const { board, caps } = workload(name, 'timed');
    assert.equal(board.scenario.map, map);
    assert.equal(B.budget(board.cells).total, silver);
    assert.equal(caps.silver, silver);
    assert.ok(S.withinBudget(B.budget(board.cells), caps));
  }
  assert.equal(parse(['--strategy', 'legacy']).strategy, 'legacy');
  assert.equal(parse(['--cost', 'work', '--samples', '8']).samples, 8);
  assert.throws(() => parse(['--strategy', 'unknown']));
  assert.equal(parse(['--disable-ucb'])['disable-ucb'], true);
});
