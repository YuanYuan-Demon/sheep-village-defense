'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const B = require('../src/simulation/battle.ts');
const { canEvaluate, validateCandidate } = require('../src/evaluation/board-constraints.ts');
const { stats } = require('../src/evaluation/evaluation-stats.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { describeBossWave } = require('../src/evaluation/wave-sampling.ts');
const { counts, parseIndex, shardEntries, reviewLayout, meetsCalibrationTarget } = require('../scripts/player-calibration.ts');
const { collectReport, renderMarkdown } = require('../scripts/player-calibration-report.ts');

const commit = 'a'.repeat(40);
const readLayout = file => fs.readFileSync(path.join(__dirname, '../layouts', file), 'utf8');
const entries = parseIndex(readLayout('玩家布局总索引.md'));

// Use the real index, constraints and row producer. Only wave results are synthetic.
async function makeRow(entry, manualBossEnabled) {
  const fixture = JSON.parse(readLayout(entry.file));
  const map = B.maps[fixture.scenario.map];
  const { missing } = describeBossWave(map);
  const passed = waves => ({ ...stats(), waves, wins: waves, margin: 1,
    simulatedFrames: waves * 100, longestBattleFrames: 100 });
  const ordinary = passed(counts.samples);
  if (entry.id === '03-01') Object.assign(ordinary, { wins: 0, margin: Infinity,
    leaks: ordinary.waves, leakHP: 1234, pending: 2, pendingUnits: 2, pendingHP: 45,
    frameLimitWaves: 1, noProgressWaves: 1 });
  const boss = map.boss.length && !missing.length ? { ...passed(counts.bossSamples), bossLeaks: 0 } : null;
  if (entry.id === '03-02') Object.assign(boss, { wins: 63, bossLeaks: 1, leaks: 1, leakHP: 8 });
  const simulate = (_plan, _order, config) => {
    assert.equal(typeof config.selectFocus, 'function');
    assert.equal(config.terminationPolicy, 'adaptive');
    const leaks = Number(entry.id === '22-01' && config.mode === 'randomBoss');
    return { leaks, bossLeaks: leaks, leakHP: leaks, pending: 0, frames: 100, minMargin: 1 };
  };
  const prepareTraceReview = (_board, mode, count, options) => ({
    seed: reviewSeeds[mode], unavailableReason: null,
    waves: Array.from({length:count}, () => ({ order: [], config: { ...options, mode } })),
  });
  return reviewLayout(entry, fixture, { ...B, simulate }, { canEvaluate, validateCandidate, prepareTraceReview, evaluateLayout: async () => ({
    seed: reviewSeeds.ordinary.toString(16).padStart(8, '0'), stats: ordinary,
    randomBoss: { seed: reviewSeeds.randomBoss, stats: map.randomBoss.length
      ? { ...passed(counts.randomBossSamples), bossLeaks: 0 } : null },
    boss: { seed: reviewSeeds.boss, missing, stats: boss },
  }) }, { manualBossEnabled });
}

async function makeInputs(t, manualBossEnabled = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'player-report-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rows = await Promise.all(entries.map(entry => makeRow(entry, manualBossEnabled)));
  const file = n => path.join(dir, 'player-calibration-' + n + '.jsonl');
  const write = (n, lines) => fs.writeFileSync(file(n), lines.map(line => JSON.stringify(line)).join('\r\n') + '\r\n');
  for (let n = 1; n <= 9; n++) {
    const batch = shardEntries(rows, n, 9), selected = batch.length, shard = n + '/9';
    write(n, [
      { type: 'environment', commit, dirty: false, node: process.version, platform: process.platform,
        arch: process.arch, shard, total: entries.length, selected, requested: counts, manualBossEnabled },
      ...batch, { type: 'shard-summary', shard, selected, completed: selected, errors: 0 },
    ]);
  }
  return { dir, file, write, read: n => fs.readFileSync(file(n), 'utf8').trim().split(/\r?\n/).map(JSON.parse) };
}

test('三类阈值区分 506/512 与 507/512，任何 BOSS 失利或缺项均不能通过', () => {
  const mixed = { wins: 128, waves: 128 }, boss = { wins: 64, waves: 64 };
  const ordinary = { wins: 507, waves: 512 };
  assert.equal(meetsCalibrationTarget(ordinary, mixed, boss), true);
  assert.equal(meetsCalibrationTarget({ ...ordinary, wins: 506 }, mixed, boss), false);
  assert.equal(meetsCalibrationTarget(ordinary, { ...mixed, wins: 127 }, boss), false);
  assert.equal(meetsCalibrationTarget(ordinary, mixed, { ...boss, wins: 63 }), false);
  assert.equal(meetsCalibrationTarget(ordinary, mixed, null), null);
});

test('九分片按原索引合并，保留缺项、零胜、漏狼及两种未结算原因', async t => {
  const { dir } = await makeInputs(t);
  fs.writeFileSync(path.join(dir, 'player-calibration-representative.jsonl'), 'unrelated benchmark');
  const report = collectReport(dir, commit);
  assert.equal(report.commit, commit);
  assert.equal(report.manualBossEnabled, true);
  assert.deepEqual(report.layouts.map(row => row.id), entries.map(row => row.id));
  const get = id => report.layouts.find(row => row.id === id);
  assert.equal(get('01-01').metTarget, null);
  assert.equal(get('15-01').metTarget, null);
  assert.equal(get('15-01').idleMetTarget, true);
  assert.equal(get('15-01').manualBoss.boss, null);
  assert.equal(get('22-01').idleMetTarget, true);
  assert.equal(get('22-01').manualBoss.randomBoss.wins, 0);
  assert.equal(get('22-01').randomBoss.wins, 128);
  assert.equal(get('03-02').idleMetTarget, null);
  assert.equal(get('03-02').manualBoss, null);
  assert.deepEqual(report.idleOutcomes, { passed: 37, failed: 1 });
  assert.deepEqual(get('15-01').missingBossData, ['rufeil']);
  assert.equal(get('03-01').metTarget, false);
  assert.equal(get('03-02').metTarget, false);
  assert.deepEqual(report.outcomes, { passed: 73, failed: 2, unavailable: 6 });
  assert.deepEqual(report.scopes.find(s => s.scope === 'reported-idle'),
    { scope: 'reported-idle', count: 38, passed: 36, failed: 1, unavailable: 1 });
  assert.deepEqual(report.idleReviewIds, ['03-01']); // 03-02 is an extreme layout.
  const clean = { leaks: 0, leakHP: 0, pending: 0, frameLimitWaves: 0, noProgressWaves: 0 };
  assert.deepEqual(report.totals.ordinary, { layouts: 81, waves: 41472, wins: 40960,
    leaks: 512, leakHP: 1234, pending: 2, frameLimitWaves: 1, noProgressWaves: 1 });
  assert.deepEqual(report.totals.randomBoss, { ...clean, layouts: 77, waves: 9856, wins: 9856 });
  assert.deepEqual(report.totals.boss, { ...clean, layouts: 79, waves: 5056, wins: 5055, leaks: 1, leakHP: 8 });
  const { margin, leaks, pending, frameLimitWaves, noProgressWaves } = get('03-01').ordinary;
  assert.deepEqual([margin, leaks, pending, frameLimitWaves, noProgressWaves], [null, 512, 2, 1, 1]);
  const markdown = renderMarkdown(report);
  assert.match(markdown, /22-01 .*512\/512 \| 达到阈值 \| 0\/128 \| 64\/64/);
  assert.match(markdown, /15-01 .*达到阈值 .*—/);
  assert.match(markdown, /手操模拟和全自动对照都不影响挂机判定/);
  assert.match(markdown, /rufeil/);
  for (const { id } of entries) assert.ok(markdown.includes(id), id);
});

test('关闭手操仍报告全部挂机阵及自动成绩，拒绝混用开关、缺失设置或夹带手操结果', async t => {
  const { dir, read, write } = await makeInputs(t, false);
  const report = collectReport(dir, commit);
  assert.equal(report.manualBossEnabled, false);
  assert.ok(report.layouts.every(row => row.manualBoss === null && row.manualBossEnabled === false));
  assert.deepEqual(report.idleOutcomes, { passed: 37, failed: 1 });
  assert.deepEqual(report.idleReviewIds, ['03-01']);
  const markdown = renderMarkdown(report);
  const idle = markdown.split('## 挂机阵复核顺序')[0];
  assert.match(idle, /BOSS 手操模拟已关闭/);
  assert.doesNotMatch(idle, /随机 BOSS 手操模拟|关底 BOSS 手操模拟/);
  assert.equal(idle.match(/^\| \d{2}-\d{2} /gm).length, 38);
  assert.match(idle, /22-01 .*512\/512 \| 达到阈值 \|$/m);
  assert.match(markdown, /22-01 .*512\/512 \| 128\/128 \| 64\/64/);
  const on = await makeInputs(t, true);
  const comparison = collectReport(on.dir, commit);
  for (const key of ['totals', 'outcomes', 'idleOutcomes', 'idleReviewIds'])
    assert.deepEqual(report[key], comparison[key]);
  const original = read(2);
  write(2, on.read(2));
  assert.throws(() => collectReport(dir, commit), /environment/);
  for (const change of [
    header => { delete header.manualBossEnabled; },
    header => { header.manualBossEnabled = 'false'; },
    (_, row) => { row.manualBossEnabled = true; },
    (_, row) => { row.manualBoss = {}; },
  ]) {
    const lines = structuredClone(original);
    change(lines[0], lines[1]);
    write(2, lines);
    assert.throws(() => collectReport(dir, commit), /manualBoss/);
  }
});

test('仅按普通波排序，手操失利、自动 BOSS 失利和 BOSS 缺项不使挂机阵误入复核队列', async t => {
  const {dir,read,write}=await makeInputs(t);
  function edit(id, change) {
    const index=entries.findIndex(entry=>entry.id===id);
    const shard=index%9+1, lines=read(shard);
    change(lines[Math.floor(index/9)+1]);
    write(shard,lines);
  }
  edit('22-01', row=>{
    Object.assign(row.randomBoss,{wins:0,margin:null,leaks:128,bossLeaks:128,leakHP:128});
    row.metTarget=false;
  });
  for (const [id,wins] of [['15-01',480],['04-01',500]]) edit(id, row=>{
    Object.assign(row.ordinary,{wins,leaks:512-wins,leakHP:512-wins});
    row.idleMetTarget=false;
    if (row.metTarget!==null) row.metTarget=false;
  });
  const report=collectReport(dir,commit);
  assert.deepEqual(report.idleReviewIds,['03-01','15-01','04-01']);
  assert.deepEqual(report.idleOutcomes,{passed:35,failed:3});
  const row=report.layouts.find(r=>r.id==='22-01');
  assert.equal(row.metTarget,false);
  assert.equal(row.idleMetTarget,true);
  for (const change of [
    r=>{r.idleMetTarget=false;}, r=>{r.manualBoss=null;}, r=>{r.manualBoss.policy='auto';},
    r=>{r.manualBoss.randomBoss.waves--;}, r=>{r.manualBoss.boss=null;},
  ]) {
    edit('22-01', r=>{Object.assign(r,structuredClone(row));change(r);});
    assert.throws(()=>collectReport(dir,commit), String(change));
  }
});

test('缺片、总数相同但分片错位、重复、缺行、失败或截断均拒绝汇总', async t => {
  const { dir, file, read, write } = await makeInputs(t);
  const a = read(1), b = read(2);
  const check = () => collectReport(dir, commit);
  fs.unlinkSync(file(1));
  assert.throws(check);
  write(1, a);
  fs.appendFileSync(file(1), '{');
  assert.throws(check);
  write(1, [a[0], b[1], ...a.slice(2)]);
  write(2, [b[0], a[1], ...b.slice(2)]);
  assert.throws(check);
  write(2, b);
  for (const change of [
    lines => { lines[1] = lines[2]; }, lines => lines.splice(1, 1), lines => lines.pop(),
    lines => { lines[1].status = 'error'; }, lines => { lines.at(-1).errors = 1; },
  ]) {
    const lines = structuredClone(a);
    change(lines);
    write(1, lines);
    assert.throws(check, String(change));
  }
});

test('拒绝跨版本报告和篡改后的种子、样本、造价、缺项及达标结论', async t => {
  const { dir, read, write } = await makeInputs(t);
  const original = read(1);
  for (const change of [
    env => { env.commit = 'b'.repeat(40); }, env => { env.dirty = true; }, env => { env.node = 'v0'; },
    (_, row) => row.cost++, (_, row) => { row.seed = '0'; }, (_, row) => row.bossSeed++,
    (_, row) => row.randomBossSeed++, (_, row) => row.requested.samples--, (_, row) => row.ordinary.waves--,
    (_, row) => row.ordinary.wins++, (_, row) => { row.metTarget = true; },
    (_, row) => row.ordinary.frameLimitWaves++, (_, row) => row.ordinary.leaks++,
    (_, row) => { row.ordinary.leakHP = null; }, (_, row) => row.boss.bossLeaks++,
    (_, row) => row.ordinary.leakHP++, (_, row) => row.ordinary.pendingUnits++,
    (_, row) => row.ordinary.pendingHP++, (_, row) => row.ordinary.pendingProgress++,
    (_, row) => row.ordinary.extendedWaves++, (_, row) => row.ordinary.extendedFrames++,
    (_, row) => row.ordinary.simulatedFrames++, (_, row) => { row.ordinary.bossLeaks = 1; },
    (_, row) => { row.randomBoss = original[2].randomBoss; row.unavailable.randomBoss = null; row.metTarget = true; },
  ]) {
    const lines = structuredClone(original);
    change(lines[0], lines[1]);
    write(1, lines);
    assert.throws(() => collectReport(dir, commit), String(change));
  }
});
