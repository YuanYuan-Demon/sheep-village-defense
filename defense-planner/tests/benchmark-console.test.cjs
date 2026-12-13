'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, consoleLine } = require('../scripts/benchmark.cjs');

test('默认控制台只显示摘要，可选原始 JSONL', () => {
  assert.equal(parse([]).jsonl, false);
  assert.equal(parse(['--jsonl', '--no-save']).jsonl, true);
  assert.equal(consoleLine({ type: 'environment', options: { seed: 12345 } }), null);
  const record = { type: 'run', case: 'andiya-10w', elapsedMs: 60000, cost: 105062,
    layoutStatus: 'verified-below-target', timed: { profile: { privateDetail: 'not on console' } } };
  assert.equal(consoleLine(record), 'andiya-10w 完成 | 60.0 秒 | 已复测未达标 | 实际造价 105062');
  assert.equal(consoleLine({ ...record, layoutStatus: 'none', cost: null }), 'andiya-10w 完成 | 60.0 秒 | 无合法阵容');
  assert.equal(consoleLine({ ...record, layoutStatus: 'unverified' }), 'andiya-10w 完成 | 60.0 秒 | 未完成复测 | 实际造价 105062');
  assert.equal(consoleLine({ type: 'run', case: 'impact-canary', elapsedMs: 1000, layoutStatus: 'none', cost: null }), 'impact-canary 完成 | 1.0 秒 | 无合法阵容');
});

test('CLI 参数边界、自动并发和模式约束', () => {
  assert.equal(parse(['--jobs', 'auto']).jobs, 'auto');
  assert.equal(parse(['--seed', '4294967295']).seed, 0xffffffff);
  assert.equal(parse(['--mode', 'review', '--termination', 'legacy']).termination, 'legacy');
  assert.throws(() => parse(['--seed', '4294967296']), /Invalid --seed/);
  assert.throws(() => parse(['--jobs', '0']), /Invalid --jobs/);
  assert.throws(() => parse(['--jobs', '257']), /Invalid --jobs/);
  assert.throws(() => parse(['--mode', 'timed', '--termination', 'legacy']), /require --mode review/);
});
