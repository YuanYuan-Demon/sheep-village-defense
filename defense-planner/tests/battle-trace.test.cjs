'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const test = require('node:test');
const assert = require('node:assert/strict');
const { traceWave } = require('../src/simulation/battle-trace.ts');
const { prepareTraceReview: review } = require('../src/evaluation/formal-review.ts');
const { bossFocusForSample } = require('../scripts/player-calibration.ts');
const B = Battle, S = Stability;
const furnace = require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
const tree = require('../layouts/香树镇-玩家-严谨挂机-914w.json');

test('自动复测与交互播放在移动后、开火前按相同帧点名，逐事件结果一致', () => {
  const { plan, waves: [{ order, config }] } = review(furnace, 'randomBoss', 1);
  for (const pathMode of ['static', 'dynamic']) {
    const selectFocus = bossFocusForSample(0);
    const events = [], replay = [];
    const options = { ...config, pathMode, traceInterval: 25 };
    const expected = B.simulate(plan, order, { ...options, selectFocus, onEvent: e => events.push(e) });
    const player = B.playBattle(plan, order, { ...options, onEvent: e => replay.push(e) });
    let step = player.next(), frames = 0;
    while (!step.done) {
      assert.equal(step.value.frame, frames++);
      step = player.next(selectFocus(step.value));
    }
    assert.ok(events.some(e => e.type === 'focus'));
    assert.equal(frames, expected.frames);
    assert.deepEqual(step.value, expected);
    assert.deepEqual(replay, events);
  }
});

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
  assert.equal(report.result.frames, 15665);
  assert.equal(report.exitLeaks.length, 0);
  assert.equal(report.pending.length, 0);
  assert.ok(events.some(event => event.type === 'defeat' && event.boss));
});

test('烈焰熔炉样本 1 的在途弹、隐身期间毒伤和解除后首发可以分别追踪', () => {
  const { plan, waves } = review(furnace, 'randomBoss', 2);
  const { order, config } = waves[1];
  const events = [];
  const options = { ...config, selectFocus: bossFocusForSample(1) };
  const result = B.simulate(plan, order, { ...options, traceProjectiles: true,
    onEvent(e) { if (e.frame <= 667) events.push(e); } });
  assert.deepEqual(result, B.simulate(plan, order, options));
  assert.equal(result.pending, 0);
  const boss = events.find(e => e.type === 'spawn' && e.id === 'daomu1').wolf;
  const hide = events.find(e => e.type === 'cast' && e.wolf === boss && e.skill === 'invisible');
  assert.deepEqual([hide.frame, hide.invisibleUntil], [503, 650]);
  const shot = events.find(e => e.type === 'projectile-state' && e.tower === 'B7' &&
    e.target === boss && e.frame === 499 && e.age === 1);
  const impact = events.find(e => e.type === 'impact' && e.projectile === shot.projectile);
  assert.deepEqual([impact.frame, impact.age, impact.wolf], [508, 10, 10]);
  assert.notEqual(impact.wolf, boss);
  const hidden = events.filter(e => e.wolf === boss && e.frame >= hide.frame && e.frame < hide.invisibleUntil);
  assert.ok(hidden.some(e => e.source === 'splash' && e.tower === 'B8' && e.frame === 550));
  assert.ok(hidden.some(e => e.source === 'poison' && e.frame === 575 && e.damage === 837));
  const ordinary = new Set(plan.roster.filter(t => !t.lanes && !t.flash && !t.lightning).map(t => t.key));
  const first = events.find(e => e.type === 'fire' && !e.combo && e.wolf === boss &&
    ordinary.has(e.tower) && e.frame >= hide.frame);
  assert.deepEqual([first.frame, first.tower], [667, 'B3']);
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
  [24, 1068461546, false, 3, 241386, 215022, 42664, 1396],
  [49, 3208074489, false, 4, 376451, 279528, 92180, 1321],
  // With integer projectiles and final poison ticks, sample 3 now rebirths.
  [93, 3596125556, true, 1, 17477, 279528, 17477, 1768],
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

for (const [index, seed, barriers, leakHP, damageTaken, frames, otherLeaks = []] of [
  [0, 950843062, true, 843739, 123860, [1152, 1275, 1275, 1717]],
  [3, 3826732731, true, 960432, 7167, [1637, 1760, 1760, 1814]],
  [5, 1720606978, true, 927830, 39769, [1327, 1450, 1450, 1625]],
  [7, 1225815750, true, 855466, 112133, [1678, 1800, 1800, 2053]],
  [9, 992513336, true, 902150, 65449, [1253, 1375, 1375, 1625]],
  [30, 2800466516, false, 947731, 19868, [1206, 1330, 1330, 1386],
    [[1629, 19273], [1684, 24340], [1693, 37971]]],
  [35, 3056299319, false, 893713, 73886, [1390, 1515, 1515, 1701],
    [[1290, 19340], [1349, 64541], [1367, 37862], [1602, 63438], [1638, 41928]]],
]) test(`烈焰熔炉随机BOSS样本 ${index} 转生漏出具有可关联的父子事件链`, () => {
  const { plan, waves } = review(barriers ? furnace : { ...furnace, barrierCells: [] }, 'randomBoss', index + 1);
  const wave = waves[index];
  assert.equal(wave.config.combatSeed, seed);
  const events = [];
  const report = traceWave(plan, wave.order, wave.config, { interval: 0, write: event => events.push(event) });
  assert.deepEqual(report.result, B.simulate(plan, wave.order, wave.config));
  assert.equal(report.result.leaks, 1 + otherLeaks.length);
  assert.deepEqual(report.exitLeaks.filter(e => !e.boss).map(e => [e.frame, e.hp]), otherLeaks);
  assert.equal(report.result.leakHP, leakHP + otherLeaks.reduce((sum, [, hp]) => sum + hp, 0));
  assert.equal(report.result.bossLeaks, 1);
  assert.equal(report.exitLeaks.length, 1 + otherLeaks.length);
  assert.equal(report.routeLeaks.length, 0);
  const leak = report.exitLeaks.find(event => event.boss);
  const child = events.find(event => event.type === 'spawn' && event.wolf === leak.wolf);
  const parent = events.find(event => event.type === 'spawn' && event.wolf === child.parent);
  assert.equal(parent.id, 'daomu6');
  assert.equal(child.id, 'daomu6X');
  assert.equal(parent.hp, index === 3 || index === 5 ? 279528 : 215022);
  assert.equal(parent.multiplier, index === 3 || index === 5 ? 1.3 : 1);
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
  assert.equal(report.result.bossLeaks, 3);
  assert.equal(report.result.leaks, 3);
  assert.equal(report.exitLeaks.length, 3);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.result.leakHP, 520147);
  // H2 now fires on a different cooldown phase. Keep both sides of the former switch.
  assert.deepEqual(events.filter(e => e.type === 'fire' && e.tower === 'H2' && e.frame >= 1350 && e.frame <= 1400)
    .map(e => [e.frame, e.wolf]), [[1357, 3], [1382, 3]]);
  assert.equal(report.result.frames, 8121);
  assert.equal(report.pending.length, 0);
  // H1 reapplies four-second poison one frame after the frame 775 tick.
  // Its final tick on the decay boundary must still deal damage.
  const poisonTarget = events.find(e => e.type === 'spawn' && e.id === 'wushengl_Z').wolf;
  assert.deepEqual(events.filter(e => e.type === 'damage' && e.wolf === poisonTarget &&
    e.frame >= 775 && e.frame <= 875 && (e.source === 'poison' || e.tower === 'H1'))
    .map(e => [e.frame, e.source, e.damage]), [
    [775, 'poison', 5723], [776, 'direct', 7630], [800, 'poison', 5723],
    [825, 'poison', 5723], [850, 'poison', 5723], [875, 'poison', 5723],
  ]);
  // The integrated simulation is a reproducible ledger, not Flash ground truth.
  const expected = [
    { id:'wushengl_Z', initial:200000, hp:123343, frame:1962, heal:180000, damage:383837, death:[1510], revive:[[1710,120000]], overkill:7180 },
    { id:'ybklr_AX', initial:896107, hp:346727, frame:2490, heal:308842, damage:858222, death:[], revive:[], overkill:0 },
    { id:'yemanl_Z', initial:250000, hp:50077, frame:2583, heal:472803, damage:672726, death:[], revive:[], overkill:0 },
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

for (const [index, seed, key, previous, frame, from, to, distance] of [
  [28, 3294380881, 'H2', 3165, 3190, 3, 5, 402],
  [29, 1852677867, 'I5', 4583, 4655, 0, 57, 4557],
]) test(`香树镇关底样本 ${index} 的 ${key} 在最小射程边界释放原目标并转向外侧目标`, () => {
  const { bodyDistance } = require('../src/simulation/grid-geometry.ts');
  const { plan, waves } = review(tree, 'boss', index + 1);
  const { order, config } = waves.at(-1);
  assert.equal(config.combatSeed, seed);
  const tower = plan.roster.find(t => t.key === key);
  const ids = new Map(), shots = [], atSwitch = new Map();
  const result = B.simulate(plan, order, { ...config, traceInterval: 1, onEvent(e) {
    if (e.type === 'spawn') ids.set(e.wolf, e.id);
    if (e.type === 'fire' && e.tower === tower.key && !e.combo && e.frame <= frame) shots.push([e.frame, e.wolf]);
    if (e.type === 'state' && e.frame === frame) atSwitch.set(e.wolf, e);
  } });
  assert.equal(result.pending, 0);
  assert.deepEqual(shots.slice(-2), [[previous, from], [frame, to]]);
  const distances = [from, to].map(id => {
    const wolf = atSwitch.get(id);
    assert.ok(wolf.hp > 0 && !wolf.invincible && wolf.invisibleUntil <= frame);
    return bodyDistance(tower.x, tower.y, { x: wolf.x, y: wolf.y, data: B.wolves[ids.get(id)] });
  });
  assert.deepEqual(distances, [tower.minRange * 1000, distance]);
  assert.ok(distances[1] > distances[0]);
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

test('熔炉普通波 19 逐只核对山贼狼的控制、弹射、溅射、击杀与实际漏出', () => {
  const { plan, waves } = review(furnace, 'ordinary', 20);
  const { order, config } = waves[19];
  assert.equal(config.combatSeed, 3740471093);
  const events = [];
  const report = traceWave(plan, order, config, { interval: 1, write: e => events.push(e) });
  assert.equal(report.truncated, false);
  assert.deepEqual(report.result, B.simulate(plan, order, config));
  assert.deepEqual([report.result.leaks, report.result.pending, report.result.frames], [1, 0, 2282]);
  assert.deepEqual(report.exitLeaks.map(e => [e.wolf, e.frame, e.hp]), [[15, 2242, 120]]);
  for (const [index, frame, stuns, ignored, shifts, lightning, splash, balance] of [
    [5, 1941, 4, 2, 2, 59, 23334, -1337],
    [12, 2149, 0, 0, 1, 68, 506, -3344],
    [14, 2281, 2, 0, 0, 100, 4384, -582],
    [15, 2242, 0, 0, 2, 66, 4230, 120],
  ]) {
    const history = events.filter(e => e.wolf === index);
    const all = type => history.filter(e => e.type === type);
    const [spawn] = all('spawn');
    assert.deepEqual([spawn.id, spawn.hp], ['shanzeil', 265552]);
    assert.deepEqual(all('defeat').map(e => e.frame), balance > 0 ? [] : [frame]);
    assert.deepEqual(all('leak').map(e => [e.frame, e.hp]), balance > 0 ? [[frame, balance]] : []);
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
    assert.equal(hp, balance);
  }
});

test('熔炉普通波 3：C5 第九步直击，8 号山贼狼两次击退后被击杀', () => {
  const { plan, waves } = review(furnace, 'ordinary', 4);
  const { order, config } = waves[3];
  assert.equal(config.combatSeed, 3621842223);
  assert.equal(order[8], 'shanzeil');
  const events = [];
  const result = B.simulate(plan, order, { ...config, traceProjectiles: true, traceInterval: 1,
    onEvent(e) {
      if ((e.tower === 'C5' && e.frame >= 154 && e.frame <= 162) ||
          (e.type === 'state' && e.wolf === 0 && e.frame === 161) ||
          (e.wolf === 8 && ['knockback', 'defeat'].includes(e.type))) events.push(e);
    },
  });
  assert.deepEqual(result, B.simulate(plan, order, config));
  assert.deepEqual([result.leaks, result.pending, result.termination], [0, 0, 'complete']);
  const shot = events.find(e => e.type === 'projectile-state' && e.frame === 154 && e.age === 1);
  assert.equal(shot.target, 0);
  const path = events.filter(e => e.type === 'projectile-state' && e.projectile === shot.projectile);
  assert.deepEqual(path.map(e => e.x), Array.from({ length: 9 }, (_, i) => (1825 - 154 * (i + 1)) / 1000));
  assert.deepEqual(path.slice(-2).map(e => [e.frame, e.y, e.z, e.vz]),
    [[161, 4, 1.368, .010], [162, 4, 1.372, .004]]);
  const target = events.find(e => e.type === 'state');
  assert.equal(target.y, 4);
  const edge = Math.trunc(593 - Math.trunc(target.x * 1000) - B.wolves[order[0]].width / 3);
  assert.deepEqual([edge, plan.roster.find(t => t.key === 'C5').projectileRadius * 1000], [83, 80]);
  const hit = events.find(e => e.type === 'impact' && e.projectile === shot.projectile);
  assert.deepEqual([hit.frame, hit.age, hit.wolf], [162, 9, 0]);
  assert.deepEqual(events.filter(e => e.wolf === 8 && e.type === 'knockback').map(e => [e.frame, e.tower]),
    [[623, 'C1'], [696, 'B1']]);
  assert.equal(events.find(e => e.type === 'defeat' && e.wolf === 8).frame, 1494);
});
