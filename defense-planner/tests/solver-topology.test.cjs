const Battle = require('../src/simulation/battle.ts');
const TerrainData = require('../src/data/terrain-data.js');
const SolverTopology = require('../src/optimizer/solver-topology.ts');
const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/optimizer/solver-topology.ts');

const B = Battle;
const { cuts } = SolverTopology;
const valid = ({ ground, air }) => ground.every(Boolean) && air.every(Boolean);
const roll = () => .5;
const steps = ({ ground }) => ground.map((route) => route.length - 1);

function boardFor(terrain) {
  return { terrain, width: terrain[0].length, height: terrain.length, cells: {} };
}

function withWalls(board, walls) {
  const cells = { ...board.cells };
  for (const key of walls) cells[key] = { type: 'wall' };
  return { ...board, cells };
}

test('巴罗村须一起放四座墙才能把最短路径从 13 步延至 15 步', async () => {
  const board = boardFor(TerrainData.m1);
  const before = structuredClone(board);
  assert.deepEqual(steps(B.findRoutes(board)), [13]);
  for (let budget = 0; budget < 4; budget++) {
    assert.deepEqual(await cuts(board, budget, roll, valid), []);
  }
  const alternatives = await cuts(board, 4, roll, valid);
  assert.ok(alternatives.length > 0);
  for (const cut of alternatives) {
    assert.equal(cut.length, 4);
    const routes = B.findRoutes(withWalls(board, cut));
    assert.ok(valid(routes));
    assert.deepEqual(steps(routes), [15]);
  }
  assert.deepEqual(board, before);
});

test('卡西村能分别绕长两个入口的路线，任一割集都保留两路和空路', async () => {
  const board = boardFor(TerrainData.m2A);
  assert.deepEqual(steps(B.findRoutes(board)), [13, 13]);
  const alternatives = await cuts(board, 4, roll, valid);
  const lengths = alternatives.map((cut) => {
    assert.ok(cut.length <= 4);
    const routes = B.findRoutes(withWalls(board, cut));
    assert.ok(valid(routes));
    return steps(routes);
  });
  assert.ok(lengths.some(([left, right]) => left > 13 && right === 13));
  assert.ok(lengths.some(([left, right]) => right > 13 && left === 13));
});

test('有向传送与多出口使用与战斗相同的边', async () => {
  const tiles = { S: 31, E: 32, '.': 10, '#': 20, P: 41, Q: 42 };
  const terrain = ['S.P#E', '...#.', '...#.', '...Q.', '....E']
    .map((row) => [...row].map((tile) => tiles[tile]));
  const board = boardFor(terrain);
  const graph = B.groundGraph(board);
  assert.deepEqual(graph.edges.get('C1'), ['D4']);
  assert.ok(!graph.edges.get('D4').includes('C1'));
  assert.deepEqual(graph.exits, ['E1', 'E5']);
  assert.deepEqual(steps(B.findRoutes(board)), [5]);
  const alternatives = await cuts(board, 1, roll, valid);
  assert.ok(alternatives.some((cut) => cut[0] === 'B1'));
  for (const cut of alternatives) {
    const routes = B.findRoutes(withWalls(board, cut));
    assert.ok(valid(routes));
    assert.ok(routes.ground[0].length > 6);
  }
});

test('割集搜索传递取消检查', async () => {
  const board = boardFor(TerrainData.m1);
  await assert.rejects(cuts(board, 4, roll, valid, () => {
    throw new Error('已取消');
  }), /已取消/);
});

test('corridor seeds preserve original board and all required routes', async () => {
  const board=boardFor(TerrainData.m1), original=structuredClone(board);
  const seeds=await SolverTopology.corridorSeeds(board,4,valid);
  assert.ok(seeds.length>0);
  const signatures=new Set();
  for(const seed of seeds){
    assert.ok(Object.keys(seed.cells).length<=4);
    const routes=B.findRoutes({...board,cells:seed.cells});
    assert.deepEqual(seed.routes,routes);
    assert.ok(valid(routes));
    const lengths=routes.ground.map(route=>B.walkSegments(route).length);
    assert.equal(seed.merit,Math.min(...lengths)+lengths.reduce((a,b)=>a+b,0));
    const signature=JSON.stringify(routes.ground);
    assert.ok(!signatures.has(signature));signatures.add(signature);
  }
  assert.deepEqual(board,original);
});
