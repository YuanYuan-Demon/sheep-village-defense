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

test('先后移除前后两只狼时保留中间的待复活狼及其原始点名编号', () => {
  const terrain = [[31, ...Array(10).fill(10), 32], Array(12).fill(10), Array(12).fill(20)];
  const plan = B.prepare({ width: 12, height: 3, terrain, cells: {
    B2: { type: 'shaota', level: 1 }, C2: { type: 'shaota', level: 1 },
  } });
  Object.assign(plan.roster[0], { x: 0, y: 1, range: 6, flash: true, cooldown: 6, damage: 1e7 });
  Object.assign(plan.roster[1], { range: 6, damage: 0, cooldown: 10000 });
  const events = [];
  const result = B.simulate(plan, ['xiaohuil', 'pkygl_Z', 'dahuil'], {
    score: 0, baseLevel: 1, difficulty: 1, spacing: 8,
    selectFocus: ({ targets }) => targets[0]?.index,
    onEvent: e => {
      if (['focus', 'death', 'revive', 'defeat'].includes(e.type)) events.push([e.type, e.wolf]);
    },
  });
  assert.equal(result.pending, 0);
  assert.equal(result.defeated, 3);
  assert.deepEqual(events, [
    ['focus', 0], ['defeat', 0], ['focus', 1], ['death', 1], ['focus', 2], ['defeat', 2],
    ['revive', 1], ['focus', 1], ['defeat', 1],
  ]);
});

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
  assert.equal(report.result.frames, 19867);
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

// Retain the original seeds, and exercise direct and reborn exits with
// each barrier setting. Sample numbers here and in the CLI are zero based.
for (const [index, seed, barriers, leaks, leakHP, initialHP, bossHP, leakFrame] of [
  [24, 1068461546, false, 3, 187195, 215022, 32525, 1401],
  [49, 3208074489, false, 2, 221563, 279528, 94473, 1320],
  [3, 3826732731, true, 1, 56383, 279528, 56383, 1712],
]) test(`烈焰熔炉随机BOSS样本 ${index} 直接漏出而未转生，追踪保留全部出口事件`, () => {
  const { plan, waves } = review(barriers ? furnace : { ...furnace, barrierCells: [] }, 'randomBoss', index + 1);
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

for (const [index, seed, barriers, leakHP, damageTaken, frames] of [
  [0, 950843062, true, 823996, 143603, [1387, 1510, 1510, 1945]],
  [5, 1720606978, true, 918380, 49219, [1327, 1450, 1450, 1648]],
  [7, 1225815750, true, 830094, 137505, [1725, 1850, 1850, 2139]],
  [9, 992513336, true, 730718, 236881, [1255, 1380, 1380, 1819]],
  [30, 2800466516, false, 965232, 2367, [1212, 1335, 1335, 1377]],
]) test(`烈焰熔炉随机BOSS样本 ${index} 转生漏出具有可关联的父子事件链`, () => {
  const { plan, waves } = review(barriers ? furnace : { ...furnace, barrierCells: [] }, 'randomBoss', index + 1);
  const wave = waves[index];
  assert.equal(wave.config.combatSeed, seed);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, wave.order, wave.config));
  assert.equal(report.result.leaks, 1);
  assert.equal(report.result.leakHP, leakHP);
  assert.equal(report.result.bossLeaks, 1);
  assert.equal(report.exitLeaks.length, 1);
  assert.equal(report.routeLeaks.length, 0);
  const leak = report.exitLeaks.find(event => event.boss);
  const child = events.find(event => event.type === 'spawn' && event.wolf === leak.wolf);
  const parent = events.find(event => event.type === 'spawn' && event.wolf === child.parent);
  assert.equal(parent.id, 'daomu6');
  assert.equal(child.id, 'daomu6X');
  assert.equal(parent.hp, index === 5 ? 279528 : 215022);
  assert.equal(parent.multiplier, index === 5 ? 1.3 : 1);
  assert.equal(child.multiplier, 1);
  assert.equal(child.hp, 967599);
  assert.equal(leak.hp, leakHP);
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
  assert.equal(report.result.bossLeaks, 2);
  assert.equal(report.result.leaks, 2);
  assert.equal(report.exitLeaks.length, 2);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.result.leakHP, 183687);
  // At the nonzero minimum range H2 must release wolf 3 and find a new target.
  const boundary = events.find(e => e.type === 'fire' && e.tower === 'H2' && e.frame === 1374);
  assert.equal(boundary.wolf, 5);
  assert.equal(report.result.frames, 7150);
  assert.equal(report.pending.length, 0);
  // The integrated simulation is a reproducible ledger, not Flash ground truth.
  const expected = [
    { id:'wushengl_Z', initial:200000, hp:121912, frame:2014, heal:240000, damage:440119, death:[1486], revive:[[1685,120000]], overkill:2031 },
    { id:'yemanl_Z', initial:250000, hp:61775, frame:2497, heal:448083, damage:636308, death:[], revive:[], overkill:0 },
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

test('熔炉普通波 19 的两只山贼狼可逐只核对控制、弹射、溅射与最终击杀', () => {
  const { plan, waves } = review(furnace, 'ordinary', 20);
  const { order, config } = waves[19];
  assert.equal(config.combatSeed, 3740471093);
  const events = [];
  const report = traceWave(plan, order, config, { interval: 1, write: e => events.push(e) });
  assert.equal(report.truncated, false);
  assert.deepEqual(report.result, B.simulate(plan, order, config));
  assert.deepEqual([report.result.leaks, report.result.pending, report.result.frames], [0, 0, 2951]);
  for (const [index, frame, stuns, ignored, shifts, lightning, splash, excess] of [
    [5, 1877, 4, 0, 2, 52, 23466, 2212],
    [14, 2374, 2, 1, 1, 70, 968, 440],
  ]) {
    const history = events.filter(e => e.wolf === index);
    const all = type => history.filter(e => e.type === type);
    const [spawn] = all('spawn');
    assert.deepEqual([spawn.id, spawn.hp], ['shanzeil', 265552]);
    assert.deepEqual(all('defeat').map(e => e.frame), [frame]);
    assert.equal(all('leak').length, 0);
    assert.equal(all('stun').filter(e => e.applied).length, stuns);
    assert.equal(all('stun').filter(e => !e.applied).length, ignored);
    assert.equal(all('knockback').length, shifts);
    assert.deepEqual(all('shift-end').map(e => e.frame), all('knockback').map(e => e.frame + 5));
    assert.equal(all('lightning').length, lightning);
    assert.equal(all('damage').filter(e => e.source === 'splash').reduce((n,e) => n + e.damage, 0), splash);
    let hp = spawn.hp;
    for (const e of all('damage')) {
      hp -= e.damage;
      assert.equal(e.hp, Math.max(0, hp));
    }
    assert.equal(hp, -excess);
  }
});
