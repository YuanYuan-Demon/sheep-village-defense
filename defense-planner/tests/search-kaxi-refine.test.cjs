const Battle = require('../src/simulation/battle.js');
const Stability = require('../src/evaluation/stability.js');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const B = Battle;
const S = Stability;

test('卡西村挂机阵直接补强后普通波零漏，两类 BOSS 通关数不下降', async () => {
  const { cells, terrain, limits } = require('../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json');
  const caps = { ...limits, silver: 30000, randomBossSamples: 128, bossSamples: 64 };
  const original = structuredClone(cells);
  const board = { ...S.loadBoard('m2A', terrain), cells, limits: caps };
  const before = await S.evaluateLayout(board);
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99);
  assert.equal(before.stats.wins, 511);
  assert.equal(result.review.stats.wins, 512);
  assert.deepEqual([result.review.randomBoss.stats.wins, result.review.boss.stats.wins], [128, 64]);
  assert.ok(result.improved >= 1);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.deepEqual(board.cells, original);
  assert.ok(!Object.hasOwn(result.board, 'searchMode'));
});
