'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { selectCases, workload } = require('../scripts/benchmark.ts');
const { maps, hasRoutes, routeRequirements, validateCandidate } = require('../src/evaluation/board-constraints.ts');
const { random } = require('../src/evaluation/wave-sampling.ts');
const Evaluation = require('../src/optimizer/solver-evaluation.ts');
const Seeds = require('../src/optimizer/solver-seeds.ts');
const Topology = require('../src/optimizer/solver-topology.ts');
const B = require('../src/simulation/battle.ts');

function start(name, adaptive) {
  const { board: fixture, caps } = workload(name, 'timed');
  const board = { ...fixture, cells: {}, baseline: {}, searchReference: null };
  const map = maps[board.scenario.map];
  const required = routeRequirements(map);
  const positions = [];
  for (let y = 0; y < board.height; y++) for (let x = 0; x < board.width; x++) {
    if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
  }
  const context = { positions, evaluation: Evaluation.create(board, map), next: random(12345),
    canUseRoutes: routes => hasRoutes(routes, required), topologySeeds: [] };
  if (adaptive !== undefined) context.adaptive = adaptive;
  const iterator = Seeds.generate(board, caps, context);
  async function take() {
    const { done, value } = await iterator.next();
    assert.equal(done, false, name);
    assert.ok(validateCandidate(value, caps, context.canUseRoutes), name);
    return value.cells;
  }
  return { board, caps, context, take, close: () => iterator.return() };
}

const towers = cells => Object.values(cells).filter(cell => cell.level);
const isControl = cell => cell.level === 1 && cell.gem?.startsWith('lan');

test('自适应搜索在八张空底阵核心图首先尝试密集混合、密集哨塔和控场或特殊塔', async () => {
  const fourSentries = 4 * B.towerCost('shaota', 0, B.towers.shaota.lev_max);
  for (const name of selectCases('core')) {
    const { caps, context, take, close } = start(name, true);
    const roll = context.next;
    let draws = 0;
    context.next = () => { draws++; return roll(); };
    try {
      const mixed = await take();
      // Only the four initial sites are randomized. Scanning or replaying the
      // other recipes before the first yield would consume more random draws.
      assert.ok(draws <= 4 * context.positions.length, name);
      assert.ok(B.budget(mixed).total > fourSentries, name);
      assert.ok(towers(mixed).length > 4, name);
      assert.ok(new Set(towers(mixed).map(cell => cell.type)).size > 1, name);
      const sentries = towers(await take());
      assert.ok(draws <= 12 * context.positions.length, name);
      assert.ok(sentries.length > 8 && sentries.every(cell => cell.type === 'shaota'), name);
      const specialized = towers(await take());
      const blue = B.availableGems(caps.gems).some(gem => gem.startsWith('lan'));
      assert.ok(specialized.some(blue ? isControl : cell => cell.type === 'bodongta'), name);
    } finally {
      await close();
    }
  }
});

test('自适应生成器在前两阵后接收最小割，下一阵使用该割集，随后仍生成控场阵', async () => {
  const { board, context, take, close } = start('flame-furnace-144w', true);
  try {
    let cut;
    context.loadTopologySeeds = async () => {
      assert.equal(cut, undefined);
      [cut] = await Topology.cuts(board, 10, context.next, context.canUseRoutes, undefined, 6);
      assert.ok(cut?.length);
      const cells = Object.fromEntries(cut.map(key => [key, { type: 'wall' }]));
      return [{ cells, routes: B.findRoutes({ ...board, cells }) }];
    };
    await take();
    await take();
    assert.equal(cut, undefined);
    const layout = await take();
    assert.ok(cut.every(key => layout[key]));
    assert.ok(towers(layout).length > 8);
    assert.ok(new Set(towers(layout).map(cell => cell.type)).size > 1);
    assert.ok(towers(await take()).some(isControl));
  } finally {
    await close();
  }
});

test('固定搜索和 legacy 保留控场起点，低预算自适应搜索保留攻略与原有前三阵', async () => {
  async function opening(name, adaptive) {
    const { take, close } = start(name, adaptive);
    try {
      return [await take(), await take(), await take()];
    } finally {
      await close();
    }
  }
  const original = await opening('fengwei-20w');
  assert.ok(towers(original[0]).some(isControl));
  assert.equal(towers(original[2]).length, 1);
  assert.deepEqual(await opening('fengwei-20w', false), original);
  for (const name of ['kaxi-22k', 'hululu-70k']) {
    const reference = await opening(name);
    if (name === 'kaxi-22k') assert.ok(Object.values(reference[0]).some(cell => cell.type === 'wall'));
    assert.deepEqual(await opening(name, true), reference);
  }
});
