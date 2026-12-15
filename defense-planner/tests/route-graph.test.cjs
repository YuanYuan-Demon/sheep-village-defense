'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { findRoutes, findRoute, groundGraph, routeLayer, routeGraph, walkSegments } = require('../src/simulation/route-graph.ts');
const { terrainLandmarks } = require('../src/simulation/terrain.ts');
test('manual board preserves outside approach, departure and east-first tie order', () => {
  const b = { width: 3, height: 3, entry: { cell: 'A1', dir: 'west', length: 2 }, exit: { cell: 'C3', dir: 'east', length: 1 }, cells: {} };
  const route = [[-2,0],[-1,0],[0,0],[1,0],[2,0],[2,1],[2,2],[3,2]];
  assert.deepEqual(findRoutes(b), { ground: [route], air: [route] });
  assert.deepEqual(findRoute(b), route);
  assert.equal(findRoute({ ...b, cells: { A1: { type: 'wall' } } }), null);
});
test('terrain BFS keeps north-first tie order and supports air across ground barriers', () => {
  const b = { width: 3, height: 3, terrain: [[10,10,10],[31,20,32],[10,10,10]], cells: {} };
  const north = [[0,1],[0,0],[1,0],[2,0],[2,1]];
  const south = [[0,1],[0,2],[1,2],[2,2],[2,1]];
  assert.deepEqual(findRoute(b), north);
  assert.deepEqual(findRoutes({ ...b, barrierCells: ['B1'] }), { ground: [south], air: [north] });
});
test('directed portal, exit traversal and non-walking jump segments retain semantics', () => {
  const b = { width: 5, height: 1, terrain: [[31,41,20,42,32]], cells: {} };
  const path = [[0,0],[1,0],[3,0],[4,0]];
  assert.deepEqual(findRoute(b), path);
  const graph = groundGraph(b);
  assert.deepEqual(graph.edges.get('B1'), ['D1']);
  assert.deepEqual(graph.edges.get('E1'), []);
  assert.deepEqual(graph.edges.get('D1'), ['E1']);
  assert.deepEqual(routeGraph(b, routeLayer(b, false, terrainLandmarks(b)), true).edges.get('E1'), ['D1']);
  assert.deepEqual(walkSegments(path), [[0,0,1,0],[3,0,1,0]]);
});
test('multiple entrances preserve x-major ordering and blocked route is not silently ignored', () => {
  const b = { width: 3, height: 3, terrain: [[31,10,32],[20,20,20],[31,10,32]], cells: {} };
  assert.deepEqual(findRoutes(b).ground, [[[0,0],[1,0],[2,0]],[[0,2],[1,2],[2,2]]]);
  assert.equal(findRoute({ ...b, barrierCells: ['B3'] }), null);
});
