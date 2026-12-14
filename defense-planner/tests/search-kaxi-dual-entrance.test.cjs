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

test('卡西村双入口的预算阵在独立普通波中同时守住两路', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 20000, gems: { lv2: 2, hong1: 1 }, supports: false };
  const result = await S.search(board, caps, .99);
  assert.deepEqual(board.cells, {});
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  const routes = S.canEvaluate(result.board);
  assert.equal(routes.ground.length, 2);
  assert.ok(routes.air.every(Boolean));
  // A separate seed from both search stages. The previous generator passed 48/128.
  const stats = await S.evaluate(result.board, S.sampleWaves(B.maps.m2A, 128, 0x0cb715e1));
  assert.ok(stats.wins >= 105, '通过波数 ' + stats.wins);
});
