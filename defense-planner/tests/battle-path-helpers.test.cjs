'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { pathFromPoint, landingCells } = require('../src/simulation/battle-path-helpers.ts');
const { routeLayer, terrainLandmarks } = (() => ({ ...require('../src/simulation/route-graph.ts'), ...require('../src/simulation/terrain.ts') }))();
const board = (terrain) => ({width:terrain[0].length,height:terrain.length,terrain,cells:{}});
const layer = b => routeLayer(b,false,terrainLandmarks(b));
test('sub-cell point approaching next grid preserves fractional progress',()=>{
  const b=board([[31,10,10,32]]);
  const route=pathFromPoint(b,layer(b),1.25,0);
  assert.deepEqual(route,{route:[[1,0],[2,0],[3,0]],progress:.25});
});
test('unreachable open position falls back to reachable route; disconnected board is not a route',()=>{
  const b=board([[31,20,10,32]]);
  const route=pathFromPoint(b,layer(b),0,0);
  assert.deepEqual(route,{route:[[2,0],[3,0]],progress:0});
  assert.deepEqual(pathFromPoint(b,{isOpen:()=>false,exits:new Set(),visitNeighbors:()=>{}},0,0),{route:null,progress:0});
});
test('landing candidates use reverse distance, exact interval and nearest fallback',()=>{
  const b=board([[31,10,10,10,32]]);
  assert.deepEqual(landingCells(b,2,3),[[2,0],[1,0]]);
  assert.deepEqual(landingCells(b,99,100),[[0,0]]);
});
