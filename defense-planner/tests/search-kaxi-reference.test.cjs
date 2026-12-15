const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');

const B = Battle;
const S = Stability;

test('卡西村高预算候选在同一批复测中漏狼更多时保留较便宜的阵', async (t) => {
  const board = S.loadBoard('m2A');
  const cells = Object.fromEntries('D2 D4 G4 E5 J5 C6 E6 E7 F7'.split(' ').map((key) => [key, { type: 'wall' }]));
  for (const [key, type, level, gem] of [
    ['F1', 'xiangqianta', 1, 'lv1'], ['F2', 'xiangqianta', 1, 'lan1'], ['H2', 'sandanta', 1, 'lan2'],
    ['I2', 'xiangqianta', 1, 'lan1'], ['D3', 'paota', 1, 'lan2'], ['F3', 'paota', 45, 'lv2'],
    ['I3', 'shaota', 96, 'lv2'], ['I4', 'xiangqianta', 1, 'lan1'], ['G5', 'xiangqianta', 1, 'hong2'],
    ['H6', 'shaota', 1, 'lv1'],
  ]) cells[key] = { type, level, gem };
  const caps = { silver: 30000, gems: { hong2: 2, lv2: 2, lan2: 2, lv1: 3, lan1: 3 },
    samples: 2048, randomBossSamples: 128, bossSamples: 64 };
  const expensive = { ...board, cells, limits: caps };
  assert.equal(B.budget(cells).total, 29619);
  assert.ok(S.withinBudget(B.budget(cells), caps));
  t.mock.method(LayoutSolver, 'search', async () => ({ board: expensive, tested: 1 }));
  const old = await S.evaluateLayout(expensive);
  const result = await S.search(board, caps, .99);
  assert.equal(B.budget(result.board.cells).total, 23738);
  assert.equal(result.retainedReference, '卡西村挂机阵');
  assert.equal(result.review.stats.waves, caps.samples);
  assert.ok(result.review.stats.wins > old.stats.wins);
  assert.ok(result.review.boss.stats.wins >= old.boss.stats.wins);
  assert.ok(result.review.randomBoss.stats.wins >= old.randomBoss.stats.wins);
});
