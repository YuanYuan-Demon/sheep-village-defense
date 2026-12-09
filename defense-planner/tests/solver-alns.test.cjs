const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { runAlns } = require('../src/optimizer/solver-alns.js');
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
test('可选 Python 参考实现的等迭代轨迹对照', { skip: process.env.SHEEP_COMPARE_PYTHON !== '1' }, async () => {
  const python = require('../experiments/python-alns/alns-bridge.cjs').runAlns;
  assert.deepEqual(await trace(runAlns), await trace(python));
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
