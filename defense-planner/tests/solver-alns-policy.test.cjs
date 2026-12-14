'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createController } = require('../src/optimizer/solver-alns-policy.js');
const base = { signature: 'a', value: 1 };
const info = { generated: 1, legal: 1, trained: 1, duplicates: 0, elapsedMs: 5, work: 1 };
test('未使用动作优先、无效动作零奖励、历史衰减并隔离阶段', () => {
  const c = createController(['a', 'b'], { deterministic: true });
  c.observeBest(1);
  assert.equal(c.select([0, 1], () => 0), 0);
  c.observe(0, base, null, false, { ...info, legal: 0, trained: 0 });
  assert.equal(c.select([0, 1], () => 0), 1);
  c.observe(1, base, { signature: 'b', value: .5 }, true, info);
  assert.equal(c.stats.operators[0].phases.intensify.n, .98);
  assert.equal(c.stats.operators[0].reward, 0);
  assert.equal(c.stats.bestValue, .5);
  assert.equal(c.stats.operators[1].phases.explore.n, 0);
});
test('持续停滞扩张破坏规模、升温、触发重启且不丢最佳值', () => {
  const c = createController(['a'], { deterministic: true });
  c.observeBest(1);
  const initial = c.settings();
  for (let i = 0; i < 30; i++) c.observe(0, base, null, false, info);
  assert.equal(c.stats.phase, 'escape');
  assert.ok(c.settings().wall > initial.wall && c.settings().tower > initial.tower);
  assert.ok(c.shouldRestart(1));
  assert.ok(c.accept(base, { signature: 'b', value: 1.01 }, () => 0));
  c.restart();
  assert.equal(c.stats.bestValue, 1);
  assert.equal(c.stats.restarts, 1);
  assert.equal(c.shouldRestart(1), false);
  c.observe(0, base, { signature: 'b', value: .8 }, true, info);
  assert.equal(c.stats.phase, 'intensify');
});
test('同样改善下耗时软惩罚、延迟复测归因、重复解不接受', () => {
  const c = createController(['fast', 'slow'], { deterministic: true });
  c.observeBest(1);
  c.observe(0, base, { signature: 'b', value: .8 }, true, info);
  c.observe(1, base, { signature: 'c', value: .6 }, true, { ...info, work: 100 });
  assert.ok(c.stats.operators[0].reward > c.stats.operators[1].reward);
  assert.equal(c.accept(base, base, () => 0), false);
  c.reviewImproved(0, 'intensify');
  assert.equal(c.stats.operators[0].reviewImprovements, 1);
  assert.equal(c.stats.operators[1].reviewImprovements, 0);
});
test('关闭动态破坏和逃逸不会改变规模或阶段', () => {
  const c = createController(['a'], { dynamicDestroy: false, escape: false });
  for (let i = 0; i < 60; i++) c.observe(0, base, null, false, info);
  assert.equal(c.stats.phase, 'intensify');
  assert.equal(c.settings().wall, .1);
  assert.equal(c.shouldRestart(1), false);
});

test('近期异路线回访能在未达到停滞阈值前触发探索', () => {
  const c = createController(['a'], { deterministic: true });
  c.observeBest(1);
  let current = base;
  for (let i = 0; i < 7; i++) {
    const candidate = { signature: 'improvement-' + i, value: .9 - i * .01 };
    c.observe(0, current, candidate, true, { ...info, topologyRevisit: true });
    current = candidate;
  }
  assert.equal(c.stats.phase, 'intensify');
  c.observe(0, current, { signature: 'revisit', value: current.value }, true, { ...info, topologyRevisit: true });
  assert.equal(c.stats.topologyRevisits, 8);
  assert.equal(c.stats.stagnation, 1);
  assert.equal(c.stats.phase, 'explore');
});
test('Discounted UCB 偏向高收益且只选择兼容动作', () => {
  const c = createController(['good', 'bad', 'unavailable'], { deterministic: true, escape: false });
  c.observeBest(100);
  let current = { signature: 'seed', value: 100 };
  for (let i = 0; i < 80; i++) {
    const arm = c.select([0, 1], () => 0);
    const candidate = arm === 0 ? { signature: 'next-' + i, value: current.value - .1 } : null;
    c.observe(arm, current, candidate, Boolean(candidate), info);
    if (candidate) current = candidate;
  }
  assert.ok(c.stats.operators[0].calls > c.stats.operators[1].calls);
  assert.ok(c.stats.operators[1].calls > 0);
  assert.equal(c.stats.operators[2].calls, 0);
});

test('Canary: ALNS controller rejects an empty eligible operator set', () => {
  const c = createController(['a'], { deterministic: true });
  assert.throws(() => c.select([], () => 0), /没有可用 ALNS 动作/);
});
