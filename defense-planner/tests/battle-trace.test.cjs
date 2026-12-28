'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const test = require('node:test');
const assert = require('node:assert/strict');
const { traceWave } = require('../src/simulation/battle-trace.ts');
const { prepareTraceReview: review } = require('../src/evaluation/formal-review.ts');
const B = Battle, S = Stability;
const furnace = require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
const tree = require('../layouts/香树镇-玩家-严谨挂机-914w.json');

test('追踪不改变战斗结果，实际出口、未结算和事件顺序可区分', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const order = ['xiaohuil', 'dahuil'];
  const config = { score: 39, difficulty: 1.3, spacing: 100001, randomBossIndex: 1 };
  const events = [];
  const report = traceWave(plan, order, config, { write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, order, config));
  assert.equal(report.exitLeaks.length, 1);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.pending.length, 1);
  assert.equal(report.pending[0].reason, 'not-spawned');
  assert.equal(report.pending[0].boss, true);
  assert.ok(events.some(event => event.type === 'state'));
  assert.ok(events.every((event, i) => event.sequence === i && (!i || event.frame >= events[i - 1].frame)));
  assert.equal(report.truncated, false);
  const capped = traceWave(plan, order, config, { maxEvents: 1 });
  assert.equal(capped.truncated, true);
  assert.equal(capped.written, 1);
  assert.deepEqual(capped.exitLeaks, report.exitLeaks);
  assert.deepEqual(capped.pending, report.pending);
});

test('烈焰熔炉关底复用正式配置，最终击杀不是漏狼', () => {
  const { plan, waves: [wave] } = review(furnace, 'boss', 1);
  const expected = S.prepareBossBattle(furnace);
  const baseline = B.simulate(expected.plan, expected.order, expected.config);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, baseline);
  assert.equal(report.result.frames, 25784);
  assert.equal(report.exitLeaks.length, 0);
  assert.equal(report.pending.length, 0);
  assert.ok(events.some(event => event.type === 'defeat' && event.boss));
});

test('香树镇随机BOSS正式抽样前缀及结果一致', async () => {
  const { plan, seed, waves } = review(tree, 'randomBoss', 2);
  const map = B.maps[tree.scenario.map];
  const expected = S.sampleRandomBossWaves(map, 2, seed);
  const formal = await S.evaluate(tree, expected);
  let leaks = 0, pending = 0, wins = 0;
  for (const [index, { order, config }] of waves.entries()) {
    assert.deepEqual(order, expected[index].order);
    assert.equal(config.randomBossIndex, expected[index].randomBossIndex);
    assert.equal(config.combatSeed, expected[index].combatSeed);
    assert.equal(config.difficulty, expected[index].difficulty);
    const report = traceWave(plan, order, config, { interval: 0, maxEvents: 0 });
    assert.deepEqual(report.result, B.simulate(plan, order, config));
    assert.equal(report.result.leaks, report.exitLeaks.length + report.routeLeaks.length);
    leaks += report.result.leaks;
    pending += Number(Boolean(report.result.pending));
    wins += Number(!report.result.leaks && !report.result.pending);
  }
  assert.deepEqual({ leaks, pending, wins }, { leaks: formal.leaks, pending: formal.pending, wins: formal.wins });
});

test('无有效路径事件与实际抵达出口区分，保留原仿真计数', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const broken = { ...plan, routes: { ...plan.routes, ground: [null] } };
  const order = ['xiaohuil'];
  const config = { score: 39, difficulty: 1.3, spacing: 50 };
  const report = traceWave(broken, order, config);
  assert.deepEqual(report.result, B.simulate(broken, order, config));
  assert.equal(report.result.leaks, 1);
  assert.equal(report.routeLeaks.length, 1);
  assert.equal(report.exitLeaks.length, 0);
  assert.equal(report.pending.length, 0);
});

for (const [index, seed, leaks, leakHP, initialHP, bossHP, leakFrame] of [
  [30, 2800466516, 2, 22770, 215022, 6745, 1240],
  [49, 3208074489, 6, 314929, 279528, 1287, 1521],
]) test(`烈焰熔炉移除火山的对照样本 ${index} 直接漏出而未转生，追踪保留全部出口事件`, () => {
  const { plan, waves } = review({ ...furnace, barrierCells: [] }, 'randomBoss', index + 1);
  const wave = waves[index];
  assert.equal(wave.config.combatSeed, seed);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, wave.order, wave.config));
  assert.equal(report.result.leaks, leaks);
  assert.equal(report.result.bossLeaks, 1);
  assert.equal(report.exitLeaks.length, leaks);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.result.leakHP, leakHP);
  const leak = report.exitLeaks.find(event => event.boss);
  const wolf = events.find(event => event.type === 'spawn' && event.wolf === leak.wolf);
  assert.equal(wolf.id, 'daomu6');
  assert.equal(wolf.hp, initialHP);
  assert.equal(leak.hp, bossHP);
  assert.equal(leak.frame, leakFrame);
  assert.ok(!events.some(event => event.type === 'reborn' && event.wolf === wolf.wolf));
  assert.ok(!events.some(event => event.type === 'spawn' && event.parent === wolf.wolf));
  const damage = events.filter(event => event.type === 'damage' && event.wolf === wolf.wolf)
    .reduce((total, event) => total + event.damage, 0);
  assert.equal(wolf.hp - damage, leak.hp);
  assert.equal(report.pending.length, 0);
});

// Corrected landing and ground routing make the former direct exits (3/7)
// exercise rebirth as well. Keep all four seeds, including the 1.3x parent.
for (const [index, seed, leaks, leakHP, childHP, damageTaken, frames] of [
  [0, 950843062, 1, 773249, 773249, 194350, [1252, 1375, 1375, 1926]],
  [3, 3826732731, 1, 951898, 951898, 15701, [1849, 1970, 1970, 2015]],
  [7, 1225815750, 1, 661837, 661837, 305762, [1690, 1815, 1815, 2358]],
  [9, 992513336, 1, 691268, 691268, 276331, [1295, 1420, 1420, 2068]],
]) test(`烈焰熔炉随机BOSS样本 ${index} 转生漏出具有可关联的父子事件链`, () => {
  const { plan, waves } = review(furnace, 'randomBoss', index + 1);
  const wave = waves[index];
  assert.equal(wave.config.combatSeed, seed);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, wave.order, wave.config));
  assert.equal(report.result.leaks, leaks);
  assert.equal(report.result.leakHP, leakHP);
  assert.equal(report.result.bossLeaks, 1);
  assert.equal(report.exitLeaks.length, leaks);
  assert.equal(report.routeLeaks.length, 0);
  const leak = report.exitLeaks.find(event => event.boss);
  const child = events.find(event => event.type === 'spawn' && event.wolf === leak.wolf);
  const parent = events.find(event => event.type === 'spawn' && event.wolf === child.parent);
  assert.equal(parent.id, 'daomu6');
  assert.equal(child.id, 'daomu6X');
  assert.equal(parent.hp, index === 3 ? 279528 : 215022);
  assert.equal(parent.multiplier, index === 3 ? 1.3 : 1);
  assert.equal(child.multiplier, 1);
  assert.equal(child.hp, 967599);
  assert.equal(leak.hp, childHP);
  assert.equal(child.boss, true);
  assert.equal(parent.boss, true);
  const death = events.find(event => event.type === 'death' && event.wolf === parent.wolf);
  const reborn = events.find(event => event.type === 'reborn' && event.wolf === parent.wolf);
  assert.deepEqual([death.frame, reborn.frame, child.frame, leak.frame], frames);
  assert.equal(reborn.frame, 5 * (Math.floor(death.frame / 5) + 25));
  assert.ok(death.sequence < reborn.sequence && reborn.sequence < child.sequence && child.sequence < leak.sequence);
  assert.equal(child.x, death.x);
  assert.equal(child.y, death.y);
  const history = events.filter(event => event.wolf === child.wolf);
  const damage = history.filter(event => event.type === 'damage').reduce((total, event) => total + event.damage, 0);
  const heal = history.filter(event => event.type === 'heal').reduce((total, event) => total + event.recovery, 0);
  assert.equal(damage, damageTaken);
  assert.equal(child.hp + heal - damage, leak.hp);
  assert.equal(report.pending.length, 0);
});

test('香树镇关底固定样本的隐身狼、复活狼和全部漏出单位血量收支可核对', () => {
  const { plan, waves: [wave] } = review(tree, 'boss', 1);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, wave.order, wave.config));
  assert.equal(report.result.bossLeaks, 3);
  assert.equal(report.result.leaks, 3);
  assert.equal(report.exitLeaks.length, 3);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.result.leakHP, 307712);
  assert.equal(report.result.frames, 7887);
  assert.equal(report.pending.length, 0);
  // The shared status clock also changes the timing of daomu2_Z's revival.
  // These values describe the integrated simulator, not verified Flash outcomes.
  const expected = [
    { id:'wushengl_Z', initial:200000, hp:71550, frame:1947, heal:300000, damage:428450, death:[], revive:[], overkill:0 },
    { id:'daomu2_Z', initial:200000, hp:117218, frame:2189, heal:302757, damage:512924, death:[994], revive:[[1190,120000]], overkill:7385 },
    { id:'yemanl_Z', initial:250000, hp:118944, frame:2257, heal:334690, damage:465746, death:[], revive:[], overkill:0 },
  ];
  for (const [index, leak] of report.exitLeaks.entries()) {
    const e = expected[index];
    const wolf = events.find(event => event.type === 'spawn' && event.wolf === leak.wolf);
    assert.ok(wolf);
    assert.deepEqual([wolf.id,wolf.hp,leak.hp,leak.frame], [e.id,e.initial,e.hp,e.frame]);
    const history = events.filter(event => event.wolf === wolf.wolf);
    const heal = history.filter(event => event.type === 'heal').reduce((total, event) => total + event.recovery, 0);
    const damage = history.filter(event => event.type === 'damage').reduce((total, event) => total + event.damage, 0);
    assert.equal(heal, e.heal);
    assert.equal(damage, e.damage);
    const revivals = history.filter(event => event.type === 'revive');
    const deaths = history.filter(event => event.type === 'death');
    assert.deepEqual(revivals.map(event => [event.frame,event.hp]), e.revive);
    assert.deepEqual(deaths.map(event => event.frame), e.death);
    assert.equal(deaths.length, revivals.length);
    for (let i=0;i<deaths.length;i++) assert.ok(deaths[i].sequence < revivals[i].sequence);
    let hp = wolf.hp, overkill = 0, restored = 0;
    for (const event of history) {
      if (event.type === 'damage') {
        overkill += Math.max(0, event.damage - hp);
        hp = Math.max(0, hp - event.damage);
        assert.equal(event.hp, hp);
      } else if (event.type === 'heal') {
        hp += event.recovery;
        assert.equal(event.hp, hp);
      } else if (event.type === 'death') {
        assert.equal(hp, 0);
      } else if (event.type === 'revive') {
        assert.equal(hp, 0);
        hp = event.hp;
        restored += hp;
      } else if (event.type === 'leak') {
        assert.equal(event.hp, hp);
      }
    }
    assert.equal(overkill, e.overkill);
    assert.equal(wolf.hp + heal - damage + restored + overkill, e.hp);
  }
});

test('不可用波型不是零漏；CLI all 明确跳过，单独请求则失败', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n........\n########'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battle-trace-'));
  try {
    const layout = path.join(dir, 'layout.json');
    fs.writeFileSync(layout, JSON.stringify(board));
    const unavailable = review(board, 'randomBoss', 1);
    assert.equal(unavailable.unavailableReason, 'no-random-boss');
    assert.equal(unavailable.waves.length, 0);
    const cli = path.join(__dirname, '../scripts/battle-trace.ts');
    const run = mode => spawnSync(process.execPath, [cli, '--layout', layout, '--mode', mode,
      '--samples', '1', '--max-traces', '0'], { encoding: 'utf8' });
    const one = run('randomBoss');
    assert.notEqual(one.status, 0);
    assert.match(one.stderr, /no-random-boss/);
    const all = run('all');
    assert.equal(all.status, 0, all.stderr);
    const summaries = all.stdout.trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(summaries.length, 3);
    const skipped = summaries.find(row => row.mode === 'randomBoss');
    assert.equal(skipped.status, 'unavailable');
    assert.equal(skipped.requested, 1);
    assert.equal(skipped.scanned, 0);
    assert.equal(skipped.leaks, null);
    assert.equal(skipped.failed, null);
    assert.ok(summaries.filter(row => row.mode !== 'randomBoss').every(row => row.status === 'complete' && row.scanned === 1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('长度为1的无效路线保留实际长度，事件路线为独立快照', () => {
  const plan = B.prepare(S.loadBoard('m1', S.parseTerrain('S......E\n........\n########')));
  const order = ['xiaohuil'];
  const config = { score: 39, difficulty: 1.3, spacing: 50 };
  const broken = { ...plan, routes: { ...plan.routes, ground: [[[0, 0]]] } };
  const events = [];
  const report = traceWave(broken, order, config, { write: event => events.push(event) });
  assert.equal(events.find(event => event.type === 'spawn').routeLength, 1);
  assert.equal(report.routeLeaks.length, 1);
  const baseline = B.simulate(plan, order, config);
  const original = structuredClone(plan.routes);
  const traced = traceWave(plan, order, config, { write(event) {
    if (event.type === 'spawn' && event.route) event.route[0][0] = -999;
  } });
  assert.deepEqual(traced.result, baseline);
  assert.deepEqual(plan.routes, original);
});
