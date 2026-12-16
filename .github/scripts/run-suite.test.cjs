'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { buildExecutionPlan } = require('./run-suite.cjs');

const root = path.resolve('fixture-repository');
const A = 'defense-planner/tests/fresh.test.cjs';
const B = 'defense-planner/tests/nested/another.spec.mts';
const D = 'data/tests/fresh.test.cjs';
const U = 'tools/flash-audit/fresh.test.cjs';
const C = 'game-client/tools/fresh.test.mjs';
const tracked = [B,D,U,C,A,'archive/old.test.cjs','.github/scripts/internal.test.cjs','defense-planner/tests/helper.ts'];

test('runner accepts new tracked test entries without business registration and preserves the requested batch',()=>{
  const plan = buildExecutionPlan('regression',JSON.stringify([B,A]),tracked,root);
  assert.deepEqual(plan.files,[B,A]);
  assert.equal(plan.cwd,path.join(root,'defense-planner/tests'));
  assert.deepEqual(plan.args,['--test','--test-concurrency=2',path.join(root,B),path.join(root,A)]);
  assert.deepEqual(buildExecutionPlan('regression',JSON.stringify([A]),tracked,root).files,[A]);
});

test('non-regression runners discover their complete group with the existing working directories',()=>{
  for (const [target,file,cwd] of [['data',D,'.'],['audit',U,'.'],['client-unit',C,'game-client']]) {
    const plan = buildExecutionPlan(target,'not JSON',tracked,root);
    assert.deepEqual(plan.files,[file]);
    assert.equal(plan.cwd,path.join(root,cwd));
    assert.deepEqual(plan.args,['--test','--test-concurrency=2',path.join(root,file)]);
  }
  const second = 'data/tests/another.spec.mjs';
  assert.deepEqual(buildExecutionPlan('data',undefined,[...tracked,second],root).files,[second,D]);
});

test('invalid, duplicate, cross-runner and untracked regression batches fail closed',()=>{
  for (const files of [null,[],[A,A],[D],[U],[C],['archive/old.test.cjs'],['.github/scripts/internal.test.cjs'],
    ['defense-planner/tests/untracked.test.cjs'],['defense-planner/tests/../tests/fresh.test.cjs'],[42],{file:A}]) {
    assert.throws(()=>buildExecutionPlan('regression',JSON.stringify(files),tracked,root),/Invalid test batch/);
  }
  assert.throws(()=>buildExecutionPlan('regression',undefined,tracked,root),/Invalid test batch/);
  assert.throws(()=>buildExecutionPlan('regression','broken JSON',tracked,root),SyntaxError);
  assert.throws(()=>buildExecutionPlan('unknown',undefined,tracked,root),/Unknown suite target/);
  assert.throws(()=>buildExecutionPlan('audit',undefined,[A],root),/Invalid test batch/);
});

test('unsupported test roots and extensions block execution rather than disappear',()=>{
  for (const file of ['misc/new.test.cjs','defense-planner/tests/new.test.tsx']) {
    assert.throws(()=>buildExecutionPlan('regression',JSON.stringify([A]),[...tracked,file],root),/Unsupported test entry/);
  }
});
