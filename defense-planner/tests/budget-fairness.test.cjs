'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');
const { budgetVariants, createBudgetRotation } = require('../src/optimizer/resource-neighborhoods.ts');

const layoutKey = cells => JSON.stringify(Object.keys(cells).sort().map(key => [key, cells[key]]));

function fixture() {
  const board = structuredClone(require('../layouts/呼噜噜村-玩家挂机阵6w.json'));
  return { board, cost: B.budget(board.cells).total };
}

function take(candidates, limit) {
  const batch = [];
  for (const candidate of candidates) {
    batch.push(candidate);
    if (batch.length === limit) break;
  }
  return batch;
}

test('呼噜噜村 7 万首批 16 项包含 D5 相邻升级和多个墙位，且不受格子录入顺序影响', () => {
  const entry = fixture(), { board, cost } = entry, caps = board.limits;
  const before = structuredClone(board);
  assert.deepEqual([cost, caps.silver], [64802, 70000]);
  const legacy = [...budgetVariants(entry, caps)];
  assert.equal(legacy.findIndex(x => x.cells.D5.level === 30), 73);
  const rotated = [...createBudgetRotation(layoutKey)(entry, caps)];
  const reversed = { ...board, cells: Object.fromEntries(Object.entries(board.cells).reverse()) };
  assert.deepEqual([...createBudgetRotation(layoutKey)({ board: reversed, cost }, caps)], rotated);
  const first = rotated.slice(0, 16);
  assert.deepEqual(first.map(x => x.cells.D5.level).filter(level => level > 29), [31, 30]);
  const evaluation = require('../src/optimizer/solver-evaluation.ts').create(board, B.maps[board.scenario.map]);
  const ranked = first.map(x => ({ level: x.cells.D5.level, score: evaluation.inspect(x, S.canEvaluate(x)).score }));
  assert.deepEqual(ranked.sort((a, b) => b.score - a.score).slice(0, 2).map(x => x.level), [31, 30]);
  const walls = Object.keys(board.cells).filter(key => board.cells[key].type === 'wall');
  assert.equal(walls.filter(key => first.some(x => x.cells[key].type !== 'wall')).length, 4);

  const layouts = variants => new Set(variants.map(x => JSON.stringify(x.cells)));
  assert.equal(layouts(rotated).size, rotated.length);
  assert.deepEqual(layouts(rotated), layouts(legacy));
  const routes = S.canEvaluate(board);
  for (const candidate of rotated) {
    assert.ok(S.withinBudget(B.budget(candidate.cells), caps));
    assert.deepEqual(S.canEvaluate(candidate), routes);
    assert.equal(candidate.cells.D5.gem, 'huang2');
  }
  assert.deepEqual(board, before);
});

test('同一父阵被截断后从下一项继续，直至遍历完毕；不同父阵和银币上限互不影响', () => {
  const entry = fixture(), caps = entry.board.limits;
  const rotate = createBudgetRotation(layoutKey);
  const expected = [...createBudgetRotation(layoutKey)(entry, caps)];
  const seen = take(rotate(entry, caps), 1);
  const other = { board: expected[0], cost: B.budget(expected[0].cells).total };
  const lower = { ...caps, silver: caps.silver - 500 };
  for (const [parent, limits] of [[other, caps], [entry, lower]]) {
    assert.deepEqual(take(rotate(parent, limits), 1), take(createBudgetRotation(layoutKey)(parent, limits), 1));
  }
  const copy = structuredClone(entry);
  copy.board.cells = Object.fromEntries(Object.entries(copy.board.cells).reverse());
  while (seen.length < expected.length) {
    const batch = take(rotate(copy, caps), Math.min(7, expected.length - seen.length));
    assert.ok(batch.length);
    assert.equal(batch[0].terrain, copy.board.terrain);
    seen.push(...batch);
  }
  assert.deepEqual(seen, expected);
  assert.deepEqual(take(rotate(entry, caps), 1), expected.slice(0, 1));
});

test('预算不足、满级、辅助建筑不占升级名额，仅够一级时无重复或降级', () => {
  const board = { ...S.loadBoard('m1'), cells: {
    B2: { type: 'shaota', level: B.towers.shaota.lev_max },
    C2: { type: 'denglou' }, D2: { type: 'wall' }, E2: { type: 'shaota', level: 1, gem: 'hong1' },
  } };
  const cost = B.budget(board.cells).total;
  const entry = { board, cost, signature: 'parent' };
  const rotate = createBudgetRotation(layoutKey);
  const silver = cost + B.towerCost('shaota', 0, 2) - B.towerCost('shaota', 0, 1);
  assert.deepEqual([...rotate(entry, { silver: cost })], []);
  assert.deepEqual([...rotate(entry, { silver: silver - 1 })], []);
  const only = [...rotate(entry, { silver })];
  assert.equal(only.length, 1);
  assert.deepEqual(only[0].cells.E2, { ...board.cells.E2, level: 2 });
  const caps = { silver: cost + 1000 };
  const upgrades = [...budgetVariants(entry, caps, true)];
  assert.equal(upgrades.length, 1);
  assert.deepEqual(take(rotate(entry, caps), 1), upgrades);
});
