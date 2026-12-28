const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');

const B = Battle;
const S = Stability;

test('卡西村挂机阵三类已全胜，补强保持全胜并提升最小击杀余量', async () => {
  const { cells, terrain, limits } = require('../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json');
  const caps = { ...limits, silver: 30000, randomBossSamples: 128, bossSamples: 64 };
  const original = structuredClone(cells);
  const board = { ...S.loadBoard('m2A', terrain), cells, limits: caps };
  const before = await S.evaluateLayout(board);
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99);
  const modes = report => [report.stats, report.randomBoss.stats, report.boss.stats];
  for (const report of [before, result.review]) {
    assert.deepEqual(modes(report).map(m => m.waves), [512, 128, 64]);
    assert.deepEqual(modes(report).map(m => m.pending), [0, 0, 0]);
  }
  assert.deepEqual(modes(before).map(m => m.wins), [512, 128, 64]);
  const weakest = report => Math.min(...modes(report).map(m => m.margin));
  assert.ok(weakest(result.review) > weakest(before) + .01);
  assert.equal(result.review.stats.wins, 512);
  assert.deepEqual([result.review.randomBoss.stats.wins, result.review.boss.stats.wins], [128, 64]);
  assert.ok(result.improved >= 1);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.deepEqual(board.cells, original);
  assert.ok(!Object.hasOwn(result.board, 'searchMode'));
});
