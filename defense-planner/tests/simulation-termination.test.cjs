'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');
const B = Battle, S = Stability;
const fixture = require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');

for (const [label, board, limit, remaining, poisonTicks, otherDamage] of [
  ['旧地形对照', { ...fixture, barrierCells: [] }, 7623, 4280447, 178, 3721403],
  ['截图火山占格', fixture, 13441, 1245661, 314, 6528389],
]) test(`烈焰熔炉${label}自适应延长战斗后自然零漏击杀 BOSS`, () => {
  const { plan, order, config } = S.prepareBossBattle(board);
  let initial = 0, ticks = 0, poison = 0, other = 0;
  const old = B.simulate(plan, order, { ...config, terminationPolicy: 'legacy', onEvent(e) {
    if (e.type === 'spawn') initial += e.hp;
    if (e.type !== 'damage') return;
    if (e.source === 'poison') { ticks++; poison += e.damage; }
    else other += e.damage;
  } });
  const corrected = B.simulate(plan, order, config);
  assert.equal(old.initialFrameLimit, limit);
  assert.equal(old.frames, limit);
  assert.equal(old.pendingBosses, 1);
  assert.deepEqual([old.defeated, old.leaks], [0, 0]);
  assert.equal(old.pendingHP, remaining);
  assert.deepEqual([initial, ticks, poison, other], [8300000, poisonTicks, poisonTicks * 1675, otherDamage]);
  assert.equal(initial - poison - other, old.pendingHP);
  assert.equal(old.termination, 'frame-limit');
  assert.equal(old.limitReason, 'legacy-estimate');
  assert.equal(corrected.frames, 15814);
  assert.equal(corrected.defeated, 1);
  assert.equal(corrected.pending, 0);
  assert.equal(corrected.leaks, 0);
  assert.equal(corrected.termination, 'complete');
  assert.equal(corrected.limitReason, null);
  assert.equal(corrected.extendedFrames, corrected.frames - old.frames);
});

test('自然结束的短波不改变战斗结果、不延长，也不受终止策略影响', () => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  const plan = B.prepare(board);
  const config = { score: 39, difficulty: 1.3, spacing: 50 };
  const a = B.simulate(plan, ['xiaohuil'], config);
  const b = B.simulate(plan, ['xiaohuil'], { ...config, terminationPolicy: 'legacy' });
  assert.deepEqual(a, b);
  assert.equal(a.termination, 'complete');
  assert.equal(a.extendedFrames, 0);
  assert.equal(a.leaks, 1);
  assert.throws(() => B.simulate(plan, ['xiaohuil'], { ...config, terminationPolicy: 'bad' }), /无效的仿真终止策略/);
});

test('硬上限无法等到未来出狼时保持未结算而非胜利或漏狼', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const result = B.simulate(plan, ['xiaohuil', 'dahuil'], { score: 39, difficulty: 1.3, spacing: 100001, randomBossIndex: 1 });
  assert.equal(result.frames, 100000);
  assert.equal(result.limitReason, 'hard-cap');
  assert.equal(result.termination, 'frame-limit');
  assert.equal(result.pendingBosses, 1);
  assert.equal(result.leaks, 1);
});

test('逐帧与批量在自适应延长后结算一致', () => {
  const { plan, order, config } = S.prepareBossBattle(fixture);
  const expected = B.simulate(plan, order, config);
  const it = B.playBattle(plan, order, config);
  let state;
  do { state = it.next(); } while (!state.done);
  assert.deepEqual(state.value, expected);
});

test('固定玩家阵两种终止策略报告记录延长与未结算，且不改变阵容', async () => {
  const board = structuredClone(fixture);
  board.limits = { ...board.limits, samples: 1, randomBossSamples: 1, bossSamples: 1 };
  const original = structuredClone(board);
  const old = await S.evaluateLayout(board, undefined, { terminationPolicy: 'legacy' });
  const current = await S.evaluateLayout(board);
  assert.equal(old.boss.stats.wins, 0);
  assert.equal(old.boss.stats.frameLimitWaves, 1);
  assert.deepEqual([old.boss.stats.pendingHP, old.boss.stats.pendingBosses], [1245661, 1]);
  assert.equal(old.boss.stats.extendedFrames, 0);
  assert.equal(current.boss.stats.wins, 1);
  assert.equal(current.boss.stats.pending, 0);
  assert.equal(current.boss.stats.frameLimitWaves, 0);
  assert.equal(current.boss.stats.extendedWaves, 1);
  assert.equal(current.boss.stats.extendedFrames, 15814 - 13441);
  assert.equal(current.boss.stats.longestBattleFrames, 15814);
  assert.equal(current.boss.stats.simulatedFrames, 15814);
  assert.deepEqual(board, original);
});

test('长期无进展的前摇超过安全上限时标记未结算，不判胜也不伪造漏狼', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const config = { score: 39, difficulty: 1.3, spacing: 50, castTime: 200000, castInterval: 200001 };
  const result = B.simulate(plan, ['fashil'], config);
  assert.equal(result.termination, 'no-progress');
  assert.equal(result.limitReason, 'no-progress');
  assert.equal(result.frames, result.initialFrameLimit + 2000);
  assert.equal(result.pendingUnits, 1);
  assert.equal(result.leaks, 0);
  assert.ok(result.pendingHP > 0);
});

test('已排定的长技能前摇不被无进展窗口提前截断', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const config = { score: 39, difficulty: 1.3, spacing: 50, castTime: 7000, castInterval: 100000 };
  const result = B.simulate(plan, ['fashil'], config);
  assert.equal(result.termination, 'complete');
  assert.equal(result.pending, 0);
  assert.equal(result.summoned, 1);
  assert.equal(result.leaks, 2);
  assert.ok(result.frames > 7000);
});
