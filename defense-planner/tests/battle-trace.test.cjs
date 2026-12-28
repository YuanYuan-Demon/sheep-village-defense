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
  assert.equal(report.result.frames, 15814);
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
  [24, 1068461546, false, 3, 244147, 215022, 43099, 1396],
  [49, 3208074489, false, 4, 487835, 279528, 89717, 1320],
  [3, 3826732731, true, 1, 30589, 279528, 30589, 1737],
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
  [5, 1720606978, true, 927830, 39769, [1327, 1450, 1450, 1625]],
  [30, 2800466516, false, 947731, 19868, [1206, 1330, 1330, 1386],
    [[1629, 19273], [1684, 24340], [1693, 37971]]],
  [7, 1225815750, true, 805668, 161931, [1679, 1800, 1800, 2071]],
  [9, 992513336, true, 906117, 61482, [1253, 1375, 1375, 1625]],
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
  assert.equal(report.result.bossLeaks, 3);
  assert.equal(report.result.leaks, 3);
  assert.equal(report.exitLeaks.length, 3);
  assert.equal(report.routeLeaks.length, 0);
  assert.equal(report.result.leakHP, 567862);
  // H2 now fires on a different cooldown phase. Keep both sides of the former switch.
  assert.deepEqual(events.filter(e => e.type === 'fire' && e.tower === 'H2' && e.frame >= 1350 && e.frame <= 1400)
    .map(e => [e.frame, e.wolf]), [[1357, 3], [1382, 3]]);
  assert.equal(report.result.frames, 8001);
  assert.equal(report.pending.length, 0);
  // The integrated simulation is a reproducible ledger, not Flash ground truth.
  const expected = [
    { id:'wushengl_Z', initial:200000, hp:129066, frame:1962, heal:180000, damage:378114, death:[1510], revive:[[1710,120000]], overkill:7180 },
    { id:'yemanl_Z', initial:250000, hp:54094, frame:2302, heal:322803, damage:518709, death:[], revive:[], overkill:0 },
    { id:'ybklr_AX', initial:896107, hp:384702, frame:2498, heal:308842, damage:820247, death:[], revive:[], overkill:0 },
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

test('香树镇关底在最小射程边界释放原目标并转向外侧目标', () => {
  const { bodyDistance } = require('../src/simulation/grid-geometry.ts');
  const { plan, waves } = review(tree, 'boss', 30);
  const { order, config } = waves.at(-1);
  assert.equal(config.combatSeed, 1852677867);
  const tower = plan.roster.find(t => t.key === 'I5');
  const ids = new Map(), shots = [], atSwitch = new Map();
  const result = B.simulate(plan, order, { ...config, traceInterval: 1, onEvent(e) {
    if (e.type === 'spawn') ids.set(e.wolf, e.id);
    if (e.type === 'fire' && e.tower === tower.key && !e.combo && e.frame <= 4655) shots.push([e.frame, e.wolf]);
    if (e.type === 'state' && e.frame === 4655) atSwitch.set(e.wolf, e);
  } });
  assert.equal(result.pending, 0);
  assert.deepEqual(shots.slice(-2), [[4583, 0], [4655, 57]]);
  const distances = [0, 57].map(index => {
    const wolf = atSwitch.get(index);
    assert.ok(wolf.hp > 0 && !wolf.invincible && wolf.invisibleUntil <= 4655);
    return bodyDistance(tower.x, tower.y, { x: wolf.x, y: wolf.y, data: B.wolves[ids.get(index)] });
  });
  assert.deepEqual(distances, [tower.minRange * 1000, 4567]);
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
  assert.deepEqual([report.result.leaks, report.result.pending, report.result.frames], [1, 0, 2251]);
  assert.deepEqual(report.exitLeaks.map(e => [e.wolf, e.frame, e.hp]), [[14, 2219, 24116]]);
  for (const [index, frame, stuns, ignored, shifts, lightning, splash, balance] of [
    [5, 1941, 4, 2, 2, 59, 23334, -1337],
    [12, 2149, 1, 0, 1, 68, 572, -102],
    [14, 2219, 0, 0, 0, 93, 4340, 24116],
    [15, 2250, 1, 0, 2, 67, 4296, -623],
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
