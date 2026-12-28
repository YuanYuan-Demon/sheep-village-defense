'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/simulation/battle.ts');
const E = require('../src/optimizer/solver-evaluation.ts');
const N = require('../src/optimizer/solver-neighborhoods.ts');
const { waveProfile, exitObserver, focusWeight } = require('../src/optimizer/solver-threats.ts');
const { observedPaths, targetedReinforcements, reinforcementSeeds, trainingPair } = require('../src/optimizer/solver-reinforcement.ts');
const Solver = require('../src/optimizer/solver.ts');
const S = require('../src/evaluation/stability.ts');
const { loadBoard, routeRequirements, hasRoutes, canEvaluate, validateCandidate } = require('../src/evaluation/board-constraints.ts');
const { waveConfig, replayConfig, sampleBossWaves, describeBossWave } = require('../src/evaluation/wave-sampling.ts');
const { weakestMode, defenseObjective } = require('../src/evaluation/defense-objective.ts');
const { reviewSeeds } = require('../src/evaluation/formal-review.ts');
const { workload } = require('../scripts/benchmark.ts');

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

function trace(board, wave, onEvent) {
  const map = B.maps[board.scenario.map];
  return B.simulate(B.prepare(board), wave.order, { ...replayConfig(waveConfig(board, map), map, wave), onEvent });
}

test('已启用且可抽样的每类波在快评中等权，缺失编队、关闭项和条件召唤不虚增威胁', () => {
  for (const map of Object.values(B.maps)) {
    const profile = waveProfile(map, map.scoreMax - 1, 2, {});
    const modes = ['ordinary'];
    if (map.randomBoss.length) modes.push('randomBoss');
    if (map.boss.length && !describeBossWave(map).missing.length) modes.push('boss');
    assert.deepEqual([...new Set(profile.map(g => g.mode))], modes);
    for (const mode of modes) {
      const groups = profile.filter(g => g.mode === mode);
      close(groups.reduce((sum, g) => sum + g.weight, 0), 1 / modes.length);
      assert.ok(groups.every(g => g.hp > 0 && g.speed > 0 && g.weight > 0 && g.count > 0));
      const count = groups.reduce((sum, g) => sum + g.count, 0);
      close(count, mode === 'boss' ? map.boss.length
        : map.expectedCounts.reduce((a, b) => a + b, 0) + Number(mode === 'randomBoss'));
    }
  }
  assert.ok(!waveProfile(B.maps.m8C, 0, 1, {}).some(g => g.mode === 'boss'));
  assert.ok(!waveProfile(B.maps.m9C, 0, 1, {}).some(g => g.air));
  const { board, caps } = workload('aiyier-32w', 'timed');
  const routes = canEvaluate(board);
  const inspect = limits => E.create(board, B.maps.m5, limits).inspect(board, routes);
  const full = inspect(caps);
  assert.deepEqual(Object.keys(full.scores), ['ordinary', 'randomBoss', 'boss']);
  for (const mode of Object.keys(full.scores)) {
    assert.ok(full.scores[mode] > 0 && full.scores[mode] < 1);
  }
  close(inspect({ randomBossSamples: 0, bossSamples: 0 }).score, full.scores.ordinary);
  close(inspect({ bossSamples: 0 }).scores.randomBoss, full.scores.randomBoss);
  close(inspect({ randomBossSamples: 0 }).scores.boss, full.scores.boss);
  assert.deepEqual(inspect({ bossSamples: 0 }).scores.boss, undefined);
  assert.deepEqual(inspect({ randomBossSamples: 0 }).scores.randomBoss, undefined);
  const operators = limits => N.create({ caps, next: () => .5, evaluation: E.create(board, B.maps.m5, limits),
    positions: [], canUseRoutes: () => true }).map(op => op.name);
  assert.ok(operators(caps).includes('按狼种补防空'));
  assert.ok(!operators({ bossSamples: 0 }).includes('按狼种补防空'));
});

test('混合波保留普通队列，随机 BOSS 按阈值差插入一次，整波血量与战斗生成一致', () => {
  const board = loadBoard('m5');
  const map = B.maps.m5;
  board.scenario.score = map.scoreMax;
  const synthetic = { ...map, wolves: ['shamol'], expectedCounts: [2],
    randomBoss: [[.2, 'daomu3', 1.3], [.7, 'daomu4', 1], [.85, 'daomu3', .9]] };
  const groups = waveProfile(synthetic, board.scenario.score, 1, {}).filter(g => g.mode === 'randomBoss');
  const hp = [0, 0];
  synthetic.randomBoss.forEach(([, id, difficulty], index) => {
    const wave = { order: [id, 'shamol'], entranceRolls: [0, 0], randomBossIndex: 0, difficulty, combatSeed: 99 };
    trace(board, wave, event => {
      if (event.type === 'spawn' && event.queueIndex !== undefined) {
        hp[Number(event.boss)] += [.2, .5, .3][index] * event.maxHP;
      }
    });
  });
  assert.deepEqual(groups.map(g => g.count), [2, 1]);
  for (const group of groups) close(group.hp, hp[Number(group.boss)]);
});

test('关底重复随从与首领分组，按满分血量计入，可攻击路段受防空能力约束', () => {
  const board = loadBoard('m5');
  board.scenario.score = 0;
  const evaluation = E.create(board, B.maps.m5, {});
  const wave = sampleBossWaves(B.maps.m5, 1, reviewSeeds.boss)[0];
  const spawn = [];
  trace(board, wave, e => { if (e.type === 'spawn' && e.queueIndex !== undefined) spawn.push(e); });
  const paths = evaluation.paths(board, canEvaluate(board));
  const flying = paths.find(p => p.group.air);
  assert.equal(flying.group.mode, 'boss');
  assert.equal(flying.group.count, 8);
  for (const g of evaluation.profile.filter(g => g.mode === 'boss')) {
    const members = spawn.filter(e => e.boss === g.boss && (B.wolves[e.id].movement === '飞行') === g.air);
    close(g.hp, members.reduce((s, e) => s + e.maxHP, 0) / members.length);
    assert.equal(g.count, members.length);
  }
  const [x, y] = flying.path[3];
  assert.equal(evaluation.exposure(E.towerGeometry(board, 'paota', x, y), flying), 0);
  assert.ok(evaluation.exposure(E.towerGeometry(board, 'shaota', x, y), flying) > 0);
});

test('仅按实际出界的末代单位统计，按波型、入口和角色区分，不把空降瞬间当成飞行狼', () => {
  const focus = new Map();
  const observer = exitObserver('randomBoss', focus);
  const route = [[0, 0], [1, 0], [2, 0]];
  const spawn = { type: 'spawn', entrance: 1, route, maxHP: 100, progress: 0, airborne: true };
  const leak = { type: 'leak', reason: 'exit', hp: 25 };
  observer({ ...spawn, id: 'daomu4', boss: true, wolf: 0 });
  observer({ ...spawn, id: 'feitianl', boss: false, wolf: 1, parent: 0 });
  observer({ ...spawn, id: 'shamol', boss: false, wolf: 2 });
  observer({ ...leak, wolf: 2, reason: 'no-route' });
  observer({ type: 'pending', wolf: 0, reason: 'alive' });
  observer({ ...leak, wolf: 55 });
  assert.equal(focus.size, 0);
  observer({ ...leak, wolf: 1 });
  observer({ ...spawn, id: 'feitianl', boss: false, wolf: 3, route: route.slice(1) });
  observer({ ...leak, wolf: 3, hp: 50 });
  observer({ ...spawn, id: 'shamol', boss: false, wolf: 4 });
  observer({ ...leak, wolf: 4 });
  const targets = [...focus.values()];
  assert.deepEqual(targets.map(x => [x.id, x.count, x.air, x.hp, x.weight]), [
    ['feitianl', 2, true, 50, 2.75], ['shamol', 1, false, 25, 1.25],
  ]);
  assert.deepEqual(targets[0].route, route.slice(1));
  const lane = { mode: 'randomBoss', boss: false, air: true };
  assert.equal(focusWeight(focus, { entrance: 1, group: lane }), 2.75);
  assert.equal(focusWeight(focus, { entrance: 0, group: lane }), 0);
  assert.equal(focusWeight(focus, { entrance: 1, group: { ...lane, boss: true } }), 0);
  assert.equal(focusWeight(focus, { entrance: 1, group: { ...lane, mode: 'boss' } }), 0);
});

test('西利村实际召唤的飞天狼能直接贡献中途出生的飞行段，不要求普通狼池有飞行组', () => {
  const board = loadBoard('m9C');
  const focus = new Map();
  trace(board, sampleBossWaves(B.maps.m9C, 1, 9182)[0], exitObserver('boss', focus));
  const paths = observedPaths({ board, routes: canEvaluate(board), focus }, 'boss');
  const child = paths.find(p => p.group.air);
  assert.ok(child);
  assert.equal(child.group.boss, false);
  assert.ok(child.path.length < canEvaluate(board).air[0].length);
  assert.ok(child.steps.length > 0);
  const flyer = [...focus.values()].find(e => e.air);
  close(child.steps[0].from, flyer.progress % 1);
  assert.deepEqual(observedPaths({ board, focus }, 'randomBoss'), []);
});

test('艾伊尔村关底的实际漏狼产生同价合法换位，原阵不变，炮塔对空输出不计入收益', async () => {
  const { board, caps } = workload('aiyier-32w', 'timed');
  const original = structuredClone(board.cells);
  const routes = canEvaluate(board);
  const evaluation = E.create(board, B.maps.m5, caps);
  const focus = new Map();
  for (const wave of sampleBossWaves(B.maps.m5, 8, reviewSeeds.boss)) {
    trace(board, wave, exitObserver('boss', focus));
  }
  const entry = { board, routes, focus, quick: evaluation.inspect(board, routes) };
  const swaps = await targetedReinforcements(entry, evaluation, 'boss');
  assert.ok(swaps.length > 0 && swaps.length <= 32);
  assert.deepEqual(await targetedReinforcements(entry, evaluation, 'randomBoss'), []);
  assert.deepEqual(await targetedReinforcements({ ...entry, focus: new Map() }, evaluation), []);
  const base = evaluation.inspect(board, routes).scores;
  let gains = 0;
  for (const candidate of swaps) {
    const valid = validateCandidate(candidate, caps, r => hasRoutes(r, routeRequirements(B.maps.m5)));
    assert.ok(valid);
    assert.deepEqual(valid.budget, B.budget(board.cells));
    assert.deepEqual(valid.routes, routes);
    const changed = Object.keys(board.cells).filter(key => candidate.cells[key] !== board.cells[key]);
    assert.equal(changed.length, 2);
    assert.equal(candidate.cells[changed[0]], board.cells[changed[1]]);
    assert.equal(candidate.cells[changed[1]], board.cells[changed[0]]);
    const scores = evaluation.inspect(candidate, valid.routes).scores;
    if (scores.ordinary >= base.ordinary && scores.boss > base.boss) gains++;
  }
  assert.ok(gains > 0);
  assert.deepEqual(board.cells, original);
  await assert.rejects(targetedReinforcements(entry, evaluation, 'boss', () => { throw Error('cancel'); }), /cancel/);
});

test('仅在首领变身后实际出界时关联上一阶段，忽略召唤、镜像和缺失击败证据的事件', () => {
  const route = [[0, 0], [1, 0], [2, 0]];
  function evidence(patch = {}, defeated = true) {
    const focus = new Map();
    const notify = exitObserver('boss', focus);
    const spawn = { type: 'spawn', boss: true, entrance: 0, route, maxHP: 100, progress: 0 };
    notify({ ...spawn, id: 'tksjblt', wolf: 0 });
    if (defeated) notify({ type: 'defeat', wolf: 0, boss: true, progress: .6 });
    notify({ ...spawn, id: 'fsyjblt', wolf: 1, parent: 0, progress: .6, ...patch });
    assert.equal(focus.size, 0);
    notify({ type: 'leak', wolf: 1, reason: 'exit', hp: 60 });
    assert.equal(focus.size, 1);
    return [...focus.values()][0];
  }
  assert.equal(evidence().previous.until, .6);
  assert.equal(evidence({ summoned: true }).previous, undefined);
  assert.equal(evidence({ cloneOf: 0 }).previous, undefined);
  assert.equal(evidence({ id: 'feitianl' }).previous, undefined);
  assert.equal(evidence({}, false).previous, undefined);
});

test('枫威瀑布变身补强只用首阶段击败前的路线，保留出口火力、宝石和占格，不增加造价', async () => {
  const { board, caps } = workload('fengwei-20w', 'timed');
  const map = B.maps[board.scenario.map];
  const original = structuredClone(board.cells);
  const routes = canEvaluate(board);
  const evaluation = E.create(board, map, caps);
  const focus = new Map();
  for (const wave of sampleBossWaves(map, 8, reviewSeeds.boss)) trace(board, wave, exitObserver('boss', focus));
  const entry = { board, routes, focus, quick: evaluation.inspect(board, routes) };
  const [path] = observedPaths(entry, 'boss');
  const exit = [...focus.values()].find(e => e.previous);
  assert.equal(exit.id, 'fsyjblt');
  assert.equal(exit.previous.id, 'tksjblt');
  assert.equal(path.group.air, true);
  assert.equal(path.previous.group.air, false);
  close(path.previous.steps.length - 1 + path.previous.steps.at(-1).to, exit.previous.until);
  close(path.steps[0].from, exit.progress % 1);
  assert.ok(![...focus.values()].some(e => e.id === exit.previous.id));
  const result = await targetedReinforcements(entry, evaluation, 'boss');
  assert.ok(result.length <= 32);
  const budget = B.budget(board.cells);
  const transfers = result.filter(t => B.budget(t.cells).total < budget.total);
  assert.ok(transfers.length > 0);
  const reach = B.prepare(board, routes).roster.filter(unit => evaluation.exposure(unit, path) > 0);
  assert.ok(reach.length > 0);
  for (const candidate of transfers) {
    const check = validateCandidate(candidate, caps, r => hasRoutes(r, routeRequirements(map)));
    assert.ok(check);
    assert.deepEqual(Object.keys(candidate.cells), Object.keys(original));
    assert.deepEqual(check.budget.gems, budget.gems);
    assert.ok(check.budget.panelCost <= budget.panelCost);
    for (const key of Object.keys(original)) assert.equal(candidate.cells[key].gem, original[key].gem);
    for (const { key } of reach) {
      assert.equal(candidate.cells[key].type, original[key].type);
      assert.ok(candidate.cells[key].level >= original[key].level);
    }
    assert.ok(reach.some(({ key }) => candidate.cells[key].level > original[key].level));
  }
  assert.deepEqual(board.cells, original);
});

test('训练保留普通波和最大缺口两个不同候选，省钱阶段保留低价候选，补强使用至多四个种子', () => {
  const scored = (ordinary, randomBoss, boss, cost = 10) =>
    ({ quick: { scores: { ordinary, randomBoss, boss }, score: (ordinary + randomBoss + boss) / 3 }, cost });
  const anchor = scored(.9, .8, .1);
  const mixed = scored(.82, .9, .2);
  const final = scored(.5, .6, .9);
  const cheap = scored(.3, .4, .5, 1);
  const next = scored(.85, .5, .25);
  const choices = [mixed, next, cheap, anchor, scored(.8, .6, .7), final];
  assert.deepEqual(trainingPair(choices, 'randomBoss'), [anchor, mixed]);
  assert.deepEqual(trainingPair(choices, 'boss'), [anchor, final]);
  assert.deepEqual(trainingPair(choices, 'ordinary'), [anchor, next]);
  assert.deepEqual(trainingPair(choices, undefined, true), [anchor, cheap]);
  const seeds = reinforcementSeeds(choices, 'boss', scored(.5, .5, .5));
  assert.equal(seeds.length, 4);
  assert.equal(new Set(seeds).size, 4);
  assert.equal(seeds[0], anchor);
  assert.equal(seeds[1], final);
  assert.deepEqual(reinforcementSeeds([], 'boss', anchor), []);
});

test('仅在当前已完成复测的阵容上复用漏狼诊断，换阵立即失效，诊断不计入正式样本', async t => {
  const board = loadBoard('m1', S.parseTerrain('S......E\n##..####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  board.searchMode = 'timed';
  const caps = { silver: 1000, samples: 3, randomBossSamples: 0, bossSamples: 0, searchSeconds: 10, searchSeed: 2 };
  let replays = 0;
  t.mock.method(B, 'simulate', (plan, _, { onEvent }) => {
    const hp = 100 / plan.board.cells.C2.level;
    if (onEvent) {
      replays++;
      onEvent({ type: 'spawn', wolf: 0, id: 'xiaohuil', entrance: 0, route: plan.routes.ground[0],
        progress: 0, boss: false, maxHP: 100 });
      onEvent({ type: 'leak', reason: 'exit', wolf: 0, hp });
    }
    return { leaks: 1, leakHP: hp, pending: 0, minMargin: 0, frames: 10 };
  });
  t.mock.method(Solver, 'evolve', async (candidate, limits, rules, check, verify) => {
    const evaluation = E.create(candidate, B.maps.m1, limits);
    const inspect = board => {
      const routes = canEvaluate(board);
      return { board, routes, quick: evaluation.inspect(board, routes) };
    };
    const first = inspect(candidate);
    const second = inspect({ ...candidate, cells: { C2: { type: 'shaota', level: 2 } } });
    const diagnosis = await rules.focusCandidate(first);
    assert.equal([...diagnosis.values()][0].hp, 100);
    assert.equal(await rules.focusCandidate(first), diagnosis);
    assert.equal((await rules.focusCandidate(second)).get('estimate').id, undefined);
    assert.equal(replays, 3);
    assert.ok(await verify(second.board, true));
    const current = await rules.focusCandidate(second);
    assert.equal([...current.values()][0].hp, 50);
    assert.equal(await rules.focusCandidate(second), current);
    assert.equal((await rules.focusCandidate(first)).get('estimate').id, undefined);
    assert.equal(replays, 6);
  });
  const result = await S.search(board, caps, 1);
  assert.equal(result.timed.reviewWaves, 6);
  assert.equal(result.review.stats.waves, 3);
  assert.equal(result.board.cells.C2.level, 2);
});

test('定向种子沿用原有时间窗，首阵复测较慢时改用第一轮 ALNS，关闭关底后不推测漏狼', async t => {
  const { board, caps } = workload('aiyier-32w', 'timed');
  const simulate = B.simulate, evolve = Solver.evolve;
  let now, start;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Solver, 'evolve', (...args) => {
    now += start;
    return evolve(...args);
  });
  // Isolate scheduling with a controlled clock. Use real simulation events
  // for every diagnostic replay; untraced work only advances the test clock.
  t.mock.method(B, 'simulate', (plan, order, config) => {
    now += 15;
    if (config.onEvent) return simulate(plan, order, config);
    const leaks = Number(Boolean(config.bossWave));
    return { leaks, leakHP: leaks, pending: 0, minMargin: 0, frames: 1 };
  });
  async function run(delay, bossSamples = 2) {
    now = 0;
    start = delay;
    const result = await S.search({ ...board, searchMode: 'timed' }, {
      ...caps, samples: 1, randomBossSamples: 0, bossSamples, searchSeed: 11, searchSeconds: 2, profile: true,
    }, .99);
    assert.equal(result.timed.timedOut, true);
    assert.ok(now >= 2000 && now < 2015);
    return result.timed.profile.sources;
  }
  const early = (await run(0))['漏狼定向补强'];
  assert.ok(early.trained > 0 && early.trained <= 4);
  const late = await run(900);
  assert.equal(late['漏狼定向补强'], undefined);
  assert.ok(late['失败路线定向补强'].trained > 0);
  assert.equal((await run(0, 0))['漏狼定向补强'], undefined);
});

test('先回放最大缺口类型，只有该类没有真实出界时才回退到其他失败波型', async t => {
  const { board, caps } = workload('aiyier-32w', 'timed');
  const replayed = [];
  let pendingOnly = false;
  t.mock.method(B, 'simulate', (plan, _, { bossWave, onEvent }) => {
    const pending = Boolean(pendingOnly && bossWave);
    if (onEvent) {
      replayed.push(bossWave ? 'boss' : 'ordinary');
      onEvent({ type: 'spawn', wolf: 0, id: 'shamol', maxHP: 100, entrance: 0, boss: false,
        progress: 0, route: plan.routes.ground[0] });
      onEvent(pending ? { type: 'pending', wolf: 0, reason: 'alive' }
        : { type: 'leak', wolf: 0, reason: 'exit', hp: 20 });
    }
    return { leaks: Number(!pending), pending: Number(pending), leakHP: pending ? 0 : 20, minMargin: 0, frames: 1 };
  });
  t.mock.method(Solver, 'evolve', async (candidate, limits, rules) => {
    const routes = canEvaluate(candidate);
    const quick = E.create(candidate, B.maps.m5, limits).inspect(candidate, routes);
    assert.equal(rules.verifiedStatus().weakest, 'boss');
    const focus = await rules.focusCandidate({ board: candidate, routes, quick });
    assert.deepEqual([...focus.values()].map(e => e.mode), [pendingOnly ? 'ordinary' : 'boss']);
  });
  for (pendingOnly of [false, true]) {
    replayed.length = 0;
    const result = await S.search({ ...board, searchMode: 'timed' }, {
      ...caps, samples: 3, randomBossSamples: 0, bossSamples: 2, searchSeconds: 5, searchSeed: 11,
    }, .99);
    assert.equal(result.timed.reviewWaves, 5);
    assert.deepEqual(replayed, pendingOnly ? ['boss', 'boss', 'ordinary', 'ordinary', 'ordinary'] : ['boss', 'boss']);
  }
});

test('补强名额跟随正式目标的最大缺口，关闭项和已达标项不占用', () => {
  const result = wins => ({ wins, waves: 100 });
  for (const [modes, expected] of [
    [[result(90), result(95), null], 'ordinary'],
    [[result(95), result(95), result(99)], 'randomBoss'],
    [[result(99), result(100), result(98)], 'boss'],
    [[result(99), null, result(100)], undefined],
  ]) {
    assert.equal(weakestMode(modes, .99), expected);
    assert.equal(Boolean(defenseObjective(modes, .99).worst), Boolean(expected));
  }
});
