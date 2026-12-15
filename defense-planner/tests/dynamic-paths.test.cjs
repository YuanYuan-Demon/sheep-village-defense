'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { dynamicPaths } = require('../src/simulation/dynamic-paths.ts');
const terrain = rows => ({ width: rows[0].length, height: rows.length, terrain: rows, cells: {} });
const unit = (index = 0, charm = -20, flying = false) => ({
  index, data: { charm }, flying, entrance: 0, route: null,
  progress: 0, finish: 0, speed: 0, speedSub: 0, bottom: 0, frightenedUntil: 0,
});

test('ground and air reserve shared costs, separate battles start empty', () => {
  const board = terrain([[31,10,32],[10,10,10]]);
  const events = [], path = dynamicPaths(board, e => events.push(e), 1);
  const first = unit(0,-250), second = unit(1,-20,true);
  path.plan(first,0,'spawn'); path.plan(second,1,'spawn');
  assert.deepEqual(events.filter(e=>e.type==='path').map(e=>[e.path,e.cost,e.flying]),
    [[['B1','C1'],200,false],[['A2','B2','C2','C1'],650,true]]);
  const other = [], isolated = dynamicPaths(board,e=>other.push(e),1), third = unit(2,-20,true);
  isolated.plan(third,0,'spawn');
  assert.deepEqual(other[0].path,['B1','C1']);
  assert.equal(other[0].cost,200);
  assert.throws(()=>path.finish(2),/Unreleased or inconsistent paths/);
  path.clear(first,2,'death'); path.clear(second,2,'exit');
  isolated.clear(third,2,'exit');
  path.finish(3); isolated.finish(3);
  assert.ok(!events.some(e=>e.type==='path-cost-residual'));
});
test('exactly reaching a grid point does not refund until crossing it', () => {
  const events = [], path = dynamicPaths(terrain([[31,10,32]]),e=>events.push(e),1), wolf = unit();
  path.plan(wolf,0,'spawn');
  wolf.speedSub=1000;
  assert.equal(path.forward(wolf,1,1),false);
  assert.equal(wolf.x,1);
  assert.equal(wolf.nextIndex,1);
  assert.ok(!events.some(e=>e.type==='path-shift'));
  wolf.speedSub=1;
  path.forward(wolf,2,.001);
  assert.equal(wolf.x,1.001);
  assert.equal(wolf.nextIndex,2);
  assert.deepEqual(events.filter(e=>e.type==='path-shift').map(e=>[e.key,e.frame]),[['B1',2]]);
  path.clear(wolf,3,'death');path.finish(4);
});
test('manual path preserves unreserved approach and departure', () => {
  const board={width:3,height:1,cells:{},entry:{cell:'A1',dir:'west',length:2},exit:{cell:'C1',dir:'east',length:1}};
  const events=[],path=dynamicPaths(board,e=>events.push(e),1),wolf=unit();
  path.plan(wolf,0,'spawn');
  assert.deepEqual(wolf.route,[[-2,0],[-1,0],[0,0],[1,0],[2,0],[3,0]]);
  assert.deepEqual(events[0].path,['B1','C1']);
  assert.equal(wolf.bookedFrom,3);
  assert.equal(wolf.exitIndex,4);
  path.clear(wolf,1,'pending'); path.finish(2);
});
test('unreachable path is blocked without reservations or fabricated leakage', () => {
  const events=[],path=dynamicPaths(terrain([[31,20,32]]),e=>events.push(e),1),wolf=unit();
  path.plan(wolf,0,'spawn');
  assert.equal(wolf.blocked,true);
  assert.deepEqual(wolf.route,[[0,0]]);
  assert.equal(events[0].path,null);
  path.clear(wolf,1,'pending');path.finish(2);
});
