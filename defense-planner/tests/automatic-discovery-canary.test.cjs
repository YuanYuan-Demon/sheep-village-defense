'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {cellKey,position}=require('../src/simulation/grid-geometry.ts');
test('canary: a new tracked test is automatically discovered and executed without registration',()=>{
  assert.equal(cellKey(2,3),'C4');
  assert.deepEqual(position('C4'),[2,3]);
});
