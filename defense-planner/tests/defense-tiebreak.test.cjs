'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/evaluation/stability.ts');
const B = require('../src/simulation/battle.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const { decisionTime, fitFinalists } = require('../src/evaluation/defense-tiebreak.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const cells = level => ({ C2: { type: 'shaota', level } });

// No real-time assertions. Advance the clock exactly when the last quarter
// starts and when the requested number of extra simulations is exhausted.
function fixture(t, { opponent = [2], stop = 257, extra = () => ({}), formal = () => ({}), initial = 1 } = {}) {
  const board = S.loadBoard('m2A', S.parseTerrain('S......E\n##..####\n########'));
  board.cells = cells(initial);
  board.searchMode = 'timed';
  const caps = { silver: 5000, samples: 4, randomBossSamples: 2, bossSamples: 1, searchSeconds: 1, profile: true };
  const session = {};
  const time = { now: 0, stages: [], waves: [], calls: 0 };
  t.mock.method(performance, 'now', () => time.now);
  t.mock.method(B, 'simulate', (plan, order, config) => {
    const level = (plan.board.cells.C2 ?? plan.board.cells.D2).level;
    let result;
    if (time.now < 750) {
      result = formal(level, time.calls++, config);
    } else {
      assert.notEqual(config.randomBossIndex, undefined);
      const i = time.waves.length;
      time.waves.push({ level, order, config });
      if (time.waves.length === stop) time.now = 1000;
      result = extra(level, i);
    }
    return { leaks: 0, pending: 0, leakHP: 0, frames: 12, minMargin: level, ...result };
  });
  t.mock.method(LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    for (const other of opponent) await verify({ ...candidate, cells: typeof other === 'number' ? cells(other) : other });
    time.now = 749;
    await check();
    time.now = 750;
    await check();
    time.now = 1000;
    await check();
  });
  const run = signal => S.search(board, caps, .99, undefined, (_, stage) => time.stages.push(stage),
    signal, undefined, session);
  return { board, caps, session, time, run };
}

test('全胜换波保留共同整批，胜者、正式报告、续算缓存与成本一致', async t => {
  const { run, time, session } = fixture(t, { opponent: [1, 2, 2, 101], stop: 400,
    extra: (level, i) => ({ leaks: Number(i === 0 || (level === 2 && i >= 384)) }) });
  const { board, review, timed } = await run();
  const tie = timed.tieBreak;
  assert.deepEqual(time.stages, ['持续搜索', '持续搜索', '全胜阵换波决胜']);
  assert.equal(timed.timedOut, true);
  assert.equal(timed.reviewed, 2);
  assert.equal(timed.reviewWaves, 14);
  assert.equal(tie.candidates, 2);
  assert.equal(tie.batches, 1);
  assert.equal(tie.simulatedWaves, 400);
  assert.equal(tie.changed, true);
  assert.equal(tie.original.wins, 127);
  assert.equal(tie.selected.wins, 128);
  assert.equal(tie.selected.cost, B.budget(cells(2)).total);
  assert.equal(timed.profile.convergence.at(-1).cost, tie.selected.cost);
  assert.deepEqual(board.cells, cells(2));
  assert.deepEqual(session.best.cells, cells(2));
  assert.deepEqual(session.best.prefix.partial, [review.stats, review.randomBoss.stats, review.boss.stats]);
  assert.deepEqual([review.stats, review.randomBoss.stats, review.boss.stats].map(s => [s.wins, s.margin]), [[4, 2], [2, 2], [1, 2]]);
  const seeds = (from, count) => time.waves.slice(from, from + count).map(w => w.config.combatSeed);
  assert.deepEqual(seeds(0, 128), seeds(128, 128));
  assert.notDeepEqual(seeds(0, 128), seeds(256, 128));
  const map = B.maps.m2A;
  for (const seed of [reviewSeeds.randomBoss, 0x75c35efe, 0x5a77c8a3]) {
    assert.notDeepEqual(seeds(0, 128), S.sampleRandomBossWaves(map, 128, seed).map(w => w.combatSeed));
  }
  review.stats.wins = 0;
  assert.equal(session.best.prefix.partial[0].wins, 4);
});

test('共同整批未完成，连最后一波触及截止点也不能换阵', async t => {
  const { run } = fixture(t, { stop: 256, extra: level => ({ leaks: +(level === 1) }) });
  const result = await run();
  assert.deepEqual(result.board.cells, cells(1));
  assert.equal(result.timed.tieBreak.batches, 0);
  assert.equal(result.timed.tieBreak.original.wins, 0);
  assert.equal(result.timed.tieBreak.changed, false);
});

test('整批全胜次数优先于总胜场，再比较总胜场，未结算计失败', async t => {
  const { run } = fixture(t, { stop: 769, opponent: [2, 3],
    extra: (level, i) => ({ pending: +(level === 2 && i < 384 && i % 128 < 3),
      leaks: +(level === 1 && i % 128 === 0 || level === 3 && i < 384 && i % 128 < 4) }) });
  const result = await run();
  const tie = result.timed.tieBreak;
  assert.deepEqual([tie.original.perfect, tie.original.wins], [0, 254]);
  assert.deepEqual([tie.selected.perfect, tie.selected.wins, tie.selected.pending], [1, 253, 3]);
  assert.equal(tie.selected.tailMargin, 20 / 13);
  assert.deepEqual(result.board.cells, cells(2));
});

test('入围阵换波全部获胜，不为提高余量增加造价', async t => {
  const { run } = fixture(t, { stop: 513, extra: level => ({ minMargin: level === 1 ? 1 : 10 }) });
  const { board, timed } = await run();
  assert.equal(timed.tieBreak.batches, 2);
  assert.equal(timed.tieBreak.selected.perfect, 2);
  assert.equal(timed.tieBreak.changed, false);
  assert.deepEqual(board.cells, cells(1));
});

test('换波均全胜且同价时，优先保留尾部余量更高的阵', async t => {
  const other = { D2: cells(1).C2 };
  const { run } = fixture(t, { opponent: [other], extra: (_, i) => ({ minMargin: i < 128 ? 1 : 2 }) });
  const { board, timed } = await run();
  assert.equal(timed.tieBreak.changed, true);
  assert.equal(timed.tieBreak.original.cost, timed.tieBreak.selected.cost);
  assert.deepEqual(board.cells, other);
});

test('最多保留原阵和三个高余量对手，同样漏一场时余量截顶，平局取低价', async t => {
  const { run, time } = fixture(t, { opponent: [2, 3, 4, 5, 6], stop: 513,
    extra: (level, i) => ({ leaks: +(i % 128 === 127), minMargin: level === 1 ? 9 : 10 + level }) });
  const result = await run();
  assert.deepEqual([...new Set(time.waves.map(w => w.level))], [1, 6, 5, 4]);
  assert.equal(result.timed.tieBreak.selected.tailMargin, 60 / 7);
  assert.deepEqual(result.board.cells, cells(4));
});

test('只看最差 5% 的平均余量，换入便宜阵后仍可重选原阵', async t => {
  const { run } = fixture(t, { initial: 2, opponent: [1],
    extra: (level, i) => ({ leaks: +(i % 128 === 127), minMargin: level === 2 ? 4 : i < 7 ? 1 : 9 }) });
  const result = await run();
  assert.equal(result.timed.tieBreak.original.tailMargin, 6 / 7);
  assert.equal(result.timed.tieBreak.selected.tailMargin, 24 / 7);
  assert.deepEqual(result.board.cells, cells(2));
});

test('取消决胜透传异常，不提交本次复测缓存', async t => {
  const cancel = new AbortController();
  const { run, session } = fixture(t, { extra: () => { cancel.abort(); return {}; } });
  await assert.rejects(run(cancel.signal), { name: 'AbortError' });
  assert.deepEqual(session, {});
});

test('正式第一名的混合波最小余量达到上限才延后决胜，仍保留一批用时和缓冲', () => {
  const item = (margin, batchMs = 50) => ({ entry: { review: { randomBoss: { stats: { margin } } } }, batchMs });
  assert.equal(decisionTime([item(10)], 100, 1100), Infinity);
  assert.equal(decisionTime([item(9), item(12)], 100, 1100), 850);
  assert.equal(decisionTime([item(10), item(8)], 100, 1100), 985);
  assert.equal(decisionTime([item(12), item(10, 200)], 100, 1100), 850);
  assert.equal(decisionTime([item(12, 0), item(10, 0)], 100, 1100), 850);
});

test('剩余时间不足时缩小入围池，不可跳过原第一名', () => {
  const pool = [50, 90, 30, 20].map((batchMs, entry) => ({ entry, batchMs }));
  assert.deepEqual(fitFinalists(pool, 100), [0, 2, 3]);
  assert.deepEqual(fitFinalists(pool, 65), [0]);
  assert.deepEqual(fitFinalists(pool, 35), []);
});

for (const [label, overrides, options] of [
  ['仅一阵', {}, { opponent: [1] }],
  ['禁用关底', { bossSamples: 0 }],
  ['禁用混合波', { randomBossSamples: 0 }],
  ['普通过线但未全胜', { samples: 100 }, { formal: (level, i) => ({ leaks: +(level === 1 && i === 5) }) }],
  ['最低造价', {}, { initial: 2, opponent: [1] }],
  ['legacy 对照', { alnsStrategy: 'legacy' }],
]) {
  test(label + '不启用决胜', async t => {
    const { run, time, board, caps } = fixture(t, options);
    Object.assign(caps, overrides);
    if (label === '最低造价') board.searchMode = 'economy';
    const { timed, board: selected } = await run();
    assert.equal(timed.tieBreak, undefined);
    assert.equal(time.waves.length, 0);
    if (label === '最低造价') {
      assert.equal(timed.metTarget, true);
      assert.deepEqual(selected.cells, cells(1));
    }
    if (overrides.samples) assert.deepEqual(selected.cells, cells(2));
  });
}
