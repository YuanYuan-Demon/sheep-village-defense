'use strict';
const Battle = require('../src/simulation/battle.ts');
const LayoutSolver = require('../src/optimizer/solver.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');
const S = Stability;
const { trainingState, compareTrainingStates } = LayoutSolver;
const { createController } = require('../src/optimizer/solver-alns-policy.ts');
const deficit = (m, target) => { const d = m.map((w, i) => w?.waves ? Math.max(0, (i ? 1 : target) - w.wins / w.waves) : 0); return { worst: Math.max(...d), total: d.reduce((a,b)=>a+b,0) }; };
const stats = (wins, leaks = 0, leakHP = 0) => ({ wins, waves: 10, pending: 0, leaks, leakHP });
const state = (entry, met = false) => trainingState(entry, .99, 1000, deficit, true, met);
test('最大缺口优先于加权总分，未达标时漏血改善不被廉价候选覆盖', () => {
  const a = { signature: 'a', cost: 900, training: stats(5), trainingMixed: stats(5), trainingBoss: stats(5) };
  const b = { signature: 'b', cost: 100, training: stats(10), trainingMixed: stats(4), trainingBoss: stats(10) };
  assert.ok(compareTrainingStates(state(a), state(b)) < 0);
  const bad = { signature: 'bad', cost: 10, training: stats(0, 200, 1000000) };
  const good = { signature: 'good', cost: 900, training: stats(0, 10, 10000) };
  assert.ok(compareTrainingStates(state(good), state(bad)) < 0);
});
test('正式达标后才优先成本，精确比较不受标量误导', () => {
  const a = { signature: 'a', cost: 900, training: stats(10, 0, 0) };
  const b = { signature: 'b', cost: 100, training: stats(10, 1, 10) };
  assert.ok(compareTrainingStates(state(a), state(b)) < 0);
  assert.ok(compareTrainingStates(state(a, true), state(b, true)) > 0);
  const c = createController(['a'], { compare: compareTrainingStates, deterministic: true });
  const from = { signature: 'x', key: [1,0], value: 0 };
  const to = { signature: 'y', key: [0,1], value: 100 };
  c.observeBest(from);
  assert.equal(c.accept(from, to, () => .999), true);
  c.observe(0, from, to, true, { generated: 1, legal: 1, trained: 1, duplicates: 0, work: 1, elapsedMs: 1 });
  assert.equal(c.stats.bestValue, 100);
  c.reviewOutcome(0, 'intensify', false, 10, 5);
  c.reviewOutcome(0, 'intensify', true, 10, 5);
  assert.equal(c.stats.operators[0].reviewCalls, 2);
  assert.equal(c.stats.operators[0].reviewImprovements, 1);
  assert.equal(c.stats.formalStagnation, 0);
  c.rebase(from);
  assert.equal(c.stats.bestValue, 0);
  assert.equal(c.stats.operators[0].phases.intensify.n, 0);
});

test('真实限时流程仅在正式复测达标后才进入省钱阶段', async t => {
  const B = Battle;
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  board.cells = { C2: { type: 'shaota', level: 5 } };
  const caps = { silver: 2000, gems: {}, supports: false, samples: 4,
    randomBossSamples: 0, bossSamples: 0, searchSeconds: 1, searchSeed: 12345, profile: true };
  let tick = 0, pass = false;
  t.mock.method(performance, 'now', () => tick);
  t.mock.method(B, 'simulate', () => ({ leaks: pass ? 0 : 1, pending: 0, leakHP: pass ? 0 : 10, minMargin: 1 }));
  const source = { ...board, searchMode: 'economy' };
  const bad = await S.search(source, caps, .99, () => { tick++; });
  assert.equal(bad.timed.metTarget, false);
  assert.equal(bad.timed.profile.evaluation.stage, 'feasibility');
  assert.equal(bad.timed.profile.sources['省钱压缩'], undefined);
  tick = 0; pass = true;
  const good = await S.search(source, caps, .99, () => { tick++; });
  assert.equal(good.timed.metTarget, true);
  assert.equal(good.timed.profile.evaluation.stage, 'economy');
  assert.ok(good.timed.profile.convergence.some(x => x.metTarget));
  assert.ok(good.timed.profile.sources['省钱压缩']?.trained > 0);
});

test('solver entry and neighborhood entry have only typed implementations',()=>{
  const fs=require('node:fs'),path=require('node:path');
  for(const name of ['solver','solver-neighborhoods']){
    assert.equal(fs.existsSync(path.resolve(__dirname,'../src/optimizer/'+name+'.js')),false);
    assert.equal(fs.existsSync(path.resolve(__dirname,'../src/optimizer/'+name+'.ts')),true);
  }
  const objective=require('../src/evaluation/defense-objective.ts');
  assert.equal(LayoutSolver.defenseKey,objective.defenseKey);
  assert.equal(LayoutSolver.residualThreat,objective.residualThreat);
});
