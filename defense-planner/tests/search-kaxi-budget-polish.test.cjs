const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const SolverNeighborhoods = require('../src/optimizer/solver-neighborhoods.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');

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

test('卡西村原精调起点保留完整基线，组合算子可生成合法墙转塔与升级', async () => {
  const { board, caps, cells } = fixture();
  const original = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const report = await S.evaluateLayout(candidate);
  assert.deepEqual([report.stats.wins, report.randomBoss.stats.wins, report.boss.stats.wins], [511, 128, 64]);
  assert.deepEqual([report.stats.leaks, report.stats.leakHP], [1, 180]);
  assert.deepEqual([report.stats.pending, report.randomBoss.stats.pending, report.boss.stats.pending], [0, 0, 0]);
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

// Preserve both historical F3 levels. Level 40 now covers ordinary failures
// only. At level 39 the same wave prefix also exercises a random boss loss.
for (const [level, cost, wins, ordinaryHP, bossHP] of [
  [40, 21275, [509, 128, 64], 901, 0],
  [39, 21054, [508, 127, 64], 1525, 685],
]) test(`卡西村 F3 等级 ${level} 的剩余预算精调修复漏出，三类完整复测不退步`, async (t) => {
  const { board, caps, cells } = fixture();
  cells.F3.level = level;
  const before = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const original = await S.evaluateLayout(candidate);
  assert.deepEqual([original.stats.wins, original.randomBoss.stats.wins, original.boss.stats.wins], wins);
  assert.deepEqual([original.stats.leakHP, original.randomBoss.stats.leakHP], [ordinaryHP, bossHP]);
  assert.deepEqual([original.stats.pending, original.randomBoss.stats.pending, original.boss.stats.pending], [0, 0, 0]);
  assert.deepEqual([original.stats.waves, original.randomBoss.stats.waves, original.boss.stats.waves], [512, 128, 64]);
  assert.equal(B.budget(cells).total, cost);
  t.mock.method(LayoutSolver, 'search', async () => ({ board: candidate, tested: 1 }));
  const result = await S.search({ ...board, limits: caps }, caps, .99);
  assert.ok(result.tested > 1);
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
