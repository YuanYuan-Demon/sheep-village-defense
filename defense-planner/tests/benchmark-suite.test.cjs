'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, workload, selectCases } = require('../scripts/benchmark.cjs');
const B = globalThis.Battle;
const S = globalThis.Stability;

const groups = [
  [['aiyier-32w', 'm5', 378716], ['andiya-10w', 'm3', 105196]],
  [["flame-furnace-144w","m0E",1493857],["silver-snake-169w","m0D",1747933]],
  [["hook-factory-90w","m12B",959436],["life-forest-398w","m0J",4001853]],
  [["fengwei-20w","m2Bw4",211260],["xiangshu-914w","m888",9195138]]
];
test('四大图核心套件各两张地图，保留原五项历史基准', () => {
  const expected = groups.flat().map(([name]) => name);
  assert.deepEqual(selectCases('core'), expected);
  assert.equal(new Set(expected).size, 8);
  assert.equal(parse(['--case', 'core']).case, 'core');
  for (let i = 0; i < groups.length; i++) {
    const group = 'group' + (i + 1);
    assert.deepEqual(selectCases(group), groups[i].map(([name]) => name));
    assert.equal(parse(['--case', group]).case, group);
  }
  assert.deepEqual(selectCases('historical'), ['aiyier-32w','andiya-10w','kaxi-22k','kaxi-22k-large','hululu-70k']);
  const all = selectCases('all');
  assert.equal(all.length, 11);
  assert.equal(new Set(all).size, 11);
  assert.ok(expected.every(name => all.includes(name)));
  assert.throws(() => selectCases('unknown'), /Unknown --case/);
});
test('核心套件采用合法玩家阵、实际预算、原库存与完整三类波型', () => {
  for (const [name, map, cost] of groups.flat()) {
    const { board, caps } = workload(name, 'timed');
    const review = workload(name, 'review');
    const config = B.maps[map];
    assert.equal(board.scenario.map, map);
    assert.equal(board.scenario.score, config.scoreMax - 1);
    assert.deepEqual(board.cells, review.board.cells);
    assert.equal(B.budget(board.cells).total, cost);
    assert.equal(caps.silver, cost);
    assert.deepEqual(caps.gems, B.budget(board.cells).gems);
    assert.deepEqual([caps.samples, caps.randomBossSamples, caps.bossSamples], [512,128,64]);
    assert.ok(S.withinBudget(B.budget(board.cells), caps));
    assert.ok(S.validateCandidate(board, caps, () => Boolean(S.canEvaluate(board))));
    for (const id of [...config.wolves, ...config.boss, ...config.randomBoss.map(x => x[1])]) assert.ok(B.wolves[id], name + ': ' + id);
    assert.equal(S.sampleWaves(config, 1, 123).length, 1);
    assert.equal(S.sampleRandomBossWaves(config, 1, 123).length, 1);
    assert.equal(S.sampleBossWaves(config, 1, 123).length, 1);
  }
});
