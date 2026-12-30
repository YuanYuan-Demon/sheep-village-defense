'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');
const { compressionMoves, economies, economyVariants, upgradeInvestment } = require('../src/optimizer/resource-neighborhoods.ts');
const { validateCandidate, hasRoutes, routeRequirements } = require('../src/evaluation/board-constraints.ts');
const { sampleWaves, sampleRandomBossWaves, sampleBossWaves } = require('../src/evaluation/wave-sampling.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { priceCutReviews } = require('../src/optimizer/price-cut-screen.ts');
const { workload } = require('../scripts/benchmark.ts');

function formation(count, level = 60) {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  const positions = ['A2', 'B2', 'C2', 'D2', 'E2'].slice(0, count);
  board.cells = Object.fromEntries(positions.map(key => [key, { type: 'shaota', level, gem: '' }]));
  board.cells.B2.gem = 'lan1';
  board.cells.F2 = { type: 'wall' };
  const keys = new Map(positions.map((key, i) => [key, i === 3 ? 0 : 100]));
  return { entry: { board, quick: { keys } }, caps: { silver: B.budget(board.cells).total, gems: { lan1: 1 } } };
}

test('分散投资的首批压价按整级造价缩放，再优先尝试单位造价快评分低的塔', () => {
  const { entry, caps } = formation(5);
  const original = structuredClone(entry);
  const { board } = entry;
  const moves = compressionMoves(entry, caps);
  const scaled = [...economies(entry)];
  const required = routeRequirements(B.maps.m1);
  const routes = B.findRoutes(board);
  for (const index of [3, 2, 1, 0]) assert.deepEqual(moves.next().value, scaled[index]);
  for (let i = 0; i < 10; i++) {
    const candidate = moves.next().value;
    const valid = validateCandidate(candidate, caps, r => hasRoutes(r, required));
    assert.ok(valid);
    assert.ok(valid.budget.total < caps.silver);
    assert.deepEqual(valid.budget.gems, caps.gems);
    assert.deepEqual(valid.routes, routes);
    const changed = Object.keys(board.cells).filter(key => board.cells[key].level !== candidate.cells[key].level);
    assert.equal(changed.length, 1);
    if (i % 5 === 0) assert.equal(changed[0], 'D2');
  }
  assert.deepEqual(moves.next().value, economyVariants(entry, caps).next().value);
  assert.deepEqual(entry, original);
});

test('没有升级支出时沿用原次序，集中投资和满级阵按各自的比例逐级压价', () => {
  const bare = formation(4, 1);
  assert.deepEqual([...compressionMoves(bare.entry, bare.caps)], [...economyVariants(bare.entry, bare.caps)]);
  const partial = formation(4);
  assert.deepEqual(compressionMoves(partial.entry, partial.caps).next().value, [...economies(partial.entry)][3]);

  const { entry, caps } = formation(4, B.towers.shaota.lev_max);
  const moves = compressionMoves(entry, caps);
  const deep = moves.next().value;
  const base = B.towers.shaota.price;
  const budget = base + Math.floor((B.towerCost('shaota', 0, B.towers.shaota.lev_max) - base) * .16);
  assert.ok(B.towerCost('shaota', 0, deep.cells.A2.level) <= budget);
  assert.ok(B.towerCost('shaota', 0, deep.cells.A2.level + 1) > budget);
  assert.deepEqual(B.findRoutes(deep), B.findRoutes(entry.board));
  assert.ok(S.withinBudget(B.budget(deep.cells), caps));
  for (const move of [...economies(entry)].reverse()) assert.deepEqual(moves.next().value, move);
});

function saturated() {
  const { board, caps } = workload('hululu-70k', 'review');
  for (const cell of Object.values(board.cells)) {
    if (B.towers[cell.type]) cell.level = B.towers[cell.type].lev_max;
  }
  Object.assign(caps, { silver: B.budget(board.cells).total, samples: 32, randomBossSamples: 16, bossSamples: 8,
    searchSeed: 12345, searchSeconds: 1, profile: true });
  return { board: { ...board, searchMode: 'economy' }, caps };
}

test('训练全胜时仍由正式随机 BOSS 最后一波否决更便宜的批量压价阵', async t => {
  const { board, caps } = saturated();
  const [,, affordable,, cheap] = [...economies({ board })];
  const key = b => JSON.stringify(b.cells);
  const allowed = new Set([key(board), key(affordable)]);
  const last = sampleRandomBossWaves(B.maps[board.scenario.map], caps.randomBossSamples, reviewSeeds.randomBoss).at(-1);
  let clock = 0, rejected = 0;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (plan, _, config) => {
    const failed = config.combatSeed === last.combatSeed && !allowed.has(key(plan.board));
    if (failed && key(plan.board) === key(cheap)) rejected++;
    return { leaks: +failed, leakHP: +failed, pending: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99, () => { clock += .2; });
  assert.ok(rejected > 0);
  assert.equal(result.timed.metTarget, true);
  assert.ok(result.timed.profile.sources['省钱压缩'].trained >= 2);
  assert.deepEqual(result.board.cells, affordable.cells);
  const { stats, randomBoss, boss } = result.review;
  assert.deepEqual([stats.wins, randomBoss.stats.wins, boss.stats.wins], [32, 16, 8]);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

// Use real seeded waves, but control the outcome of exactly one probe.
// Every cheaper layout would pass the formal sample set in this test.
for (const kind of ['随机 BOSS 漏怪', '关底 BOSS 未结算']) {
  test('压价加测遇到' + kind + '时保留正式达标阵，下次优先重放该波', async t => {
    const { board, caps } = saturated();
    const mixed = kind.startsWith('随机');
    const map = B.maps[board.scenario.map];
    const waves = mixed ? sampleRandomBossWaves(map, 512, 0x5e4a12d7) : sampleBossWaves(map, 6, 0x8b73c3aa);
    const known = waves.map(w => w.combatSeed);
    const seen = [];
    let clock = 0;
    t.mock.method(performance, 'now', () => clock);
    t.mock.method(B, 'simulate', (plan, _, config) => {
      const index = known.indexOf(config.combatSeed);
      if (index >= 0) {
        assert.ok(B.budget(plan.board.cells).total < caps.silver);
        seen.push(index);
      }
      const failed = seen.length >= 5 && index === seen[4];
      return { leaks: +(mixed && failed), leakHP: +(mixed && failed), pending: +(!mixed && failed), minMargin: 1 };
    });
    const result = await S.search(board, caps, .99, () => { clock += .5; });
    assert.equal(new Set(seen.slice(0, 5)).size, 5);
    assert.equal(seen[5], seen[4]);
    assert.ok(result.timed.profile.evaluation.validationRejected >= 2);
    assert.equal(result.timed.metTarget, true);
    assert.deepEqual(result.board.cells, board.cells);
    assert.deepEqual(result.review, await S.evaluateLayout(result.board));
  });
}

test('压价额外波次只抽启用的 BOSS，受小样本上限约束并与正式报告分开计数', async t => {
  const { board, caps } = saturated();
  const map = B.maps[board.scenario.map];
  const mixed = sampleRandomBossWaves(map, 512, 0x5e4a12d7).map(w => w.combatSeed);
  const boss = sampleBossWaves(map, 256, 0x8b73c3aa).map(w => w.combatSeed);
  let clock = 0;
  const observed = [new Set(), new Set()];
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (_plan, _, { combatSeed }) => {
    for (const [i, seeds] of [mixed, boss].entries()) {
      const index = seeds.indexOf(combatSeed);
      if (index >= 0) observed[i].add(index);
    }
    return { leaks: 0, leakHP: 0, pending: 0, minMargin: 1 };
  });
  for (const [randomBossSamples, bossSamples] of [[2, 0], [0, 3], [0, 0]]) {
    clock = 0;
    observed.forEach(s => s.clear());
    const result = await S.search(board, { ...caps, randomBossSamples, bossSamples }, .99, () => { clock += 2; });
    assert.equal(result.timed.metTarget, true);
    assert.ok(B.budget(result.board.cells).total < caps.silver);
    assert.deepEqual(observed.map(s => s.size), [4 * randomBossSamples, 4 * bossSamples]);
    assert.deepEqual([result.review.stats.waves, result.review.randomBoss.stats?.waves ?? 0, result.review.boss.stats?.waves ?? 0],
      [caps.samples, randomBossSamples, bossSamples]);
  }
});

test('压价加测中止不吞掉外部异常，也不能用部分评价替换原阵', async t => {
  const { board, caps } = saturated();
  const control = sampleRandomBossWaves(B.maps[board.scenario.map], 1, 0x5e4a12d7)[0];
  const abort = new Error('外部中止');
  let clock = 0, interrupted = false;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (_plan, _, config) => {
    if (config.combatSeed === control.combatSeed) {
      if (!interrupted) { interrupted = true; throw abort; }
      clock = 1100;
    }
    return { leaks: 0, leakHP: 0, pending: 0, minMargin: 1 };
  });
  await assert.rejects(S.search(board, caps, .99, () => { clock++; }), e => e === abort);
  clock = 0;
  const result = await S.search(board, caps, .99, () => { clock++; });
  assert.equal(result.timed.timedOut, true);
  assert.equal(result.timed.metTarget, true);
  assert.deepEqual(result.board.cells, board.cells);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('额外随机 BOSS 先轮流试每个实际抽到的种类和难度，保持原队伍、入口及插入点', async t => {
  const { board, caps } = saturated();
  const map = B.maps[board.scenario.map];
  const count = caps.randomBossSamples * 4;
  const draw = sampleRandomBossWaves(map, count * 8, 0x5e4a12d7);
  const original = new Map(draw.map(w => [w.combatSeed, w]));
  const kind = w => w.order[w.randomBossIndex] + '/' + w.difficulty;
  const kinds = new Set(draw.map(kind));
  assert.ok(kinds.size > 1);
  const tried = [];
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(B, 'simulate', (_, order, config) => {
    const wave = original.get(config.combatSeed);
    if (wave && tried.length < count) {
      assert.deepEqual(order, wave.order);
      assert.deepEqual(config.entranceRolls, wave.entranceRolls);
      assert.equal(config.randomBossIndex, wave.randomBossIndex);
      assert.equal(config.difficulty, wave.difficulty);
      tried.push(wave);
    }
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99, () => { now++; });
  assert.equal(result.timed.metTarget, true);
  assert.equal(new Set(tried).size, count);
  assert.deepEqual(tried.slice(0, kinds.size).map(kind), [...kinds]);
  assert.equal(result.review.randomBoss.stats.waves, caps.randomBossSamples);
});

test('只在自适应省钱模式已有正式达标阵时为更便宜的提案加测', async t => {
  const { board, caps } = saturated();
  const probe = sampleRandomBossWaves(B.maps[board.scenario.map], 1, 0x5e4a12d7)[0].combatSeed;
  let now = 0, loss = false, seen = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(B, 'simulate', (_, __, config) => {
    if (config.combatSeed === probe) seen++;
    return { leaks: +loss, pending: 0, leakHP: +loss, minMargin: 1 };
  });
  for (const [searchMode, alnsStrategy, failed] of [
    ['timed', 'adaptive', false], ['economy', 'legacy', false], ['economy', 'adaptive', true],
  ]) {
    now = 0;
    loss = failed;
    const result = await S.search({ ...board, searchMode }, { ...caps, alnsStrategy }, .99, () => { now++; });
    if (searchMode === 'economy') assert.equal(result.timed.metTarget, !failed);
    assert.equal(result.review.stats.wins, failed ? 0 : caps.samples);
    assert.equal(seen, 0);
  }
});

test('参考阵已正式达标且低于输入造价时沿用小步压价，只有训练达标时不能跳过加测', async t => {
  const { board, caps } = saturated();
  const [cheaper] = economies({ board });
  const map = B.maps[board.scenario.map];
  const probe = sampleRandomBossWaves(map, 1, 0x5e4a12d7)[0].combatSeed;
  const last = sampleRandomBossWaves(map, caps.randomBossSamples, reviewSeeds.randomBoss).at(-1).combatSeed;
  let clock = 0, seen = 0, reject = false;
  const price = B.budget(cheaper.cells).total;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (plan, _, config) => {
    if (config.combatSeed === probe) seen++;
    const failed = reject && config.combatSeed === last && B.budget(plan.board.cells).total === price;
    return { leaks: +failed, pending: 0, leakHP: +failed, minMargin: 1 };
  });
  for (reject of [false, true]) {
    clock = seen = 0;
    const result = await S.search({ ...board, baseline: cheaper.cells }, caps, .99, () => { clock += .25; });
    assert.equal(seen > 0, reject);
    assert.equal(result.timed.metTarget, true);
    assert.ok(B.budget(result.board.cells).total <= price);
    assert.deepEqual(result.review, await S.evaluateLayout(result.board));
  }
});

test('满级塔的升级支出占比决定是否启用批量压价，墙和一级塔不计入', () => {
  const max = B.towers.shaota.lev_max;
  const { board } = formation(5, max).entry;
  assert.equal(upgradeInvestment(board).saturated, true);
  for (const key of ['A2', 'B2']) board.cells[key].level = max - 1;
  assert.equal(upgradeInvestment(board).saturated, false);
  board.cells.A2.level = 1;
  assert.equal(upgradeInvestment(board).saturated, true);
  for (const cell of Object.values(board.cells)) if (cell.type === 'shaota') cell.level = 1;
  assert.equal(upgradeInvestment(board).saturated, false);
  assert.equal(upgradeInvestment({ ...board, cells: {} }).total, 0);
});

test('加测时间估计与启用的波型和样本上限一致', () => {
  assert.equal(priceCutReviews({ samples: 32, randomBossSamples: 16, bossSamples: 8 }), 3);
  assert.equal(priceCutReviews({ samples: 512, randomBossSamples: 128, bossSamples: 64 }), 1 + 960 / 704);
  assert.equal(priceCutReviews({ samples: 512, randomBossSamples: 0, bossSamples: 64 }), 1 + 448 / 576);
  assert.equal(priceCutReviews({ samples: 33, randomBossSamples: 0, bossSamples: 0 }), 1 + 17 / 33);
});

test('压价加测与一次正式复测合计超过剩余时限时保留原有小步提案', async t => {
  const { board, caps } = saturated();
  const probe = sampleRandomBossWaves(B.maps[board.scenario.map], 1, 0x5e4a12d7)[0].combatSeed;
  let now = 0, seen = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(B, 'simulate', (_, __, config) => {
    if (config.combatSeed === probe) seen++;
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  // The first full 56-wave review takes 280 ms. A second one fits, but the
  // extra 112 probes and the review together require at least 840 ms.
  const result = await S.search(board, caps, .99, () => { now += 5; });
  assert.equal(seen, 0);
  assert.equal(result.timed.metTarget, true);
  assert.ok(result.timed.reviewed >= 2);
  assert.ok(B.budget(result.board.cells).total < caps.silver);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('批量压价需要另外预留一次正式复测，以便首轮失败时仍有时间小步降价', async t => {
  const { board, caps } = saturated();
  const probe = sampleRandomBossWaves(B.maps[board.scenario.map], 1, 0x5e4a12d7)[0].combatSeed;
  let now = 0, seen = 0, calls = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(B, 'simulate', (_, __, config) => {
    // The first 56 waves take 190.4 ms. Three more such batches fit
    // including the reserve factor, but not a fourth.
    now += ++calls <= 56 ? 3.4 : .5;
    if (config.combatSeed === probe) seen++;
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99);
  assert.equal(seen, 0);
  assert.ok(result.timed.reviewed >= 2);
  assert.ok(B.budget(result.board.cells).total < caps.silver);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('首轮批量压价失守后重估时限，改试小步降价并保留全部加测', async t => {
  const { board, caps } = saturated();
  t.mock.method(require('../src/optimizer/solver-seeds.ts'), 'generate', async function* () {});
  const map = B.maps[board.scenario.map];
  const probe = sampleRandomBossWaves(map, 1, 0x5e4a12d7)[0].combatSeed;
  const expected = economyVariants({ board }, caps).next().value;
  const waves = [];
  let now = 0;
  const attempts = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(B, 'simulate', (plan, _, config) => {
    now++;
    if (config.combatSeed === probe) {
      attempts.push(plan.board.cells);
      if (attempts.length === 1) {
        // 246 ms remain. A full probe + review fits once, with no retry.
        now = 754;
        return { leaks: 1, pending: 0, leakHP: 1, minMargin: 0 };
      }
    }
    if (attempts.length === 2 && plan.board.cells === attempts[1]) waves.push(config.combatSeed);
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99);
  assert.ok(B.budget(attempts[0]).total < caps.silver * .5);
  assert.deepEqual(attempts[1], expected.cells);
  const matches = samples => {
    const expected = new Set(samples.map(wave => wave.combatSeed));
    return waves.filter(seed => expected.has(seed)).length;
  };
  assert.equal(matches(sampleRandomBossWaves(map, 8 * 64, 0x5e4a12d7)), 64);
  assert.equal(matches(sampleBossWaves(map, 32, 0x8b73c3aa)), 32);
  assert.equal(matches(sampleWaves(map, 6 * 16, 0x4a8c3d19)), 16);
  assert.equal(matches(sampleRandomBossWaves(map, 16, reviewSeeds.randomBoss)), 16);
  assert.equal(matches(sampleBossWaves(map, 8, reviewSeeds.boss)), 8);
  assert.equal(matches(sampleWaves(map, 32, reviewSeeds.ordinary)), 32);
  assert.equal(result.timed.metTarget, true);
  assert.ok(B.budget(result.board.cells).total < caps.silver);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('未满级的小步压价保留正式达标要求，但不消耗批量压价的独立加测波次', async t => {
  const { board, caps } = saturated();
  for (const cell of Object.values(board.cells)) if (B.towers[cell.type]) cell.level--;
  caps.silver = B.budget(board.cells).total;
  const probe = sampleRandomBossWaves(B.maps[board.scenario.map], 1, 0x5e4a12d7)[0].combatSeed;
  let time = 0, seen = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', (_, __, config) => {
    if (config.combatSeed === probe) seen++;
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99, () => { time += .25; });
  assert.equal(seen, 0);
  assert.equal(result.timed.metTarget, true);
  assert.ok(B.budget(result.board.cells).total < caps.silver);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});

test('批量压价提前发现超限的普通波，下次先试这组失败并完整加测通过阵', async t => {
  const { board, caps } = saturated();
  const map = B.maps[board.scenario.map];
  const { prepareEvaluator } = require('../src/evaluation/formal-review.ts');
  const { priceCutScreen } = require('../src/optimizer/price-cut-screen.ts');
  const rules = { sampleWaves, sampleRandomBossWaves, sampleBossWaves, prepareEvaluator, target: 15 / 16 };
  const stats = { validationCalls: 0, validationWaves: 0, validationMs: 0, validationRejected: 0 };
  const screen = priceCutScreen(map, caps, rules, stats, () => {});
  const entry = { board, routes: B.findRoutes(board) };
  const common = sampleWaves(map, 96, 0x4a8c3d19).map(w => w.combatSeed);
  const failed = [common[2], common[6]];
  let attempts = [], pass = false;
  t.mock.method(B, 'simulate', (_plan, _order, { combatSeed }) => {
    attempts.push(combatSeed);
    const i = pass ? -1 : failed.indexOf(combatSeed);
    return { leaks: +(i === 0), leakHP: +(i === 0), pending: +(i === 1), minMargin: 1 };
  });
  assert.equal(await screen(entry), false);
  const firstCount = attempts.length;
  assert.ok(firstCount < 96, '应在跑完全部 BOSS 之前检查普通波');
  attempts = [];
  assert.equal(await screen(entry), false);
  assert.deepEqual(attempts, failed);
  pass = true;
  attempts = [];
  assert.equal(await screen(entry), true);
  assert.deepEqual(attempts.slice(0, 2), failed);
  assert.equal(attempts.length, 112);
  assert.equal(new Set(attempts).size, 112);
  assert.equal(stats.validationWaves, firstCount + 2 + 112);
  assert.equal(stats.validationCalls, 3);
  assert.equal(stats.validationRejected, 2);
});

test('压价普通波加测按用户阈值判定，漏怪和未结算均计为失守且每波只计一次', async t => {
  const { board, caps } = saturated();
  caps.randomBossSamples = caps.bossSamples = 0;
  const map = B.maps[board.scenario.map];
  const ordinary = sampleWaves(map, 16 * 6, 0x4a8c3d19).map(w => w.combatSeed);
  let clock = 0, count = 0;
  const seen = new Set();
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (_plan, _, { combatSeed }) => {
    const i = ordinary.indexOf(combatSeed);
    if (i >= 0) seen.add(i);
    return { leaks: +(i === 0), leakHP: +(i === 0), pending: +(i >= 0 && i < count), minMargin: 1 };
  });
  for (count of [1, 2]) {
    clock = 0;
    seen.clear();
    const result = await S.search(board, caps, 15 / 16, () => { clock += 2; });
    assert.equal(result.timed.metTarget, true);
    assert.equal(result.review.stats.waves, 32);
    assert.equal(result.review.stats.wins, 32);
    assert.equal(result.review.stats.pending, 0);
    assert.equal(seen.size, count === 1 ? 16 : 2);
    assert.equal(B.budget(result.board.cells).total < caps.silver, count === 1);
    assert.deepEqual(result.review, await S.evaluateLayout(result.board));
  }
});

test('压价的普通波保留独立抽样前缀，再轮流加测各狼种数量集中的整波', async t => {
  const { board, caps } = saturated();
  caps.randomBossSamples = caps.bossSamples = 0;
  const map = B.maps[board.scenario.map];
  const count = caps.samples / 2;
  const pool = sampleWaves(map, count * 6, 0x4a8c3d19);
  const original = new Map(pool.map(wave => [wave.combatSeed, wave]));
  const seen = [];
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (_, order, config) => {
    const wave = original.get(config.combatSeed);
    if (wave && seen.length < count) {
      assert.deepEqual(order, wave.order);
      assert.deepEqual(config.entranceRolls, wave.entranceRolls);
      seen.push(wave);
    }
    return { leaks: 0, pending: 0, leakHP: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99, () => { clock++; });
  assert.equal(new Set(seen).size, count);
  assert.deepEqual(seen.slice(0, count / 2), pool.slice(0, count / 2));
  const types = new Set(pool.flatMap(wave => wave.order));
  assert.ok(types.size > 1 && types.size <= count / 2);
  for (const id of types) {
    const frequency = wave => wave.order.filter(unit => unit === id).length;
    assert.equal(Math.max(...seen.map(frequency)), Math.max(...pool.map(frequency)), id);
  }
  assert.equal(result.review.stats.waves, caps.samples);
});
