const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.js');
const SolverNeighborhoods = require('../src/optimizer/solver-neighborhoods.js');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.js');

const B = Battle;
const S = Stability;

test('比丘村已达标的旧阵也会试换哨塔宝石，包括把腾出的红碎片移到空槽', async () => {
  const board = B.preset();
  board.baseline = {};
  board.cells = Object.fromEntries(['B1', 'D2', 'E2', 'B5', 'C5', 'D5'].map((key) => [key, { type: 'wall' }]));
  Object.assign(board.cells, {
    A3: { type: 'shaota', level: 35, gem: 'hong1' },
    B3: { type: 'xiangqianta', level: 1, gem: 'hong1' },
    C3: { type: 'shaota', level: 33, gem: 'lv1' },
    E4: { type: 'shaota', level: 33, gem: '' },
    F4: { type: 'xiangqianta', level: 1, gem: 'hong1' },
  });
  const caps = { silver: 10000, gems: { hong1: 3, lv1: 3 } };
  const original = structuredClone(board);
  const { board: winner } = await S.search(board, caps, .99);
  assert.deepEqual(board, original);
  assert.ok(S.withinBudget(B.budget(winner.cells), caps));
  const [bossBefore, bossAfter] = await Promise.all([S.evaluateBoss(board), S.evaluateBoss(winner)]);
  assert.ok(bossAfter.stats.wins > bossBefore.stats.wins);

  const recycled = [...SolverNeighborhoods.gemPolish({ board }, caps)].find(({ cells }) =>
    cells.A3.gem === 'lv1' && cells.C3.gem === 'lv1' && cells.E4.gem === 'hong1');
  assert.ok(recycled);
  assert.ok(S.withinBudget(B.budget(recycled.cells), caps));
  const waves = S.sampleWaves(B.maps.m2, 512, 0x0cb715e1);
  const before = await S.evaluate(board, waves);
  const after = await S.evaluate(recycled, waves);
  assert.ok(after.wins > before.wins || (after.wins === before.wins && after.leakHP < before.leakHP));
});
