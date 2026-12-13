'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { hash } = require('../scripts/battle-determinism.cjs');
const { chunks, selectEntries, evaluateChunk, validateChunk, summarize, target, reportFor } = require('../scripts/paired-calibration.cjs');

test('fixed 16-pair intervals cover every sample exactly once', () => {
  for (const n of [0, 64, 128, 512, 17]) {
    const indices = chunks(n).flatMap(c => Array.from({ length: c.end - c.start }, (_, i) => c.start + i));
    assert.deepEqual(indices, Array.from({ length: n }, (_, i) => i));
  }
  const entries = [{ id: '01-01' }, { id: '02-01' }];
  assert.deepEqual(selectEntries(entries, '02-01'), [entries[1]]);
  assert.throws(() => selectEntries(entries, '02-01,02-01'), /duplicate/);
});
function battle(leaks = 0, pending = 0) {
  return { resultHash: 'a'.repeat(64), outcome: { leaks, bossLeaks: 0, pending,
    pendingBosses: 0, termination: pending ? 'frame-limit' : 'complete' }, pendingUnits: pending, leakHP: 0 };
}
test('resume rejects altered provenance, duplicate samples and mismatched input', () => {
  const task = { id: '01-01', mode: 'ordinary', start: 0, end: 2, inputs: ['a', 'b'], manifestHash: 'm' };
  const rows = task.inputs.map((input, sample) => ({ input, sample, static: battle(), dynamic: battle() }));
  const cp = { ...task, rows, checksum: hash(rows) };
  assert.deepEqual(validateChunk(task, cp), rows);
  assert.throws(() => validateChunk(task, { ...cp, manifestHash: 'other' }), /Invalid checkpoint/);
  const duplicate = [rows[0], rows[0]];
  assert.throws(() => validateChunk(task, { ...cp, rows: duplicate, checksum: hash(duplicate) }), /input mismatch/);
  assert.throws(() => validateChunk(task, { ...cp, checksum: 'other' }), /Invalid checkpoint/);
});
test('leak, pending and unavailable families never become victories', () => {
  const rows = [battle(), battle(1), battle(0, 1)].map(dynamic => ({ dynamic }));
  const s = summarize(rows, 'dynamic');
  assert.equal(s.wins, 1);
  assert.equal(s.leaks, 1);
  assert.equal(s.pendingWaves, 1);
  assert.equal(s.frameLimitWaves, 1);
  const families = Object.fromEntries(['ordinary','randomBoss','boss'].map(m => [m,
    { complete: true, unavailable: null, dynamic: { waves: 64, wins: 64, pendingWaves: 0 } }]));
  assert.equal(target(families, 'dynamic'), true);
  families.boss.complete = false;
  assert.equal(target(families, 'dynamic'), null);
  families.boss.complete = true;
  families.boss.unavailable = 'missing-boss-data';
  assert.equal(target(families, 'dynamic'), null);
  families.boss.unavailable = null;
  families.boss.dynamic.pendingWaves = 1;
  assert.equal(target(families, 'dynamic'), false);
});
