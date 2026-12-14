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

test('卡西村银币低于挂机参考阵造价时，仍可降级复用路线参与搜索', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 },
    samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const result = await S.search({ ...board, limits: caps }, caps, .99);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.ok(result.review.stats.wins >= 511, JSON.stringify(result.review));
  assert.equal(result.review.randomBoss.stats.wins, 128);
  assert.equal(result.review.boss.stats.wins, 64);
  assert.deepEqual(board.cells, {});
});
