const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const B = globalThis.Battle;
const S = globalThis.Stability;

test('剩余预算精调可组合墙转塔与升级，三类复测不退步', async (t) => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 },
    samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const cells = Object.fromEntries('D2 D3 E5 E6 F1 F7 G4 H6 I4 J1 J5 J7'.split(' ').map(key => [key, { type: 'wall' }]));
  for (const [key, type, level, gem] of [
    ['D4', 'paota', 1, ''], ['D5', 'sandanta', 13, 'hong2'], ['E7', 'paota', 5, ''],
    ['F2', 'sandanta', 14, 'hong2'], ['F3', 'sandanta', 41, 'lv2'], ['G5', 'sandanta', 5, 'lan2'],
    ['H2', 'shaota', 35, 'lan2'], ['I3', 'shaota', 73, 'lv2'],
  ]) cells[key] = { type, level, gem };
  const before = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const original = await S.evaluateLayout(candidate);
  // Post-movement status decay and skill counters change the diagnostic starting layout, not the acceptance target.
  assert.deepEqual([original.stats.wins, original.randomBoss.stats.wins, original.boss.stats.wins], [503, 126, 64]);
  assert.equal(B.budget(cells).total, 21502);
  t.mock.method(globalThis.LayoutSolver, 'search', async () => ({ board: candidate, tested: 1 }));
  const result = await S.search({ ...board, limits: caps }, caps, .99);
  assert.ok(result.review.stats.wins >= 511, JSON.stringify(result.review));
  assert.equal(result.review.randomBoss.stats.wins, 128);
  assert.equal(result.review.boss.stats.wins, 64);
  const reviewed = [result.review.stats, result.review.randomBoss.stats, result.review.boss.stats];
  assert.deepEqual(reviewed.map(stats => stats.waves), [512, 128, 64]);
  assert.deepEqual(reviewed.map(stats => stats.pending), [0, 0, 0]);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.deepEqual(S.canEvaluate(result.board), S.canEvaluate(candidate));
  assert.deepEqual(cells, before);
});
