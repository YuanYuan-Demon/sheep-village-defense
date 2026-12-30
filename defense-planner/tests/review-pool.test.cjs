'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const os = require('node:os');
const test = require('node:test');
const { createReviewPool } = require('../server/review-pool.ts');
const { loadBoard, canEvaluate, maps } = require('../src/evaluation/board-constraints.ts');
const { reviewSeeds, prepareEvaluator, prepareReview } = require('../src/evaluation/formal-review.ts');
const { sampleWaves, sampleRandomBossWaves, sampleBossWaves } = require('../src/evaluation/wave-sampling.ts');

function trackedPool(t) {
  t.mock.method(os, 'availableParallelism', () => 4);
  const workers = [];
  const record = worker => workers.push(worker);
  process.on('worker', record);
  const pool = createReviewPool();
  t.after(async () => {
    process.off('worker', record);
    await pool.close();
    assert.ok(workers.every(worker => worker.threadId === -1));
  });
  return { pool, workers };
}

test('单核环境由调用者串行复测', t => {
  t.mock.method(os, 'availableParallelism', () => 1);
  assert.equal(createReviewPool(), undefined);
});

test('同一次搜索复用两个线程，三类波和更换候选后的结果按原序逐波匹配串行仿真', async t => {
  const { pool, workers } = trackedPool(t);
  const board = structuredClone(require('../layouts/呼噜噜村-玩家挂机阵6w.json'));
  const map = maps[board.scenario.map];
  const ordinary = sampleWaves(map, 8, reviewSeeds.ordinary);
  const mixed = sampleRandomBossWaves(map, 3, reviewSeeds.randomBoss);
  const boss = sampleBossWaves(map, 2, reviewSeeds.boss);
  assert.deepEqual(await pool.run(board, []), []);
  assert.equal(workers.length, 0);
  for (const [candidate, waves] of [[board, ordinary], [board, mixed], [board, boss],
    [{ ...board, cells: {} }, ordinary.slice(0, 1)]]) {
    assert.ok(waves.length);
    const expected = [];
    const serial = prepareEvaluator(candidate, canEvaluate(candidate));
    await serial(waves, undefined, undefined, undefined, (_wave, result) => expected.push(result));
    assert.deepEqual(await pool.run(candidate, waves), expected);
    assert.equal(workers.length, 2);
  }
});

test('逐批正式复测跨越首个样本阶段，汇总与失败记录顺序均与串行一致', async t => {
  const { pool } = trackedPool(t);
  const board = loadBoard('m1');
  const review = prepareReview(board, { samples: 17, randomBossSamples: 0, bossSamples: 2 });
  async function run(options) {
    const failures = [];
    const report = await review.progressive(board, [0, 1, 2], undefined,
      (label, wave, config) => failures.push({ label, wave, config }), options);
    return { report, failures };
  }
  const expected = await run();
  const batches = [];
  const actual = await run({ batch: pool.run, onBatch: count => batches.push(count) });
  assert.deepEqual(batches, [8, 8, 2, 1]);
  assert.deepEqual(actual, expected);
});

test('拒绝超量、混合与重叠批次，关闭可中断未完成的复测且可重复调用', async t => {
  const { pool, workers } = trackedPool(t);
  const board = loadBoard('m1');
  const ordinary = sampleWaves(maps.m1, 9, reviewSeeds.ordinary);
  const [boss] = sampleBossWaves(maps.m1, 1, reviewSeeds.boss);
  await assert.rejects(pool.run(board, ordinary), /最多八个/);
  await assert.rejects(pool.run(board, [ordinary[0], boss]), /同类波次/);
  assert.equal(workers.length, 0);
  const running = assert.rejects(pool.run(board, ordinary.slice(1)), { name: 'AbortError' });
  await assert.rejects(pool.run(board, [boss]), /尚未完成/);
  await Promise.all([pool.close(), pool.close(), running]);
  await assert.rejects(pool.run(board, [boss]), { name: 'AbortError' });
});

test('正式复测线程抛出的路线校验错误会终止整批并回收其余线程', async t => {
  const { pool, workers } = trackedPool(t);
  const board = { ...loadBoard('m1'), terrain: null };
  await assert.rejects(pool.run(board, sampleWaves(maps.m1, 2, reviewSeeds.ordinary)), /请先录入该关的地形/);
  assert.ok(workers.every(worker => worker.threadId === -1));
});

test('正式复测线程意外退出时不返回部分结果', async t => {
  const { pool } = trackedPool(t);
  const started = once(process, 'worker');
  const running = assert.rejects(pool.run(loadBoard('m1'), sampleWaves(maps.m1, 8, reviewSeeds.ordinary)), /提前退出/);
  const [worker] = await started;
  await worker.terminate();
  await running;
});
