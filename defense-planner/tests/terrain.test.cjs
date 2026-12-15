'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { terrainAt, canBuild, canWalk, canFly, terrainLandmarks, fixedBarrierCells } = require('../src/simulation/terrain.ts');
const { types } = require('../../data/maps/terrain-types.json');
const board = tile => ({ width: 3, height: 1, terrain: [[31, tile, 32]], cells: {} });

test('terrain module agrees with all generated original terrain flags', () => {
  for (const [id, flags] of Object.entries(types)) {
    const b = board(Number(id));
    assert.equal(terrainAt(b, 1, 0), Number(id));
    assert.equal(canBuild(b, 1, 0), flags.canBuild, id);
    assert.equal(canWalk(b, 1, 0), flags.canWalk, id);
    assert.equal(canFly(b, 1, 0), flags.canFly, id);
  }
  for (const [x, y] of [[-1, 0], [3, 0], [0, -1], [0, 1]]) {
    assert.equal(canWalk(board(10), x, y), false);
    assert.equal(canFly(board(10), x, y), false);
  }
  assert.equal(terrainAt(board(10), 99, 0), undefined);
  assert.equal(canWalk(board(999), 1, 0), false);
  assert.equal(canFly(board(999), 1, 0), false);
});
test('fixed barriers are distinct from purchased buildings and do not block air', () => {
  const base = board(10);
  const occupied = { ...base, cells: { B1: { type: 'wall' } } };
  const blocked = { ...base, barrierCells: ['B1'] };
  assert.equal(canBuild(occupied, 1, 0), true);
  assert.equal(canBuild(blocked, 1, 0), false);
  for (const b of [occupied, blocked]) {
    assert.equal(canWalk(b, 1, 0), false);
    assert.equal(canFly(b, 1, 0), true);
  }
  assert.deepEqual(fixedBarrierCells(blocked), new Set(['B1']));
  assert.deepEqual(fixedBarrierCells(base), new Set());
  for (const barrierCells of [null, 'B1', ['B1','B1'], ['D1'], ['A1'], ['C1'], ['B01']]) {
    assert.throws(() => fixedBarrierCells({ ...base, barrierCells }), /barrier/i);
  }
  assert.throws(() => fixedBarrierCells({ ...occupied, barrierCells: ['B1'] }), /overlapping/);
  assert.throws(() => fixedBarrierCells({ ...board(42), barrierCells: ['B1'] }), /overlapping/);
});
test('landmarks use x-major traversal and retain the first matching portal exit', () => {
  const b = { width: 4, height: 3, terrain: [[31, 10, 42, 32], [42, 43, 44, 10], [10, 31, 46, 32]], cells: {} };
  const { entrances, exits, portals } = terrainLandmarks(b);
  assert.deepEqual(entrances, [[0,0],[1,2]]);
  assert.deepEqual([...exits], ['D1','D3']);
  assert.deepEqual(portals, new Map([[41,[0,1]],[43,[2,1]],[45,[2,2]]]));
});
test('manual board preserves legacy site eligibility outside bounds and end exclusions', () => {
  const b = { width: 3, height: 1, entry: { cell: 'A1', dir: 'west', length: 1 }, exit: { cell: 'C1', dir: 'east', length: 1 }, cells: {} };
  assert.equal(canBuild(b, 0, 0), false);
  assert.equal(canBuild(b, 2, 0), false);
  assert.equal(canBuild(b, -1, 0), true);
  assert.equal(canWalk(b, -1, 0), false);
});
