const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { runAlns, createAlnsScheduler } = require('../src/optimizer/solver-alns.js');
const config = { operators: ['a', 'b', 'c'], runs: [{ id: 0, value: 1, iterations: 8 }, { id: 10, value: 1, iterations: 4 }], seed: 0x5c3de452 };
async function trace(run, seed = config.seed) {
  const calls = [];
  const result = await run({ ...config, seed }, async p => {
    calls.push([p.run, p.iteration, p.operator, p.id]);
    return { id: p.run * 100 + p.iteration + 1, value: 1 + (p.operator - 1) * .04 - p.iteration * .012 };
  });
  return JSON.parse(JSON.stringify({ calls, result }));
}
test('默认种子保留旧浏览器 ALNS 的完整调度轨迹', async () => {
  assert.deepEqual(await trace(runAlns), {
    calls: [[0,0,1,0],[0,1,2,1],[0,2,2,2],[0,3,2,3],[0,4,2,4],[0,5,0,5],[0,6,1,6],[0,7,0,6],[1,0,1,10],[1,1,1,101],[1,2,1,102],[1,3,1,103]],
    result: [{ id: 8, value: .876 }, { id: 104, value: .964 }],
  });
});
test('Node 与浏览器执行相同引擎和多种种子', async () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../src/optimizer/solver-alns.js'), 'utf8'), context);
  for (const seed of [0, 1, 0x5c3de452, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(await trace(runAlns, seed), await trace(context.SolverAlns.runAlns, seed));
    assert.deepEqual(await trace(runAlns, seed), await trace(runAlns, seed));
  }
  assert.notDeepEqual(await trace(runAlns, 1), await trace(runAlns, 2));
});
test('ALNS 拒绝非法输入和非法候选并传播取消', async () => {
  await assert.rejects(runAlns({ ...config, seed: -1 }, async () => ({})), RangeError);
  await assert.rejects(runAlns({ ...config, operators: ['a', 'a'] }, async () => ({})), TypeError);
  await assert.rejects(runAlns(config, async () => ({ id: 1, value: NaN })), TypeError);
  const stop = new Error('cancelled');
  await assert.rejects(runAlns(config, async () => { throw new Error('must not run'); }, () => { throw stop; }), e => e === stop);
});

test('限时 ALNS 可跨重启保留算子权重且不改变旧接口', async () => {
  const operatorWeights = [1];
  const single = { operators: ['a'], runs: [{ id: 0, value: 1, iterations: 1 }], seed: 1, operatorWeights };
  await runAlns(single, async () => ({ id: 1, value: 0 }));
  assert.ok(Math.abs(operatorWeights[0] - 1.6) < 1e-12);
  await runAlns(single, async () => ({ id: 1, value: 0 }));
  assert.ok(Math.abs(operatorWeights[0] - 2.11) < 1e-12);
  await assert.rejects(runAlns({ ...single, operatorWeights: [0] }, async () => ({ id: 1, value: 0 })), TypeError);
});

test('限时调度不给原地不动或同分同拓扑候选奖励，并跨批保留停滞', async () => {
  const scheduler = createAlnsScheduler(['迷宫重构']);
  const config = { operators: ['迷宫重构'], seed: 1, scheduler,
    runs: [{ id: 0, value: 1, iterations: 6 }] };
  await runAlns(config, async ({ id }) => ({ id, value: 1, work: 4 }));
  await runAlns(config, async ({ id }) => ({ id, value: 1, work: 4 }));
  assert.equal(scheduler.stats.stagnation, 12);
  assert.equal(scheduler.stats.operators[0].noOps, 12);
  assert.equal(scheduler.stats.operators[0].reward, 0);
  assert.equal(scheduler.stats.operators[0].work, 48);
  await runAlns(config, async ({ id }) => ({ id: id + 1, value: 1, work: 1 }));
  assert.equal(scheduler.stats.operators[0].reward, 0);
  assert.ok(scheduler.stats.escapeSelections > 0);
  assert.ok(scheduler.temperature(5, 6) > .11);
});

test('调度偏向单位工作量收益更高的算子但保留探索', async () => {
  const operators = ['廉价', '昂贵', '无效'];
  const scheduler = createAlnsScheduler(operators);
  await runAlns({ operators, scheduler, seed: 42,
    runs: [{ id: 0, value: 1000, iterations: 240 }] }, async ({ operator, id }) =>
    operator === 2 ? { id, value: 1000 - id, work: 1 }
      : { id: id + 1, value: 999 - id, work: operator === 0 ? 1 : 30 });
  const [cheap, costly, noop] = scheduler.stats.operators;
  assert.ok(cheap.calls > costly.calls);
  assert.ok(costly.calls > 0 && noop.calls > 0);
  assert.equal(noop.reward, 0);
  assert.equal(noop.calls, noop.noOps);
  assert.equal(cheap.calls + costly.calls + noop.calls, 240);
});

test('停滞后的升温与拓扑探索可越过合成局部最优，跨批次延续接受状态', async () => {
  const operators = ['局部', '迷宫重构'];
  const scheduler = createAlnsScheduler(operators);
  let start = { id: 0, value: 1 };
  let best = start;
  for (let batch = 0; batch < 40; batch++) {
    const [result] = await runAlns({ operators, scheduler, seed: batch,
      runs: [{ ...start, iterations: 6 }] }, async ({ operator, id }) => {
      if (id === 1) return { id: 2, value: .5 };
      if (id === 2) return { id, value: .5 };
      return operator === 1 && scheduler.stats.stagnation >= 12
        ? { id: 1, value: 1.15, novelTopology: true } : { id, value: 1 };
    });
    if (result.value < best.value) best = result;
    start = scheduler.last;
    if (best.id === 2) break;
  }
  assert.equal(best.id, 2);
  assert.ok(scheduler.stats.uphillAccepted > 0);
  assert.ok(scheduler.stats.escapeSelections > 0);
});

test('新调度器的固定种子轨迹在 Node 与浏览器一致', async () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../src/optimizer/solver-alns.js'), 'utf8'), context);
  async function execute(api) {
    const scheduler = api.createAlnsScheduler(config.operators);
    const calls = [];
    const result = await api.runAlns({ ...config, scheduler }, async p => {
      calls.push([p.operator, p.id, p.explore]);
      return { id: p.run * 100 + p.iteration + 1, value: 1 - p.iteration * .01,
        work: p.operator + 1 };
    });
    return JSON.parse(JSON.stringify({ calls, result, stats: scheduler.stats }));
  }
  assert.deepEqual(await execute({ runAlns, createAlnsScheduler }), await execute(context.SolverAlns));
  await assert.rejects(runAlns({ ...config, scheduler: createAlnsScheduler(['wrong']) }, async () => ({})), TypeError);
});
