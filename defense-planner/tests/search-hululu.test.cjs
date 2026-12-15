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

test('呼噜噜村的高预算阵在计入暴走狼狂奔后仍能守住多数独立普通波', async () => {
  const board = S.loadBoard('m2B');
  const caps = { silver: 112114, gems: { hong1: 2, lv2: 1 }, supports: false };
  const result = await S.search(board, caps, .99);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.ok(S.routeMetrics(result.board)[0].steps > S.routeMetrics(board)[0].steps);
  const stats = await S.evaluate(result.board, S.sampleWaves(B.maps.m2B, 128, 0x0cb715e1));
  // The former floor of 114 assumed these wolves never used Sprint_Z2.
  assert.ok(stats.wins >= 100, '通过波数 ' + stats.wins);
});
