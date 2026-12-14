const Battle = require('../src/simulation/battle.js');
const Stability = require('../src/evaluation/stability.js');
const SolverNeighborhoods = require('../src/optimizer/solver-neighborhoods.js');
const LayoutSolver = require('../src/optimizer/solver.js');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const B = Battle;
const S = Stability;

function fixture() {
  const board = S.loadBoard('m2A');
  const caps = { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 },
    samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const cells = Object.fromEntries('D2 D3 E5 E6 F1 F7 G4 H6 I4 J1 J5 J7'.split(' ').map(key => [key, { type: 'wall' }]));
  for (const [key, type, level, gem] of [
    ['D4', 'paota', 1, ''], ['D5', 'sandanta', 13, 'hong2'], ['E7', 'paota', 5, ''],
    ['F2', 'sandanta', 14, 'hong2'], ['F3', 'sandanta', 41, 'lv2'], ['G5', 'sandanta', 5, 'lan2'],
    ['H2', 'shaota', 35, 'lan2'], ['I3', 'shaota', 73, 'lv2'],
  ]) cells[key] = { type, level, gem };
  return { board, caps, cells };
}

test('原精调起点在校准引擎中已全样本零漏，组合算子仍可生成合法墙转塔与升级', async () => {
  const { board, caps, cells } = fixture();
  const original = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const report = await S.evaluateLayout(candidate);
  assert.deepEqual([report.stats.wins, report.randomBoss.stats.wins, report.boss.stats.wins], [512, 128, 64]);
  assert.deepEqual([report.stats.waves, report.randomBoss.stats.waves, report.boss.stats.waves], [512, 128, 64]);
  assert.equal(B.budget(cells).total, 21502);
  const variants = SolverNeighborhoods.budgetVariants;
  const split = { ...caps, silver: 21502 + Math.floor((caps.silver - 21502) / 2) };
  const routes = S.canEvaluate(candidate);
  let joint;
  for (const first of variants({ board: candidate, cost: 21502 }, split)) {
    const wall = Object.keys(cells).find(key => cells[key].type === 'wall' && first.cells[key].type !== 'wall');
    if (!wall) continue;
    for (const second of variants({ board: first, cost: B.budget(first.cells).total }, caps, true)) {
      const upgrade = Object.keys(cells).find(key => cells[key].type !== 'wall' && second.cells[key].level > cells[key].level);
      if (!upgrade || !S.withinBudget(B.budget(second.cells), caps)) continue;
      assert.deepEqual(S.canEvaluate(second), routes);
      joint = second;
      break;
    }
    if (joint) break;
  }
  assert.ok(joint, 'must generate a legal wall-to-tower plus existing-tower upgrade');
  assert.deepEqual(cells, original);
});

test('剩余预算精调修复未达标的随机BOSS样本，三类完整复测不退步', async (t) => {
  const { board, caps, cells } = fixture();
  // The unchanged former fixture now passes all 704 samples and would skip
  // polishBudget. Lower only one tower level in the test fixture; restoring
  // that level is known to be feasible without changing the budget or goals.
  cells.F3.level = 40;
  const before = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const original = await S.evaluateLayout(candidate);
  assert.deepEqual([original.stats.wins, original.randomBoss.stats.wins, original.boss.stats.wins], [511, 127, 64]);
  assert.deepEqual([original.stats.waves, original.randomBoss.stats.waves, original.boss.stats.waves], [512, 128, 64]);
  assert.equal(B.budget(cells).total, 21275);
  t.mock.method(LayoutSolver, 'search', async () => ({ board: candidate, tested: 1 }));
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
