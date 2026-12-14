'use strict';
const Battle = require('../src/simulation/battle.js');
const Stability = require('../src/evaluation/stability.js');
const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, run } = require('../scripts/benchmark.cjs');
const S = Stability;
const B = Battle;
test('基准导出正式复测阵、未复测回退阵与空结果，区分实际/面板造价', async t => {
  const options = parse(['--case', 'aiyier-32w', '--seconds', '1', '--samples', '2',
    '--random-boss-samples', '0', '--boss-samples', '0', '--mode', 'economy']);
  let status = 'reviewed', saved = [];
  const output = { saveLayout(name, repetition, layout) { saved.push(layout); return 'layouts/' + name + '-run-' + repetition + '.json'; } };
  t.mock.method(S, 'search', async board => ({
    board: status === 'none' ? null : board,
    review: status === 'reviewed' ? { seed: 'test', stats: { waves: 2, wins: 1, leaks: 1, pending: 0, leakHP: 10 },
      randomBoss: { stats: null }, boss: { stats: null } } : null,
    timed: { economy: true, metTarget: false, profile: { convergence: [] } },
  }));
  const reviewed = await run('aiyier-32w', options, 1, output);
  assert.equal(reviewed.layoutStatus, 'verified-below-target');
  assert.equal(reviewed.metTarget, false);
  assert.equal(saved[0].schema, 2);
  assert.equal(saved[0].limits.target, 99);
  assert.equal(saved[0].report.stats.wins, 1);
  assert.equal(saved[0].report.timed.profile, undefined);
  assert.equal(saved[0].searchMode, undefined);
  assert.equal(reviewed.cost, B.budget(saved[0].cells).total);
  assert.equal(reviewed.panelCost, B.budget(saved[0].cells).panelCost);
  status = 'fallback';
  const fallback = await run('aiyier-32w', options, 2, output);
  assert.equal(fallback.layoutStatus, 'unverified');
  assert.equal(fallback.metTarget, null);
  assert.equal(saved[1].report, null);
  status = 'none';
  const none = await run('aiyier-32w', options, 3, output);
  assert.equal(none.layoutStatus, 'none');
  assert.equal(none.layoutFile, null);
  assert.equal(saved.length, 2);
});
