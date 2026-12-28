'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/evaluation/stability.ts');
const B = require('../src/simulation/battle.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const { prepareReview, reviewSeeds } = require('../src/evaluation/formal-review.ts');

function setup(t, samples = 20) {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##..####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  board.searchMode = 'timed';
  const caps = { samples, randomBossSamples: 0, bossSamples: 0, silver: 110, gems: {},
    searchSeconds: 1, searchSeed: 3, profile: true };
  const time = { now: 0, cost: 1, calls: 0 };
  t.mock.method(performance, 'now', () => time.now);
  t.mock.method(B, 'simulate', (_plan, _order, { combatSeed }) => {
    time.now += time.cost;
    time.calls++;
    return { leaks: time.pass ? 0 : 1, pending: 0, leakHP: time.pass ? 0 : (combatSeed % 99) / 10, minMargin: 0, frames: 17 };
  });
  const session = {};
  const run = (input = board, limits = caps, target = 1, signal, batch) => {
    time.now = 0;
    return S.search(input, limits, target, undefined, undefined, signal, undefined, session, batch);
  };
  return { board, caps, time, session, run };
}

test('多次限时从已计入的最后一波续算，结果与同序完整评估严格一致，缓存命中后重建失败路线', async t => {
  const { board, caps, time, run } = setup(t);
  const expected = await S.evaluateLayout({ ...board, limits: caps });
  let diagnosed = 0;
  t.mock.method(LayoutSolver, 'evolve', async (candidate, _, rules) => {
    const before = time.calls;
    const quick = { power: [1], paths: [{ entrance: 0, group: { air: false } }] };
    await rules.focusCandidate({ board: candidate, quick, routes: S.canEvaluate(candidate) });
    diagnosed += time.calls - before;
  });
  time.cost = 125;
  for (const count of [0, 8]) {
    const result = await run();
    assert.equal(result.review, null);
    assert.equal(result.timed.reviewed, 0);
    assert.equal(result.timed.reusedWaves, count);
    assert.equal(result.timed.reviewWaves, 8);
    assert.equal(result.timed.resumableWaves, count + 8);
    assert.equal(result.timed.profile.reviews.interrupted, 1);
  }
  time.cost = 1;
  const complete = await run();
  assert.equal(complete.timed.reviewWaves, 4);
  assert.equal(complete.timed.reusedWaves, 16);
  assert.deepEqual(complete.review, expected);
  complete.review.stats.wins = 19;
  const warm = await run();
  assert.deepEqual(warm.review, expected);
  assert.equal(warm.timed.reviewWaves, 0);
  assert.equal(warm.timed.reusedWaves, 20);
  assert.equal(warm.timed.profile.sources['参考阵'].reviewWaves, 0);
  assert.equal(diagnosed, 16);
});

test('最后一波触达截止线仍未验证，下次核验才可达标，目标、预算和库存重新检查', async t => {
  const { board, caps, time, run } = setup(t, 4);
  t.mock.method(LayoutSolver, 'evolve', async () => {});
  board.searchMode = 'economy';
  board.cells.C2.gem = 'hong1';
  caps.gems = { hong1: 1 };
  time.cost = 250;
  const cold = await run(board, caps, 0);
  assert.equal(cold.timed.metTarget, false);
  assert.equal(cold.review, null);
  assert.equal(cold.timed.resumableWaves, 4);
  const accepted = await run(board, caps, 0);
  assert.equal(accepted.timed.metTarget, true);
  assert.equal(accepted.timed.reusedWaves, 4);
  const strict = await run(board, caps, 1);
  assert.equal(strict.timed.metTarget, false);
  assert.equal(strict.timed.reusedWaves, 4);
  for (const limits of [{ ...caps, silver: 1 }, { ...caps, gems: {} }]) {
    const invalid = await run(board, limits);
    assert.equal(invalid.timed.reusedWaves, 0);
    assert.equal(invalid.review, null);
    assert.equal(invalid.board, null);
    await run();
  }
});

test('地图、障碍、地形、积分、布局、样本数量和正式种子变化使旧统计失效', async t => {
  const { board, caps, run, session } = setup(t, 3);
  t.mock.method(LayoutSolver, 'evolve', async () => {});
  const modified = [
    { ...board, scenario: { ...board.scenario, score: board.scenario.score - 1 } },
    { ...board, scenario: { ...board.scenario, map: 'm2', score: 0 } },
    { ...board, barrierCells: ['D2'] },
    { ...board, terrain: S.parseTerrain('S......E\n##...###\n########') },
    { ...board, cells: { C2: { type: 'wall' } } },
  ];
  for (const variant of modified) {
    await run();
    const result = await run(variant);
    assert.equal(result.timed.reusedWaves, 0);
    assert.equal(result.timed.reviewWaves, 3);
  }
  await run();
  assert.equal((await run(board, { ...caps, samples: 4 })).timed.reviewWaves, 4);
  await run();
  const seed = reviewSeeds.ordinary;
  try {
    reviewSeeds.ordinary++;
    assert.equal((await run()).timed.reviewWaves, 3);
  } finally { reviewSeeds.ordinary = seed; }
  await run();
  session.scope = 'old-engine';
  assert.equal((await run()).timed.reviewWaves, 3);
  const snapshot = structuredClone(session);
  await assert.rejects(run(board, caps, 1, AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(session, snapshot);
  assert.equal((await run(board, { ...caps, alnsStrategy: 'legacy' })).timed.reusedWaves, undefined);
  assert.deepEqual(session, snapshot);
});

test('空阵首个候选被打断后直接续算，另一个搜索会话保持独立', async t => {
  const { board, caps, run, time } = setup(t, 5);
  const empty = { ...board, cells: {} };
  let generated = 0;
  t.mock.method(LayoutSolver, 'evolve', async (_b, _c, rules, _check, verify) => {
    if (rules.verifiedStatus().key) return;
    generated++;
    await verify(board);
  });
  time.cost = 300;
  const first = await run(empty);
  assert.equal(first.review, null);
  assert.deepEqual(first.board.cells, {});
  assert.equal(first.timed.resumableWaves, 4);
  const resumed = await run(empty, { ...caps, searchSeed: 12 });
  assert.deepEqual(resumed.board.cells, board.cells);
  assert.equal(resumed.timed.reviewWaves, 1);
  assert.equal(generated, 1);
  time.now = 0;
  const isolated = await S.search(empty, caps, 1);
  assert.equal(isolated.review, null);
  assert.equal(generated, 2);
});

test('并行批次到时整批保存，三类统计按原编号归并', async t => {
  const { run, time, session } = setup(t);
  const board = structuredClone(require('../layouts/呼噜噜村-玩家挂机阵6w.json'));
  board.searchMode = 'timed';
  board.baseline = {};
  const caps = { ...board.limits, samples: 20, randomBossSamples: 4, bossSamples: 3, searchSeconds: 1 };
  const expected = await prepareReview(board, caps)(board);
  const batches = [];
  const batch = async (_candidate, waves) => {
    batches.push(waves.length);
    const results = waves.map(wave => B.simulate(null, wave.order, wave));
    time.now += 480;
    return results;
  };
  t.mock.method(LayoutSolver, 'evolve', async () => {});
  const first = await run(board, caps, 1, undefined, batch);
  assert.equal(first.review, null);
  assert.equal(first.timed.resumableWaves, 15);
  assert.equal(first.timed.reviewWaves, 15);
  assert.deepEqual(batches, [3, 4, 8]);
  const resumed = await run(board, caps, 1, undefined, batch);
  assert.deepEqual(resumed.review, expected);
  assert.equal(resumed.timed.reviewWaves, 12);
  assert.equal(resumed.timed.reusedWaves, 15);
  assert.deepEqual(batches, [3, 4, 8, 8, 4]);
  assert.equal(session.pending, undefined);
});

test('只剩约一轮完整复测时提前调度，已验证阵和未完成挑战者分开保存', async t => {
  const { run, board, caps, time } = setup(t, 4);
  const other = { ...board, cells: { C2: { type: 'wall' } } };
  time.cost = 100;
  time.pass = true;
  let attempts = 0;
  t.mock.method(LayoutSolver, 'evolve', async (_b, _caps, rules, _check, verify) => {
    if (attempts++) return;
    assert.equal(rules.reviewDue(), false);
    time.now = 560;
    assert.equal(rules.reviewDue(), true);
    time.now = 750;
    await verify(other);
  });
  const first = await run();
  assert.deepEqual(first.board.cells, board.cells);
  assert.equal(first.timed.reviewed, 1);
  assert.equal(first.timed.resumableWaves, 3);
  const warm = await run(board, caps);
  assert.equal(warm.timed.reusedWaves, 7);
  assert.equal(warm.timed.reviewWaves, 1);
  assert.equal(warm.timed.reviewed, 2);
});

test('页面载入胜出阵后，下一次搜索保留该阵并继续挑战者的复测', async t => {
  const { run, board, time } = setup(t, 4);
  time.pass = true;
  time.cost = 100;
  const original = { ...board, cells: {} };
  const challenger = { ...board, cells: { C2: { type: 'wall' } } };
  let calls = 0;
  t.mock.method(LayoutSolver, 'evolve', async (_b, _caps, _rules, _check, verify) => {
    if (calls++) return;
    assert.ok(await verify(board));
    time.now = 750;
    await verify(challenger);
  });
  const first = await run(original);
  assert.deepEqual(first.board.cells, board.cells);
  const applied = { ...first.board, searchMode: 'timed', searchReference: first.board.cells };
  const resumed = await run(applied);
  assert.equal(resumed.timed.reusedWaves, 7);
  assert.equal(resumed.timed.reviewWaves, 1);
  assert.deepEqual(resumed.board.cells, challenger.cells);
});

test('优先探针在原始前缀外中断，不把探针单独累计为完成样本', async t => {
  const { board, caps } = setup(t);
  const review = prepareReview(board, caps);
  const failures = [];
  const expected = await review(board, undefined, (_l, wave) => failures.push(wave));
  const prefix = { failed: [[], [], []], elapsed: [0, 0, 0] };
  let calls = 0;
  await assert.rejects(review.progressive(board, [0, 1, 2], () => {
    if (++calls === 5) throw Error('stop');
  }, undefined, { priorityWaves: [failures[19]], prefix }), /stop/);
  assert.equal(prefix.partial[0].waves, 4);
  let resumed = 0;
  const result = await review.progressive(board, [0, 1, 2], () => { resumed++; }, undefined, {
    prefix: structuredClone(prefix), priorityWaves: [failures[0], failures[19]],
    onWave(partial, totals) { assert.ok(partial[0].waves <= totals[0]); },
  });
  assert.deepEqual(result, expected);
  assert.equal(resumed, 16);
});
