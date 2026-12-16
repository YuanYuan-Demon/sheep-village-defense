'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { cellKey, position, distance, inside, faces, outside, directions, terrainDirections, manualDirections } = require('../src/simulation/grid-geometry.ts');

test('grid coordinates round-trip, including legacy outside keys', () => {
  for (let x = -2; x <= 24; x++) {
    for (let y = -2; y <= 24; y++) {
      assert.deepEqual(position(cellKey(x, y)), [x, y]);
    }
  }
  assert.equal(cellKey(0, 0), 'A1');
  assert.equal(cellKey(23, 23), 'X24');
  assert.equal(cellKey(-1, 0), '@1');
  assert.equal(cellKey(0, -1), 'A0');
});

test('direction ordering and shared vectors retain BFS tie-breaks', () => {
  assert.deepEqual(Object.keys(directions), ['north', 'east', 'south', 'west']);
  assert.deepEqual(terrainDirections, [[0, -1], [1, 0], [0, 1], [-1, 0]]);
  assert.deepEqual(manualDirections, [[1, 0], [0, 1], [-1, 0], [0, -1]]);
  assert.equal(terrainDirections[0], directions.north);
  assert.equal(manualDirections[0], directions.east);
});

test('bounds and faces preserve rectangular, corner and one-cell behavior', () => {
  const board = { width: 4, height: 3 };
  for (const [x, y] of [[0, 0], [3, 2], [0.5, 2.5]]) assert.equal(inside(board, x, y), true);
  for (const [x, y] of [[-1, 0], [0, -1], [4, 0], [0, 3], [NaN, 0]]) assert.equal(inside(board, x, y), false);
  assert.deepEqual(faces(0, 0, 4, 3), ['north', 'west']);
  assert.deepEqual(faces(3, 2, 4, 3), ['east', 'south']);
  assert.deepEqual(faces(1, 1, 4, 3), []);
  assert.deepEqual(faces(0, 0, 1, 1), ['north', 'east', 'south', 'west']);
});

test('outside uses default or explicit length without clipping', () => {
  assert.deepEqual(outside({ cell: 'A1', dir: 'north', length: 2 }), [0, -2]);
  assert.deepEqual(outside({ cell: 'D3', dir: 'east', length: 2 }), [5, 2]);
  assert.deepEqual(outside({ cell: 'D3', dir: 'south', length: 2 }), [3, 4]);
  assert.deepEqual(outside({ cell: 'A1', dir: 'west', length: 2 }), [-2, 0]);
  assert.deepEqual(outside({ cell: 'A1', dir: 'west', length: 2 }, 0), [0, 0]);
  assert.deepEqual(outside({ cell: 'A1', dir: 'west', length: 2 }, .5), [-.5, 0]);
});

test('distance preserves Euclidean and fractional coordinates', () => {
  assert.equal(distance(0, 0, 3, 4), 5);
  assert.equal(distance(-1.5, 2, .5, 2), 2);
  assert.equal(distance(0, 0, 1, 1), Math.SQRT2);
  assert.equal(distance(2, 3, 2, 3), 0);
});

test('canary: Euclidean distance is symmetric across fractional outside positions', () => {
  assert.equal(distance(-1.5, 0.5, 1.5, 4.5), 5);
  assert.equal(distance(1.5, 4.5, -1.5, 0.5), 5);
});
