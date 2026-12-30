'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');
const { compressionMoves, economies, economyVariants } = require('../src/optimizer/resource-neighborhoods.ts');
const { validateCandidate, hasRoutes, routeRequirements } = require('../src/evaluation/board-constraints.ts');
const { sampleRandomBossWaves } = require('../src/evaluation/wave-sampling.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { workload } = require('../scripts/benchmark.ts');

function formation(count, level = 60) {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  const positions = ['A2', 'B2', 'C2', 'D2', 'E2'].slice(0, count);
  board.cells = Object.fromEntries(positions.map(key => [key, { type: 'shaota', level, gem: '' }]));
  board.cells.B2.gem = 'lan1';
  board.cells.F2 = { type: 'wall' };
  const keys = new Map(positions.map((key, i) => [key, i === 3 ? 0 : 100]));
  return { entry: { board, quick: { keys } }, caps: { silver: B.budget(board.cells).total, gems: { lan1: 1 } } };
}

test('分散投资的首批压价按整级造价缩放，再优先尝试单位造价快评分低的塔', () => {
  const { entry, caps } = formation(5);
  const original = structuredClone(entry);
  const { board } = entry;
  const moves = compressionMoves(entry, caps);
  const scaled = [...economies(entry)];
  const required = routeRequirements(B.maps.m1);
  const routes = B.findRoutes(board);
  for (const index of [2, 1, 0]) assert.deepEqual(moves.next().value, scaled[index]);
  for (let i = 0; i < 10; i++) {
    const candidate = moves.next().value;
    const valid = validateCandidate(candidate, caps, r => hasRoutes(r, required));
    assert.ok(valid);
    assert.ok(valid.budget.total < caps.silver);
    assert.deepEqual(valid.budget.gems, caps.gems);
    assert.deepEqual(valid.routes, routes);
    const changed = Object.keys(board.cells).filter(key => board.cells[key].level !== candidate.cells[key].level);
    assert.equal(changed.length, 1);
    if (i % 5 === 0) assert.equal(changed[0], 'D2');
  }
  assert.deepEqual(moves.next().value, economyVariants(entry, caps).next().value);
  assert.deepEqual(entry, original);
});

test('开销集中或无升级支出时沿用逐塔次序，大部分开销在满级塔时先试深度压价', () => {
  for (const level of [1, 60]) {
    const { entry, caps } = formation(4, level);
    assert.deepEqual([...compressionMoves(entry, caps)], [...economyVariants(entry, caps)]);
  }
  const { entry, caps } = formation(4, B.towers.shaota.lev_max);
  const scaled = [...economies(entry)];
  assert.deepEqual(compressionMoves(entry, caps).next().value, scaled[4]);
});

function saturated() {
  const { board, caps } = workload('hululu-70k', 'review');
  for (const cell of Object.values(board.cells)) {
    if (B.towers[cell.type]) cell.level = B.towers[cell.type].lev_max;
  }
  Object.assign(caps, { silver: B.budget(board.cells).total, samples: 32, randomBossSamples: 16, bossSamples: 8,
    searchSeed: 12345, searchSeconds: 1, profile: true });
  return { board: { ...board, searchMode: 'economy' }, caps };
}

test('训练全胜时仍由正式随机 BOSS 最后一波否决更便宜的批量压价阵', async t => {
  const { board, caps } = saturated();
  const [,, affordable,, cheap] = [...economies({ board })];
  const key = b => JSON.stringify(b.cells);
  const allowed = new Set([key(board), key(affordable)]);
  const last = sampleRandomBossWaves(B.maps[board.scenario.map], caps.randomBossSamples, reviewSeeds.randomBoss).at(-1);
  let clock = 0, rejected = 0;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(B, 'simulate', (plan, _, config) => {
    const failed = config.combatSeed === last.combatSeed && !allowed.has(key(plan.board));
    if (failed && key(plan.board) === key(cheap)) rejected++;
    return { leaks: +failed, leakHP: +failed, pending: 0, minMargin: 1 };
  });
  const result = await S.search(board, caps, .99, () => { clock += .2; });
  assert.ok(rejected > 0);
  assert.equal(result.timed.metTarget, true);
  assert.ok(result.timed.profile.sources['省钱压缩'].trained >= 2);
  assert.deepEqual(result.board.cells, affordable.cells);
  const { stats, randomBoss, boss } = result.review;
  assert.deepEqual([stats.wins, randomBoss.stats.wins, boss.stats.wins], [32, 16, 8]);
  assert.deepEqual(result.review, await S.evaluateLayout(result.board));
});
