'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { workload } = require('../scripts/benchmark.ts');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');
const Neighborhoods = require('../src/optimizer/solver-neighborhoods.ts');
const Evaluation = require('../src/optimizer/solver-evaluation.ts');
const { sampleWaves, sampleRandomBossWaves, sampleBossWaves } = require('../src/evaluation/wave-sampling.ts');
const { trialScreen, formalProbes } = require('../src/evaluation/refinement-screening.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { canImproveRefinement, improvesRefinement } = require('../src/evaluation/defense-objective.ts');
const { stats, addResult } = require('../src/evaluation/evaluation-stats.ts');

const wave = (overrides = {}) => ({ leaks: 0, pending: 0, leakHP: 0, minMargin: .3, frames: 1, ...overrides });
function report([stats, mixed, final]) {
  return { stats, randomBoss: { stats: mixed }, boss: { stats: final } };
}
function count(...results) {
  const value = stats();
  for (const result of results) addResult(value, result);
  return value;
}

test('补强分段上界保留所有仍有可能严格改善的候选，包括残余威胁、余量和缺席波型', () => {
  const results = [
    wave(), wave({ minMargin: .35 }), wave({ leaks: 1, leakHP: 50 }),
    wave({ leaks: 1, bossLeaks: 1, leakHP: 40 }),
    wave({ pending: 1, pendingUnits: 2, pendingBosses: 1, pendingHP: 30 }),
  ];
  const modes = results.flatMap(a => results.map(b => ({ prefix: count(a), full: count(a, b) })));
  for (const base of modes) for (const mixed of [null, count(results[0], results[3])]) {
    const best = report([base.full, mixed, count(results[0], results[2])]);
    for (const a of modes) for (const b of modes) {
      const end = [a.full, mixed, b.full];
      const improved = improvesRefinement(report(end), best);
      assert.equal(canImproveRefinement(end, best), improved);
      if (improved) {
        assert.ok(canImproveRefinement([a.prefix, mixed, b.prefix], best));
        assert.ok(canImproveRefinement([a.full, mixed && stats(), b.prefix], best));
      }
    }
  }
  const best = report([count(wave(), wave()), null, null]);
  assert.equal(canImproveRefinement([count(wave({ minMargin: .31 })), null, null], best), false);
  assert.ok(canImproveRefinement([count(wave({ minMargin: .32 })), null, null], best));
});

function formalSeeds(map) {
  return new Set([
    ...sampleWaves(map, 32, reviewSeeds.ordinary),
    ...sampleRandomBossWaves(map, 16, reviewSeeds.randomBoss),
    ...sampleBossWaves(map, 8, reviewSeeds.boss),
  ].map(w => w.combatSeed));
}

function setup(t, proposals) {
  const { board, caps } = workload('kaxi-22k', 'review');
  const formal = formalSeeds(B.maps[board.scenario.map]);
  Object.assign(caps, { silver: B.budget(board.cells).total, samples: 32, randomBossSamples: 16, bossSamples: 8 });
  const id = b => board.cells.H2.level - b.cells.H2.level;
  const variants = proposals.map(delta => ({ ...board, cells: { ...board.cells,
    H2: { ...board.cells.H2, level: board.cells.H2.level - delta },
  } }));
  t.mock.method(Neighborhoods, 'create', () => [variants.slice(0, 4), variants.slice(4)]
    .map(group => ({ propose: (_, round) => round === 1 ? group : [] })));
  return { board, caps, id, formal, run: checkpoint => S.search({ ...board, searchMode: 'refine' }, caps, .99, checkpoint) };
}

test('补强初筛和正式复测分别止损，未结算或最小余量不足的阵不能覆盖完整胜者', async t => {
  const { run, id, formal } = setup(t, [1, 2, 3, 4, 5, 6]);
  const reviewed = new Map(), screened = new Map();
  t.mock.method(B, 'simulate', (plan, order, config) => {
    const i = id(plan.board);
    if (formal.has(config.combatSeed)) {
      reviewed.set(i, (reviewed.get(i) ?? 0) + 1);
      if (i === 2) return wave({ pending: 1, pendingHP: 100, termination: 'frame-limit' });
      return wave({ minMargin: i === 4 ? .35 : .3 });
    }
    screened.set(i, (screened.get(i) ?? 0) + 1);
    if (i === 1) return wave({ leaks: 1, leakHP: 5 });
    return wave({ minMargin: [.3, 0, .9, .8, .7, .6, .2][i] });
  });
  const result = await run();
  assert.equal(result.tested, 6);
  assert.equal(result.improved, 1);
  assert.equal(id(result.board), 4);
  assert.equal(screened.get(1), 1);
  assert.equal(screened.get(6), 1);
  assert.equal(reviewed.get(0), 56);
  assert.equal(reviewed.get(2), 1);
  assert.ok(reviewed.get(3) < 56);
  assert.equal(reviewed.get(4), 56);
  assert.equal(reviewed.has(5), false);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('各类胜场持平时仍会完整复测并接纳残余威胁更小的补强阵', async t => {
  const { run, id, board } = setup(t, [1]);
  const late = sampleWaves(B.maps[board.scenario.map], 32, reviewSeeds.ordinary).at(-1).combatSeed;
  t.mock.method(B, 'simulate', (plan, order, config) => config.combatSeed === late
    ? wave({ leaks: 1, leakHP: id(plan.board) ? 1 : 2 }) : wave());
  const result = await run();
  assert.equal(id(result.board), 1);
  assert.equal(result.review.stats.wins, 31);
  assert.equal(result.review.stats.leakHP, 1);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('初筛控制波持平时仍按快评排位，同优先级保留先到的四阵', async t => {
  const { run, id, formal } = setup(t, [1, 2, 3, 4, 5, 6]);
  const order = new Set();
  t.mock.method(Evaluation, 'create', () => ({
    inspect: b => ({ score: id(b) === 5 ? 2 : 1, paths: [], power: [] }),
  }));
  t.mock.method(B, 'simulate', (plan, queue, config) => {
    if (formal.has(config.combatSeed)) order.add(id(plan.board));
    return wave();
  });
  const result = await run();
  assert.deepEqual([...order], [0, 5, 1, 2, 3]);
  assert.equal(result.tested, 6);
  assert.equal(result.improved, 0);
});

test('补强筛选只拦截内部淘汰标记，保留外部取消原因', async t => {
  const { run, id } = setup(t, [1]);
  const cancelled = new Error('主动取消');
  let started = false;
  t.mock.method(B, 'simulate', plan => {
    if (id(plan.board)) started = true;
    return wave();
  });
  await assert.rejects(run(() => { if (started) throw cancelled; }), error => error === cancelled);
});

test('剩余预算精调在试打持平时保留造价最低的十二阵，组合补测复用失败波前缀', async t => {
  const { board, caps } = workload('kaxi-22k', 'review');
  const original = B.budget(board.cells).total;
  Object.assign(caps, { silver: original + 1200, samples: 32, randomBossSamples: 16, bossSamples: 8 });
  const map = B.maps[board.scenario.map];
  const lost = sampleWaves(map, 32, reviewSeeds.ordinary)[0].combatSeed;
  const formal = formalSeeds(map);
  const trials = [], calls = [];
  t.mock.method(Neighborhoods, 'create', () => []);
  // Every edit reproduces the same one failure. After the first probe, the
  // optimistic defense ties the cutoff, so cost alone can reject an edit.
  t.mock.method(B, 'simulate', ({ board: candidate }, order, config) => {
    const cost = B.budget(candidate.cells).total;
    if (cost > original && (config.combatSeed === lost || !formal.has(config.combatSeed))) {
      calls.push({ id: JSON.stringify(candidate.cells), cost, seed: config.combatSeed });
    }
    return config.combatSeed === lost ? wave({ leaks: 1, leakHP: 12 }) : wave();
  });
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99, undefined, (_, stage) => {
    if (stage === '剩余预算精调') trials.push(calls.splice(0));
  });
  assert.deepEqual(result.board.cells, board.cells);
  assert.equal(result.improved, 0);
  assert.equal(result.tested, trials.length);
  // The first split-budget trial follows the twelve full-budget finalists.
  const split = trials.findIndex(row => row.some(shot => shot.id !== row[0].id));
  assert.ok(split > 12);
  const first = trials.slice(0, split);
  assert.ok(first.some(row => row.length === 1));
  assert.ok(first.every(row => row[0].seed === lost && (row.length === 1 || row.length === 33)));
  const expected = first.map(row => row[0]).sort((a, b) => a.cost - b.cost).slice(0, 12);
  assert.deepEqual(trials[split].slice(0, -1), expected);
  // One of the twelve split-budget finalists already ran all controls
  // in the first beam. All twelve still require a separate formal review.
  assert.equal(calls.length, 11 * 32 + 12);
  assert.ok(calls.slice(0, -12).every(shot => shot.seed !== lost));
  const finalists = calls.slice(-12);
  assert.ok(finalists.every(shot => shot.seed === lost));
  assert.equal(new Set(finalists.map(shot => shot.id)).size, 12);
  const controls = [...sampleWaves(map, 16, 0xa644b6c1),
    ...sampleRandomBossWaves(map, 12, 0xe7dce5c2), ...sampleBossWaves(map, 4, 0xdaded802)]
    .map(wave => wave.combatSeed).sort();
  const all = [...trials.flat(), ...calls];
  for (const { id } of finalists) {
    const tested = all.filter(shot => shot.id === id);
    assert.equal(tested.filter(shot => shot.seed === lost).length, 2);
    assert.deepEqual(tested.filter(shot => shot.seed !== lost).map(shot => shot.seed).sort(), controls);
  }
});

test('预算精调保留胜场相同、正式剩余血量更低的阵', async t => {
  const { board, caps } = workload('kaxi-22k', 'review');
  const original = B.budget(board.cells).total;
  Object.assign(caps, { silver: original + 1200, samples: 32, randomBossSamples: 16, bossSamples: 8 });
  const lost = sampleWaves(B.maps[board.scenario.map], 32, reviewSeeds.ordinary)[0].combatSeed;
  t.mock.method(Neighborhoods, 'create', () => []);
  t.mock.method(B, 'simulate', ({ board: candidate }, order, config) =>
    config.combatSeed === lost ? wave({ leaks: 1, leakHP: B.budget(candidate.cells).total > original ? 1 : 12 }) : wave());
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99);
  assert.equal(result.review.stats.wins, 31);
  assert.equal(result.review.stats.leakHP, 1);
  assert.equal(result.improved, 1);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('候选失败和击杀余量只改变后续试打顺序，统计按原波号累计并保留重复样本', async t => {
  const { board } = workload('kaxi-22k', 'review');
  const routes = B.findRoutes(board);
  const cases = sampleWaves(B.maps[board.scenario.map], 3, 19);
  const screen = trialScreen();
  let calls = [];
  let results = [wave(), wave({ pending: 1 }), wave({ minMargin: .1 })];
  t.mock.method(B, 'simulate', (_, order, config) => {
    const i = cases.findIndex(c => c.combatSeed === config.combatSeed);
    calls.push(i);
    return results[i];
  });
  assert.deepEqual(await screen(board, routes, cases, undefined, () => true), count(...results));
  assert.deepEqual(calls, [0, 1, 2]);
  calls = [];
  results = [.1, .2, .3].map(leakHP => wave({ leaks: 1, leakHP }));
  assert.notEqual(count(...results).leakHP, count(results[1], results[2], results[0]).leakHP);
  assert.deepEqual(await screen(board, routes, cases, undefined, () => true), count(...results));
  assert.deepEqual(calls, [1, 2, 0]);
  calls = [];
  const again = [...cases, cases[0]];
  const trial = await screen(board, routes, again, undefined, () => true);
  assert.equal(calls.length, again.length);
  assert.deepEqual(trial, count(...results, results[0]));
  // A fresh stage has no previous candidate's ordering or results.
  calls = [];
  results = [wave(), wave(), wave()];
  assert.deepEqual(await trialScreen()(board, routes, cases, undefined, () => true), count(...results));
  assert.deepEqual(calls, [0, 1, 2]);
});

test('正式优先波只记最近的不同样本，当前阵更早的失败仍能进入复测', () => {
  const { board } = workload('kaxi-22k', 'review');
  const cases = sampleWaves(B.maps[board.scenario.map], 514, 39);
  const history = formalProbes();
  for (const c of cases.slice(0, 512)) history.observe(c);
  history.observe(cases[0]);
  history.observe(cases[512]);
  history.observe(cases[513]);
  assert.deepEqual(history.probes([]), [...cases.slice(3, 512), cases[0], cases[512], cases[513]]);
  assert.ok(history.probes([{ wave: cases[1] }]).includes(cases[1]));
  assert.deepEqual(formalProbes().probes([]), []);
});

test('原阵超过八个失败波时保留补强样本上限，另用完整的失败记录提早淘汰退步阵', async t => {
  const { board, run, id } = setup(t, [1]);
  const ordinary = sampleWaves(B.maps[board.scenario.map], 32, reviewSeeds.ordinary).map(w => w.combatSeed);
  const candidateWaves = [];
  t.mock.method(B, 'simulate', (plan, _, config) => {
    const index = ordinary.indexOf(config.combatSeed);
    const changed = id(plan.board) === 1;
    if (changed && index >= 0) candidateWaves.push(index);
    // The candidate reduces HP in the first eight repair examples,
    // but loses all 20 known failures plus one previously safe wave.
    return index >= 12 || (index === 0 && changed)
      ? wave({ leaks: 1, leakHP: changed ? 1 : 2 }) : wave();
  });
  const result = await run();
  assert.equal(id(result.board), 0);
  assert.equal(result.review.stats.wins, 12);
  const failures = Array.from({ length: 20 }, (_, i) => 12 + i);
  assert.deepEqual(candidateWaves, [...failures.slice(0, 8), ...failures, 0]);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('预算精调同胜场改善作为备选，不能挡住原起点后续能取得的更高胜场', async t => {
  const { board, caps } = workload('kaxi-22k', 'review');
  const original = B.budget(board.cells).total;
  Object.assign(caps, { silver: original + 1200, samples: 32, randomBossSamples: 16, bossSamples: 8 });
  const lost = sampleWaves(B.maps[board.scenario.map], 32, reviewSeeds.ordinary)[0].combatSeed;
  const win = { ...board, cells: { ...board.cells, H2: { ...board.cells.H2, level: board.cells.H2.level - 1 } } };
  t.mock.method(Neighborhoods, 'create', () => [{
    propose: (entry, round) => round === 1 && entry.cost === original ? [win] : [],
  }]);
  let improvedTie = false;
  t.mock.method(B, 'simulate', ({ board: candidate }, order, config) => {
    if (config.combatSeed !== lost || candidate.cells.H2.level === win.cells.H2.level) return wave();
    const polished = B.budget(candidate.cells).total > original;
    if (polished) improvedTie = true;
    return wave({ leaks: 1, leakHP: polished ? 1 : 12 });
  });
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99);
  assert.ok(improvedTie);
  assert.equal(result.review.stats.wins, 32);
  assert.deepEqual(result.board.cells, win.cells);
  assert.equal(result.improved, 1);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('同一布局的分批试打只重用同一波对象，缺失波次照常补测，顺序与次数均保留', async t => {
  const { board } = workload('kaxi-22k', 'review');
  const routes = B.findRoutes(board);
  const cases = sampleWaves(B.maps[board.scenario.map], 3, 19);
  const screen = trialScreen();
  const reuse = new Map(), calls = [];
  const results = [.1, .2, .3].map(leakHP => wave({ leaks: 1, leakHP }));
  t.mock.method(B, 'simulate', (_, order, config) => {
    const index = cases.findIndex(c => c.combatSeed === config.combatSeed);
    calls.push(index);
    return results[index];
  });
  const trial = (waves, eligible = () => true) => screen(board, routes, waves, undefined, eligible, { reuse });
  assert.equal(await trial(cases.slice(1), () => false), null);
  assert.deepEqual(calls, [1]);
  assert.equal(await trial(cases, () => false), null);
  assert.deepEqual(calls, [1]);
  assert.deepEqual(await trial(cases), count(...results));
  assert.deepEqual(calls, [1, 0, 2]);
  assert.deepEqual(await trial([...cases, cases[1]]), count(...results, results[1]));
  assert.deepEqual(calls, [1, 0, 2]);
  assert.deepEqual(await trial([structuredClone(cases[1])]), count(results[1]));
  assert.deepEqual(calls, [1, 0, 2, 1]);
});
