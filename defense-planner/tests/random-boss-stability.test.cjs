'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { failureSlot, prepareReview, reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { trainingPair, reinforcementSeeds } = require('../src/optimizer/solver-reinforcement.ts');
const { improvesReviewed } = require('../src/evaluation/defense-objective.ts');
const { workload } = require('../scripts/benchmark.ts');
const { score, fourSegments, compare, holdout, plan } = require('../scripts/compare-random-boss.ts');
const B = require('../src/simulation/battle.ts');

function wave(id, i = 0, roll = 0, difficulty = 1) {
  const order = Array(12).fill('wolf');
  order[i] = id;
  return { order, randomBossIndex: i, entranceRolls: order.map(() => roll), difficulty };
}

test('八个早期同种失败不会挤掉晚到的首领、入口、难度和出场阶段', () => {
  const pool = Array.from({ length: 8 }, () => wave('a'));
  const rare = [wave('b'), wave('a', 0, .99), wave('a', 0, 0, 1.3), wave('a', 11)];
  for (const w of rare) {
    const i = failureSlot(pool, w, -1, 9);
    assert.ok(i >= 0 && i < 8);
    pool[i] = w;
  }
  for (const w of rare) assert.ok(pool.includes(w));
  assert.equal(failureSlot(pool, rare[0], -1, 9), -1);
  assert.equal(failureSlot(pool, wave('a'), -1, 9), -1);
  const distinct = Array.from({ length: 8 }, (_, i) => wave(String(i)));
  assert.equal(failureSlot(distinct, wave('9'), 1, 1), -1);
  assert.equal(failureSlot(distinct, { order: ['x'] }, 1, 1), -1);
});

test('入口分组按轮流、同时、随机和单口规则计算，不用随机数代替实际入口', () => {
  const pool = Array.from({ length: 8 }, () => wave('a'));
  assert.equal(failureSlot(pool, wave('a', 1, .99), 2, 2), -1);
  assert.equal(failureSlot(pool, wave('a', 2), 2, 2), 7);
  assert.equal(failureSlot(pool, wave('a', 1), 0, 2), 7);
  assert.equal(failureSlot(pool, wave('a', 1, .49), -1, 2), -1);
  assert.equal(failureSlot(pool, { ...wave('a', 1), soloEntrance: 0 }, 1, 2), -1);
});

test('优先探针跨前缀中断后，八个诊断槽与最近八次失败分别复原，报告与全量相同', async t => {
  const { board } = workload('wolf-swamp-28w', 'timed');
  const limits = { samples: 1, randomBossSamples: 48, bossSamples: 0 };
  const review = prepareReview(board, limits);
  t.mock.method(B, 'simulate', () => ({ leaks: 1, pending: 0, leakHP: 1, minMargin: 0, frames: 1 }));
  const waves = [];
  const expected = await review(board, undefined, (_, w) => { if (w.randomBossIndex !== undefined) waves.push(w); });
  const prefix = { failed: [[], [], []], elapsed: [0, 0, 0] };
  let calls = 0;
  await assert.rejects(review.progressive(board, [1, 0, 2], () => {
    if (++calls === 25) throw Error('pause');
  }, undefined, { prefix, priorityWaves: [waves[47], waves[45]] }), /pause/);
  assert.equal(prefix.partial[1].waves, 22);
  assert.equal(prefix.failed[1].length, 16);
  assert.ok(prefix.failed[1].every(i => i < 22));
  assert.deepEqual(prefix.failed[1].slice(8), [14, 15, 16, 17, 18, 19, 20, 21]);
  const resumed = structuredClone(prefix);
  const fresh = prepareReview(board, limits);
  const result = await fresh.progressive(board, [1, 0, 2], undefined, undefined, { prefix: resumed });
  assert.deepEqual(result, expected);
  const cold = { failed: [[], [], []], elapsed: [0, 0, 0] };
  const seen = [];
  await review.progressive(board, [1, 0, 2], undefined, (_, w) => {
    if (w.randomBossIndex !== undefined) seen.push(w);
  }, { prefix: cold, priorityWaves: [waves[47], waves[45]] });
  assert.deepEqual(seen, waves);
  assert.deepEqual(cold.failed, resumed.failed);
  assert.ok(cold.failed[1].slice(0, 8).some(i => i >= 8));
});

test('随机 BOSS 薄弱时分配兼顾两类的增益席，保留专攻回退、普通锚点和不同的低价候选', () => {
  const entry = (ordinary, randomBoss, boss, cost = 10) => ({ quick: { score: ordinary, scores: { ordinary, randomBoss, boss } }, cost });
  const champion = entry(.7, .6, .8);
  const anchor = entry(.99, .2, .9, 1), mixed = entry(.55, 1, .9), balanced = entry(.71, .7, .8);
  const fragile = entry(.8, .9, .1, 2);
  const opts = [fragile, mixed, balanced, anchor];
  assert.deepEqual(trainingPair(opts, 'randomBoss', false, champion), [anchor, balanced]);
  assert.deepEqual(trainingPair([anchor, fragile, mixed], 'randomBoss', false, champion), [anchor, mixed]);
  assert.deepEqual(trainingPair(opts, 'randomBoss', true, champion), [anchor, fragile]);
  assert.deepEqual(trainingPair([anchor], 'randomBoss', false, champion), [anchor, undefined]);
  assert.deepEqual(trainingPair([], undefined), [undefined, undefined]);
  assert.deepEqual(reinforcementSeeds(opts, 'randomBoss', champion), [anchor, balanced, mixed, fragile]);
});

const stats = (wins, waves) => ({ wins, waves, pending: 0, leaks: waves - wins });
const ok = [stats(507, 512), stats(128, 128), stats(64, 64)];
test('普通波至少 99%，两类 BOSS 全胜，不能用普通波改善换随机 BOSS 回退', () => {
  assert.equal(score(ok).passed, true);
  for (let i = 0; i < 3; i++) {
    const modes = structuredClone(ok);
    modes[i].wins--;
    assert.equal(score(modes).passed, false);
  }
  const reviewed = (ordinary, mixed) => ({ cost: 100, review: { stats: stats(ordinary, 512),
    randomBoss: { stats: stats(mixed, 128) }, boss: { stats: ok[2] } } });
  assert.equal(improvesReviewed(reviewed(510, 99), reviewed(508, 111), .99), false);
  assert.equal(improvesReviewed(reviewed(512, 127), reviewed(450, 128), .99), false);
});

test('四倍独立结果与等量分段分开报告，逐波统计由胜转败，未验证不参与比较', () => {
  const parts = ok.map(s => Array(4).fill(s));
  const perfect = fourSegments(parts);
  parts[1][2] = stats(127, 128);
  const changed = fourSegments(parts);
  assert.equal(changed.passed, false);
  assert.equal(changed.segmentPasses, 3);
  assert.equal(changed.modes[1].wins, 511);
  assert.equal(changed.gapPP, 100 / 512);
  const left = { formal: score(ok), independent: perfect, mixedWins: [[true], [true, false, true]] };
  const right = { formal: score(ok), independent: changed, mixedWins: [[true], [false, true, false]] };
  assert.deepEqual(compare(left, right).independent, { gapReductionPP: -100 / 512, gained: 1, lost: 2 });
  assert.equal(compare(null, right), null);
  assert.equal(compare(left, null), null);
  assert.throws(() => fourSegments(parts.map(p => p.slice(1))));
  assert.throws(() => score(ok.slice(1)));
});

test('报告五组防守对照覆盖 152 对，独立种子与正式、L1、L2 分开', () => {
  assert.equal(plan('affected').length, 32);
  const tasks = plan('report');
  assert.deepEqual(Object.values(Object.groupBy(tasks, t => t.group)).map(g => g.length), [65, 39, 30, 9, 9]);
  assert.ok(tasks.some(t => t.name === 'wolf-swamp-28w' && t.seed === 961748 && t.seconds === 60));
  const used = [...Object.values(reviewSeeds), 0x3ad3bd23, 0x75c35efe, 0xda85dbb5, 0x962aee15, 0x5a77c8a3, 0xf4137d91];
  assert.equal(new Set([...holdout, ...used]).size, 12);
});

test('限时搜索与会话复用均只回放入选的八次随机 BOSS 失败，诊断不改变正式胜场', async t => {
  const { board, caps } = workload('wolf-swamp-28w', 'timed');
  const S = require('../src/evaluation/stability.ts');
  const solver = require('../src/optimizer/solver.ts');
  const { sampleRandomBossWaves } = require('../src/evaluation/wave-sampling.ts');
  const map = B.maps[board.scenario.map];
  const waves = sampleRandomBossWaves(map, 48, reviewSeeds.randomBoss);
  const slots = [], session = {}, replayed = [];
  for (const w of waves) {
    const slot = failureSlot(slots, w, map.entranceRule, 9);
    if (slot >= 0) slots[slot] = w;
  }
  const expected = slots.map(w => w.combatSeed);
  assert.notDeepEqual(expected, waves.slice(0, 8).map(w => w.combatSeed));
  t.mock.method(B, 'simulate', (_, __, config) => {
    if (config.onEvent) replayed.push(config.combatSeed);
    return { leaks: Number(config.randomBossIndex !== undefined), pending: 0, leakHP: 0, minMargin: 1, frames: 1 };
  });
  t.mock.method(solver, 'evolve', async (candidate, _, rules) => {
    const quick = { power: [1], paths: [{ entrance: 0, group: { air: false } }] };
    await rules.focusCandidate({ board: candidate, quick, routes: S.canEvaluate(candidate) });
  });
  for (const reused of [0, 50]) {
    const result = await S.search({ ...board, baseline: {}, searchMode: 'timed' },
      { ...caps, samples: 1, randomBossSamples: 48, bossSamples: 1, searchSeconds: 10 }, .99,
      undefined, undefined, undefined, undefined, session);
    assert.equal(result.timed.reusedWaves, reused);
    assert.deepEqual(replayed.splice(0), expected);
    assert.equal(result.review.randomBoss.stats.waves, 48);
    assert.equal(result.review.randomBoss.stats.wins, 0);
  }
});

test('对照复核重放全部正式波和四倍留出波，共用布局仍逐份检查造价与报告', async t => {
  const { referee } = require('../scripts/compare-random-boss.ts');
  const { summary } = require('../scripts/benchmark.ts');
  const path = require('node:path');
  const { inputs, inspect } = await referee(path.resolve(__dirname, '..'));
  const input = inputs('andiya-10w');
  const { board, caps } = input;
  let calls = 0;
  t.mock.method(B, 'simulate', (_, __, c) => {
    calls++;
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1, frames: 1,
      bossLeaks: c.bossWave || c.randomBossIndex !== undefined ? 0 : undefined };
  });
  const report = await prepareReview(board, caps)(board);
  const budget = B.budget(board.cells);
  const side = JSON.parse(JSON.stringify({ dir: 'trial', layout: { ...board, report }, record: {
    case: 'andiya-10w', cost: budget.total, panelCost: budget.panelCost, metTarget: true, report: summary(report),
  } }));
  calls = 0;
  const result = await inspect(side, input);
  assert.equal(result.result.independent.segmentPasses, 4);
  assert.deepEqual(result.result.independent.modes.map(m => m.waves), [2048, 512, 256]);
  await inspect(structuredClone(side), input);
  assert.equal(calls, 5 * (512 + 128 + 64));
  const changed = structuredClone(side);
  changed.layout.report.randomBoss.stats.wins--;
  changed.record.report.randomBoss.wins--;
  await assert.rejects(inspect(changed, input), assert.AssertionError);
  side.record.cost++;
  await assert.rejects(inspect(side, input), assert.AssertionError);
});

test('沃夫沼泽正式失败片段含晚到的另一种首领，八槽覆盖两种首领和八个首领入口组合', async () => {
  const { prepareEvaluator } = require('../src/evaluation/formal-review.ts');
  const { sampleRandomBossWaves } = require('../src/evaluation/wave-sampling.ts');
  const { canEvaluate } = require('../src/evaluation/board-constraints.ts');
  const { board } = workload('wolf-swamp-28w', 'timed');
  const map = B.maps[board.scenario.map], routes = canEvaluate(board);
  const all = sampleRandomBossWaves(map, 128, reviewSeeds.randomBoss);
  // Keep the original twelve waves. #82 now wins with integer projectiles
  // and final poison ticks. Include #33 to retain twelve real failures.
  const subset = [1, 4, 5, 6, 8, 10, 11, 15, 21, 26, 29, 33, 82].map(i => all[i - 1]);
  const failed = [];
  const pool = [], entrances = routes.ground.length;
  const stats = await prepareEvaluator(board, routes)(subset, undefined, undefined, w => {
    failed.push(w);
    const slot = failureSlot(pool, w, map.entranceRule, entrances);
    if (slot >= 0) pool[slot] = w;
  });
  assert.deepEqual([stats.waves, stats.wins, stats.pending], [13, 1, 0]);
  assert.deepEqual(failed, subset.slice(0, 12));
  assert.ok(!pool.includes(all[81]));
  function coverage(waves) {
    const ids = waves.map(w => w.order[w.randomBossIndex]);
    const lanes = waves.map((w, i) => ids[i] + '/' + Math.floor(w.entranceRolls[w.randomBossIndex] * entrances));
    return [new Set(ids).size, new Set(lanes).size];
  }
  assert.deepEqual(coverage(subset.slice(0, 8)), [1, 6]);
  assert.equal(pool.length, 8);
  assert.deepEqual(coverage(pool), [2, 8]);
  // Verify selection on the original failure stream independently of battle.
  const original = [];
  for (const w of subset.filter(w => w !== all[32])) {
    const slot = failureSlot(original, w, map.entranceRule, entrances);
    if (slot >= 0) original[slot] = w;
  }
  assert.deepEqual(original.map(w => all.indexOf(w) + 1), [1, 4, 5, 29, 8, 21, 26, 82]);
  assert.deepEqual(coverage(original), [2, 8]);
});
