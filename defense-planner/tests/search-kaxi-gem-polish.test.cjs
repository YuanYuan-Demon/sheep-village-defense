const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.js');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.js');

const B = Battle;
const S = Stability;

test('卡西村四色晶体的候选可完成最终宝石试配', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 23907, gems: { hong2: 77, huang2: 77, lan2: 77, lv2: 77 }, supports: false };
  const { board: found } = await S.search(board, caps, .99);
  const budget = B.budget(found.cells);
  assert.ok(S.withinBudget(budget, caps));
  assert.ok(Object.keys(budget.gems).length >= 2);
  const stats = await S.evaluate(found, S.sampleWaves(B.maps.m2A, 128, 0x0cb715e1));
  assert.ok(stats.wins >= 122, '通过波数 ' + stats.wins);
});
