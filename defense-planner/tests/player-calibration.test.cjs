'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { counts, parseIndex, shardEntries, reviewLayout } = require('../scripts/player-calibration.cjs');
test('攻略正式布局索引全部可定位且各分片不重不漏', () => {
  const root = path.resolve(__dirname, '../layouts');
  const entries = parseIndex(fs.readFileSync(path.join(root, '玩家布局总索引.md'), 'utf8'));
  assert.equal(entries.length, 81);
  assert.ok(entries.every(e => fs.existsSync(path.join(root, e.file))));
  const ids = Array.from({ length: 9 }, (_, i) => shardEntries(entries, i + 1, 9)).flat().map(e => e.id);
  assert.deepEqual(ids.sort(), entries.map(e => e.id).sort());
  assert.equal(entries.filter(e => e.scope === 'manual').length, 30);
  assert.equal(entries.filter(e => e.scope === 'boss-only').length, 1);
  assert.throws(() => shardEntries(entries, 0, 9), /Invalid shard/);
  assert.throws(() => parseIndex('| 01-01 | A | 正式布局 | [a](../a.json) | |'), /Invalid/);
  assert.throws(() => parseIndex('| 01-01 | A | 正式布局 | [a](a.json) | |\n| 01-01 | B | 正式布局 | [b](b.json) | |'), /duplicate/);
});
test('固定全样本复测不改预算、布局或缺项判定', async () => {
  const fixture = { schema: 2, scenario: { map: 'm', score: 1 }, cells: {}, limits: { silver: 1, samples: 2 } };
  const original = JSON.stringify(fixture);
  const B = { budget: () => ({ total: 1, panelCost: 1 }), maps: { m: { randomBoss: [], boss: ['missing'] } } };
  const S = { canEvaluate: () => ({}), validateCandidate: () => true, evaluateLayout: async (board, _, options) => {
    assert.deepEqual(board.limits, { silver: 1, ...counts });
    assert.equal(options.terminationPolicy, 'adaptive');
    return { seed: 'fixed', stats: { waves: 512, wins: 512 }, randomBoss: { stats: null },
      boss: { stats: null, missing: ['missing'] } };
  } };
  const result = await reviewLayout({ id: '01-01' }, fixture, B, S);
  assert.equal(result.metTarget, null);
  assert.deepEqual(result.unavailable, { randomBoss: 'no-random-boss', boss: 'missing-boss-data' });
  assert.equal(JSON.stringify(fixture), original);
  await assert.rejects(reviewLayout({ id: '01-01' }, fixture, B, { ...S, validateCandidate: () => false }), /validation/);
  await assert.rejects(reviewLayout({ id: '01-01' }, fixture, B, { ...S, evaluateLayout: async () => ({ stats: { waves: 511 } }) }), /Incomplete/);
});
