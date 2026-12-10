const assert = require('node:assert/strict');
const test = require('node:test');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const B = globalThis.Battle;
const S = globalThis.Stability;

test('正式复测默认样本数为 512／128／64', () => {
  assert.deepEqual(S.sampleDefaults, { samples: 512, randomBossSamples: 128, bossSamples: 64 });
});

test('直接 BOSS 评估支持显式覆盖默认样本数', async () => {
  const boss = await S.evaluateBoss(S.loadBoard('m1'), undefined, 3);
  assert.equal(boss.stats.waves, 3);
  assert.equal(boss.stats.bossLeaks, 3);
  const randomBoss = await S.evaluateRandomBoss(S.loadBoard('m6w4'), undefined, 5);
  assert.equal(randomBoss.stats.waves, 5);
  assert.equal(randomBoss.stats.bossLeaks, 5);
});

test('雕像规则：数量上限与实际银币、通关造价分别计算', () => {
  const cells = {
    B2: { type: 'niulang' }, C2: { type: 'zhinv' },
    D2: { type: 'panlong' }, E2: { type: 'panlong' },
    F2: { type: 'denglou' }, B3: { type: 'wall' },
    C3: { type: 'shaota', level: 10, gem: 'lv2' },
  };
  const towerCost = B.towerCost('shaota', 0, 10);
  const budget = B.budget(cells);
  assert.equal(budget.panelCost, towerCost);
  assert.equal(budget.total, towerCost + 55554 + 15 + B.wallCost);
  assert.equal(B.budget(cells, cells).incremental, 0);
  const caps = { silver: budget.total + 100000, gems: { lv2: 1 }, supports: true };
  assert.ok(S.withinBudget(budget, caps));
  assert.equal(S.withinBudget(budget, { ...caps, silver: towerCost }), false);
  const terrain = S.parseTerrain('S.....E\n.......\n.......\n.......');
  const board = { ...S.loadBoard('m1', terrain), cells };
  const routeOK = (routes) => routes.ground.every(Boolean) && routes.air.every(Boolean);
  assert.ok(S.validateCandidate(board, caps, routeOK));
  for (const type of ['niulang', 'zhinv', 'panlong']) {
    const over = { ...cells, G3: { type } };
    assert.equal(S.withinBudget(B.budget(over), caps), false);
    assert.equal(S.validateCandidate({ ...board, cells: over }, caps, routeOK), null);
  }
  assert.ok(S.withinBudget(B.budget({ ...cells, G3: { type: 'denglou' } }), caps));
});

test('雕像规则：十字两格边界、重复攻速光环不叠加、异类光环共存', () => {
  const { panlong, niulang, zhinv, denglou } = B.supports;
  for (const support of [panlong, niulang, zhinv]) {
    for (const [dx, dy] of [[1, 0], [-2, 0], [0, 2], [0, -1]]) {
      assert.ok(B.inAura(support, 3, 3, 3 + dx, 3 + dy));
    }
    for (const [dx, dy] of [[0, 0], [1, 1], [3, 0], [0, -3], [2, 2]]) {
      assert.equal(B.inAura(support, 3, 3, 3 + dx, 3 + dy), false);
    }
  }
  assert.equal(B.inAura(denglou, 3, 3, 4, 3), false);
  const terrain = S.parseTerrain('S.....E\n.......\n.......\n.......\n.......\n.......\n.......');
  const board = S.loadBoard('m1', terrain);
  const tower = { D4: { type: 'shaota', level: 20 } };
  const stats = (extra) => B.prepare({ ...board, cells: { ...tower, ...extra } }).roster[0];
  const base = stats({});
  const one = stats({ C4: { type: 'panlong' } });
  const two = stats({ C4: { type: 'panlong' }, E4: { type: 'panlong' } });
  assert.ok(one.cooldown < base.cooldown);
  assert.equal(two.cooldown, one.cooldown);
  const all = stats({ C4: { type: 'panlong' }, E4: { type: 'panlong' },
    D2: { type: 'niulang' }, D6: { type: 'zhinv' } });
  assert.equal(all.cooldown, one.cooldown);
  assert.equal(all.damage, Math.ceil(base.damage * 1.2));
  assert.equal(all.range, Math.ceil(base.range * 1000 * 1.2) / 1000);
});

test('雕像规则：达到上限仍可调位，交换墙位不改变资源和路线，支持经济拆除', () => {
  const terrain = S.parseTerrain('S.......E\n.........\n.........\n.........');
  const cells = { B3: { type: 'niulang' }, G3: { type: 'shaota', level: 20, gem: 'lv2' },
    F3: { type: 'wall' } };
  const board = { ...S.loadBoard('m1', terrain), cells };
  const cost = B.budget(cells).total;
  const caps = { silver: cost, gems: { lv2: 1 }, supports: true };
  const routes = B.findRoutes(board);
  const routeOK = (r) => r.ground.every(Boolean) && r.air.every(Boolean);
  const positions = [[5, 2], [6, 2]].map(([x, y]) => [B.cellKey(x, y), x, y]);
  const evaluation = { profile: [] };
  const entry = { board, routes, cost, quick: { keys: new Map([['G3', 10]]) } };
  const operators = globalThis.SolverNeighborhoods.create({ caps, evaluation, positions,
    next: () => .5, canUseRoutes: routeOK });
  const proposals = operators.find(({ name }) => name === '光环支援').propose(entry);
  const swapped = proposals.find(({ cells }) => cells.F3?.type === 'niulang' && cells.B3?.type === 'wall');
  assert.ok(swapped);
  assert.deepEqual(B.budget(swapped.cells), B.budget(cells));
  assert.deepEqual(B.findRoutes(swapped), routes);
  assert.ok(S.validateCandidate(swapped, caps, routeOK));
  const cheaper = [...globalThis.SolverNeighborhoods.economyVariants(entry, caps)]
    .find(({ cells }) => cells.B3?.type === 'wall');
  assert.ok(cheaper);
  assert.equal(B.budget(cheaper.cells).total, cost - B.supports.niulang.price + B.wallCost);
  assert.ok(S.validateCandidate(cheaper, caps, routeOK));
  assert.ok(globalThis.SolverNeighborhoods.create({ caps: { ...caps, supports: false },
    evaluation, positions, next: () => .5, canUseRoutes: routeOK }).every(({ name }) => name !== '光环支援'));
});


test('雕像规则：雕像与输出塔联合换位保持库存、造价与拓扑', () => {
  const terrain = S.parseTerrain('S.......E\n.........\n.........\n.........');
  const cells = {
    A3: { type: 'niulang' }, B3: { type: 'shaota', level: 20, gem: 'lv2' },
    D3: { type: 'shaota', level: 30, gem: 'hong2' },
  };
  const board = { ...S.loadBoard('m1', terrain), cells };
  const cost = B.budget(cells).total;
  const caps = { silver: cost, gems: { lv2: 1, hong2: 1 }, supports: true };
  const routes = B.findRoutes(board);
  const routeOK = (r) => r.ground.every(Boolean) && r.air.every(Boolean);
  const positions = [['B3', 1, 2]];
  const evaluation = { profile: [] };
  const entry = { board, routes, cost, quick: { keys: new Map([['B3', 10], ['D3', 20]]) } };
  const options = { caps, evaluation, positions, next: () => .5, canUseRoutes: routeOK };
  const operators = globalThis.SolverNeighborhoods.create(options);
  const proposed = operators.find(({ name }) => name === '光环支援').propose(entry);
  const swapped = proposed.find(({ cells }) => cells.B3?.type === 'niulang');
  assert.ok(swapped);
  assert.deepEqual(swapped.cells.A3, cells.B3);
  assert.deepEqual(swapped.cells.D3, cells.D3);
  assert.deepEqual(B.budget(swapped.cells), B.budget(cells));
  assert.deepEqual(B.findRoutes(swapped), routes);
  assert.ok(S.validateCandidate(swapped, caps, routeOK));
  const before = B.prepare(board, routes).roster.find(({ key }) => key === 'D3');
  const after = B.prepare(swapped, routes).roster.find(({ key }) => key === 'D3');
  assert.equal(after.damage, Math.ceil(before.damage * 1.2));
  assert.ok(globalThis.SolverNeighborhoods.create({ ...options, refining: true })
    .some(({ propose }) => propose.name === 'reinforce'));
});

test('每张前线图的普通波频数与狼池对齐，原版地形可寻路', () => {
  for (const [id, map] of Object.entries(B.maps)) {
    const board = S.loadBoard(id);
    assert.ok(board.terrain, id);
    assert.deepEqual(board.terrain, S.terrainData[id], id);
    assert.deepEqual(board.cells, {}, id);
    assert.deepEqual(board.baseline, {}, id);
    assert.equal(board.entry, null, id);
    assert.equal(board.exit, null, id);
    assert.equal(board.scenario.map, id);
    assert.equal(board.scenario.score, map.scoreMax - 1, id);
    assert.equal(board.width, board.terrain[0].length, id);
    assert.equal(board.height, board.terrain.length, id);
    assert.equal(map.expectedCounts.length, map.wolves.length, id);
    assert.ok(map.expectedCounts.every((n) => Number.isFinite(n) && n >= 0), id);
    const population = map.expectedCounts.reduce((sum, n, i) => sum + n * B.wolves[map.wolves[i]].pop, 0);
    assert.ok(population > 0 && population <= map.population + .01, id);
    assert.ok(S.canEvaluate(board), id);
  }
});

test('显式自定义地形覆盖关卡原版地形，且不载入历史预设', () => {
  const terrain = S.parseTerrain('S......E\n##.#####\n########');
  const board = S.loadBoard('m2', terrain);
  assert.deepEqual(board.terrain, terrain);
  assert.deepEqual(board.cells, {});
  assert.deepEqual(board.baseline, {});
  assert.throws(() => S.loadBoard('unknown'), /关卡配置无效/);
});

test('巴罗村关底按固定顺序出狼，随从按满进度缩放且大犬蠢仪狼为 8000 血', async () => {
  const board = S.loadBoard('m1');
  const map = B.maps.m1;
  const [wave] = S.sampleBossWaves(map, 1, 0x9f418f35);
  assert.deepEqual(wave.order, ['dahuil', 'dahuil', 'dqcyl', 'dahuil', 'dahuil']);
  const spawns = [];
  const result = B.simulate(B.prepare(board), wave.order, {
    ...wave, score: map.scoreMax, baseLevel: map.baseLevel, scoreScale: map.scoreScale,
    spacing: map.spacing, entranceRule: map.entranceRule, difficulty: 1.3,
    onEvent: (event) => { if (event.type === 'spawn') spawns.push(event); },
  });
  const levelSquared = map.baseLevel + map.scoreMax * map.scoreScale;
  const escort = Math.floor((90 + 45 * Math.sqrt(levelSquared) + 10.8 * levelSquared) * .8);
  assert.deepEqual(spawns.map(({ id, hp }) => [id, hp]), wave.order.map((id) => [id, id === 'dqcyl' ? 8000 : escort]));
  assert.deepEqual(spawns.map(({ frame }) => frame), [0, 63, 126, 189, 252]);
  assert.equal(result.leaks, 5);
  assert.equal(result.bossLeaks, 1);

  const report = await S.evaluateBoss(board);
  const lowScore = await S.evaluateBoss({ ...board, scenario: { ...board.scenario, score: 0 } });
  assert.deepEqual(lowScore, report);
  assert.equal(report.score, map.scoreMax);
  const count = S.sampleDefaults.bossSamples;
  assert.equal(report.stats.waves, count);
  assert.equal(report.stats.bossLeaks, count);
  assert.equal(report.stats.leakHP, count * (8000 + 4 * escort));
});

test('关底保留卡西村双 BOSS 编队，并报告坦克尔村的缺失数据', async () => {
  const board = S.loadBoard('m2A');
  const report = await S.evaluateBoss(board);
  assert.deepEqual(report.bosses, ['jkxd', 'jkxd2']);
  assert.deepEqual(report.order, [
    'baozul', 'jkxd', 'feitianl', 'dahuil', 'jkxd2', 'baozul',
    'feitianl', 'feitianl', 'dahuil', 'feitianl', 'feitianl', 'dahuil',
  ]);
  assert.equal(report.stats.bossLeaks, 2 * report.stats.waves);
  const missing = Object.entries(B.maps).flatMap(([mapID, map]) => map.boss
    .filter((id) => !Object.hasOwn(B.wolves, id)).map((id) => [mapID, id]));
  assert.deepEqual(missing, [['m8C', 'rufeil']]);
  const incompleteBoard = S.loadBoard('m8C');
  const incomplete = await S.evaluateBoss(incompleteBoard);
  assert.deepEqual(incomplete.missing, ['rufeil']);
  assert.equal(incomplete.stats, null);
  assert.equal((await S.evaluate(incompleteBoard, S.sampleWaves(B.maps.m8C, 1, 123))).waves, 1);
});

test('卡西村关底点名只切换射程内的塔，逐帧与批量回放一致', () => {
  const board = require('../layouts/卡西村-玩家挂机三塔基准.json');
  const { plan, order, config } = S.prepareBossBattle(board);
  const selectFocus = ({ frame }) => frame === 60 ? 1 : [350, 1600].includes(frame) ? 4 : undefined;
  const watches = [];
  const capture = (event) => {
    if (['focus', 'fire'].includes(event.type)) watches.push(event);
  };
  const expected = B.simulate(plan, order, { ...config, selectFocus, onEvent: capture });
  assert.deepEqual(watches.filter(({ type }) => type === 'focus').slice(0, 2), [
    { frame: 60, type: 'focus', wolf: 1, towers: [] },
    { frame: 350, type: 'focus', wolf: 4, towers: ['E6'] },
  ]);
  const aimed = watches.find(({ type, tower, frame }) => type === 'fire' && tower === 'E6' && frame >= 350);
  assert.equal(aimed.wolf, 4);
  const replay = B.playBattle(plan, order, config);
  let step = replay.next();
  while (!step.done) step = replay.next(selectFocus(step.value));
  assert.deepEqual(step.value, expected);
  let unfocused;
  B.simulate(plan, order, { ...config, onEvent(event) {
    if (event.type === 'fire' && event.tower === 'E6' && event.frame === aimed.frame) unfocused = event;
  } });
  assert.equal(unfocused.wolf, 3);
});

test('卡西村三塔阵复现录像里的 140 点直伤和 42 点毒伤，关底挂机零漏', async () => {
  const board = require('../layouts/卡西村-玩家挂机三塔基准.json');
  const { plan, order, config } = S.prepareBossBattle(board);
  const bossHits = new Map();
  const result = B.simulate(plan, order, { ...config, onEvent(event) {
    if (event.type === 'spawn' && event.boss) {
      assert.equal(event.hp, 20000);
      assert.equal(B.wolves[event.id].defense, 5);
      bossHits.set(event.wolf, []);
    }
    if (event.type === 'damage' && bossHits.get(event.wolf)?.length < 3) {
      bossHits.get(event.wolf).push([event.tower, event.source, event.damage, event.hp]);
    }
  } });
  assert.equal(bossHits.size, 2);
  for (const hits of bossHits.values()) assert.deepEqual(hits, [
    ['E6', 'direct', 140, 19860],
    [undefined, 'poison', 42, 19818],
    ['E6', 'direct', 140, 19678],
  ]);
  assert.equal(result.defeated, 12);
  const { stats } = await S.evaluateBoss(board);
  assert.equal(stats.waves, S.sampleDefaults.bossSamples);
  assert.equal(stats.wins, stats.waves);
});

test('卡西村双入口的预算阵在独立普通波中同时守住两路', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 20000, gems: { lv2: 2, hong1: 1 }, supports: false };
  const result = await S.search(board, caps, .99);
  assert.deepEqual(board.cells, {});
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  const routes = S.canEvaluate(result.board);
  assert.equal(routes.ground.length, 2);
  assert.ok(routes.air.every(Boolean));
  // A separate seed from both search stages. The previous generator passed 48/128.
  const stats = await S.evaluate(result.board, S.sampleWaves(B.maps.m2A, 128, 0x0cb715e1));
  assert.ok(stats.wins >= 105, '通过波数 ' + stats.wins);
});

test('卡西村高预算候选在同一批复测中漏狼更多时保留较便宜的阵', async (t) => {
  const board = S.loadBoard('m2A');
  const cells = Object.fromEntries('D2 D4 G4 E5 J5 C6 E6 E7 F7'.split(' ').map((key) => [key, { type: 'wall' }]));
  for (const [key, type, level, gem] of [
    ['F1', 'xiangqianta', 1, 'lv1'], ['F2', 'xiangqianta', 1, 'lan1'], ['H2', 'sandanta', 1, 'lan2'],
    ['I2', 'xiangqianta', 1, 'lan1'], ['D3', 'paota', 1, 'lan2'], ['F3', 'paota', 45, 'lv2'],
    ['I3', 'shaota', 96, 'lv2'], ['I4', 'xiangqianta', 1, 'lan1'], ['G5', 'xiangqianta', 1, 'hong2'],
    ['H6', 'shaota', 1, 'lv1'],
  ]) cells[key] = { type, level, gem };
  const caps = { silver: 30000, gems: { hong2: 2, lv2: 2, lan2: 2, lv1: 3, lan1: 3 },
    samples: 2048, randomBossSamples: 128, bossSamples: 64 };
  const expensive = { ...board, cells, limits: caps };
  assert.equal(B.budget(cells).total, 29619);
  assert.ok(S.withinBudget(B.budget(cells), caps));
  t.mock.method(globalThis.LayoutSolver, 'search', async () => ({ board: expensive, tested: 1 }));
  const old = await S.evaluateLayout(expensive);
  const result = await S.search(board, caps, .99);
  assert.equal(B.budget(result.board.cells).total, 23738);
  assert.equal(result.retainedReference, '卡西村挂机阵');
  assert.equal(result.review.stats.waves, caps.samples);
  assert.ok(result.review.stats.wins > old.stats.wins);
  assert.ok(result.review.boss.stats.wins >= old.boss.stats.wins);
  assert.ok(result.review.randomBoss.stats.wins >= old.randomBoss.stats.wins);
});

test('卡西村银币低于挂机参考阵造价时，仍可降级复用路线参与搜索', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 },
    samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const result = await S.search({ ...board, limits: caps }, caps, .99);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.ok(result.review.stats.wins >= 511, JSON.stringify(result.review));
  assert.equal(result.review.randomBoss.stats.wins, 128);
  assert.equal(result.review.boss.stats.wins, 64);
  assert.deepEqual(board.cells, {});
});

test('剩余预算精调可组合墙转塔与升级，三类复测不退步', async (t) => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 },
    samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const cells = Object.fromEntries('D2 D3 E5 E6 F1 F7 G4 H6 I4 J1 J5 J7'.split(' ').map(key => [key, { type: 'wall' }]));
  for (const [key, type, level, gem] of [
    ['D4', 'paota', 1, ''], ['D5', 'sandanta', 13, 'hong2'], ['E7', 'paota', 5, ''],
    ['F2', 'sandanta', 14, 'hong2'], ['F3', 'sandanta', 41, 'lv2'], ['G5', 'sandanta', 5, 'lan2'],
    ['H2', 'shaota', 35, 'lan2'], ['I3', 'shaota', 73, 'lv2'],
  ]) cells[key] = { type, level, gem };
  const before = structuredClone(cells);
  const candidate = { ...board, cells, limits: caps };
  const original = await S.evaluateLayout(candidate);
  assert.deepEqual([original.stats.wins, original.randomBoss.stats.wins, original.boss.stats.wins], [507, 128, 64]);
  assert.equal(B.budget(cells).total, 21502);
  t.mock.method(globalThis.LayoutSolver, 'search', async () => ({ board: candidate, tested: 1 }));
  const result = await S.search({ ...board, limits: caps }, caps, .99);
  assert.ok(result.review.stats.wins >= 511, JSON.stringify(result.review));
  assert.equal(result.review.randomBoss.stats.wins, 128);
  assert.equal(result.review.boss.stats.wins, 64);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.deepEqual(S.canEvaluate(result.board), S.canEvaluate(candidate));
  assert.deepEqual(cells, before);
});

test('卡西村挂机阵直接补强后普通波零漏，两类 BOSS 通关数不下降', async () => {
  const { cells, terrain, limits } = require('../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json');
  const caps = { ...limits, silver: 30000, randomBossSamples: 128, bossSamples: 64 };
  const original = structuredClone(cells);
  const board = { ...S.loadBoard('m2A', terrain), cells, limits: caps };
  const before = await S.evaluateLayout(board);
  const result = await S.search({ ...board, searchMode: 'refine' }, caps, .99);
  assert.equal(before.stats.wins, 511);
  assert.equal(result.review.stats.wins, 512);
  assert.deepEqual([result.review.randomBoss.stats.wins, result.review.boss.stats.wins], [128, 64]);
  assert.ok(result.improved >= 1);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.deepEqual(board.cells, original);
  assert.ok(!Object.hasOwn(result.board, 'searchMode'));
});

test('持续搜索到时返回完成复测的强阵，并舍弃复测中的候选', async (t) => {
  const board = require('../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json');
  const caps = { ...board.limits, silver: 30000, samples: 2, randomBossSamples: 1, bossSamples: 1, searchSeconds: 1 };
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify, counters) => {
    counters.rounds = 9;
    time = 900;
    await verify({ ...candidate, cells: {} });
    assert.fail('超时后不应继续复测');
  });
  const source = { ...board, limits: caps, searchMode: 'timed' };
  const result = await S.search(source, caps, .99, () => {
    if (time === 900) time = 1000;
  });
  assert.deepEqual(result.board.cells, board.cells);
  const { rounds, tested, reviewed, seconds, timedOut } = result.timed;
  assert.deepEqual({ rounds, tested, reviewed, seconds, timedOut }, { rounds: 9, tested: 0, reviewed: 1, seconds: 1, timedOut: true });
  assert.equal(result.review.stats.waves, 2);
  assert.equal(result.review.randomBoss.stats.waves, 1);
  assert.equal(result.review.boss.stats.waves, 1);

  time = 0;
  const interrupted = await S.search(source, caps, .99, () => { time = 1000; });
  assert.deepEqual(interrupted.board.cells, board.cells);
  assert.equal(interrupted.review, null);
  assert.equal(interrupted.timed.reviewed, 0);
  assert.equal(interrupted.timed.timedOut, true);
});

test('卡西村四色晶体的候选可完成最终宝石试配', async () => {
  const board = S.loadBoard('m2A');
  const caps = { silver: 23907, gems: { hong2: 77, huang2: 77, lan2: 77, lv2: 77 }, supports: false };
  const { board: found } = await S.search(board, caps, .99);
  const budget = B.budget(found.cells);
  assert.ok(S.withinBudget(budget, caps));
  assert.ok(Object.keys(budget.gems).length >= 2);
  const stats = await S.evaluate(found, S.sampleWaves(B.maps.m2A, 128, 0x0cb715e1));
  assert.ok(stats.wins >= 122, '通过波数 ' + stats.wins);
});

test('呼噜噜村的高预算阵在计入暴走狼狂奔后仍能守住多数独立普通波', async () => {
  const board = S.loadBoard('m2B');
  const caps = { silver: 112114, gems: { hong1: 2, lv2: 1 }, supports: false };
  const result = await S.search(board, caps, .99);
  assert.ok(S.withinBudget(B.budget(result.board.cells), caps));
  assert.ok(S.routeMetrics(result.board)[0].steps > S.routeMetrics(board)[0].steps);
  const stats = await S.evaluate(result.board, S.sampleWaves(B.maps.m2B, 128, 0x0cb715e1));
  // The former floor of 114 assumed these wolves never used Sprint_Z2.
  assert.ok(stats.wins >= 100, '通过波数 ' + stats.wins);
});

test('原版图的攻略种子不能覆盖导入的自定义地形', async () => {
  const terrain = S.parseTerrain('S.E\n###\n...');
  const board = S.loadBoard('m2A', terrain);
  const caps = { silver: 2500, gems: {}, supports: false };
  const first = await S.search(board, caps, .99);
  const repeat = await S.search(board, caps, .99);
  assert.deepEqual(first, repeat);
  assert.deepEqual(first.board.terrain, terrain);
  for (const key of Object.keys(first.board.cells)) assert.ok(B.canBuild(board, ...B.position(key)));
  assert.deepEqual(B.budget(first.board.cells).gems, {});
  assert.ok(S.withinBudget(B.budget(first.board.cells), caps));
  assert.ok(S.canEvaluate(first.board));
});

test('预算为零时仍可从有塔的旧底阵搜索', async () => {
  const board = B.preset();
  const original = structuredClone(board);
  const result = await S.search(board, { silver: 0, gems: {} }, .99);
  assert.deepEqual(result.board.cells, {});
  assert.deepEqual(board, original);
});

test('只有一种新宝石有库存时，求解器也会配给塔且不超预算', async () => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  for (const gem of ['hei5', 'huang5', 'lan5', 'zi5']) {
    const caps = { silver: 16000, gems: { [gem]: 1 } };
    const { board: winner } = await S.search(board, caps, .99);
    const budget = B.budget(winner.cells);
    assert.deepEqual(budget.gems, { [gem]: 1 });
    assert.ok(S.withinBudget(budget, caps), gem);
  }
  assert.deepEqual(board.cells, {});
});

test('镶嵌塔的新宝石参与战斗，冰霜拖慢狼群且闪电跳过免疫狼', () => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  const simulate = (gem, wave) => {
    const cells = { C2: { type: 'xiangqianta', level: 10, gem } };
    const plan = B.prepare({ ...board, cells });
    return B.simulate(plan, wave, { score: 50, difficulty: 1, spacing: 5 });
  };
  const wave = Array(3).fill('xiaohuil');
  const empty = simulate('', wave);
  for (const gem of ['hei5', 'huang5', 'lan5', 'zi5']) {
    assert.ok(simulate(gem, wave).leakHP < empty.leakHP, gem);
  }
  assert.ok(simulate('lan5', wave).frames > empty.frames);
  assert.deepEqual(simulate('zi5', ['gnengl']), simulate('', ['gnengl']));
});

function traceBattle(cells, order, config = {}, adjust = () => {}, terrain = 'S...........E\n.............\n#############') {
  const board = S.loadBoard('m1', S.parseTerrain(terrain));
  const plan = B.prepare({ ...board, cells });
  adjust(plan.roster);
  const events = [];
  const result = B.simulate(plan, order, { baseLevel: 1, score: 0, difficulty: 1.3, spacing: 5,
    ...config, onEvent: (event) => events.push(event) });
  return { result, events };
}

function withCertainSkill(id, kind, run) {
  const wolf = B.wolves[id];
  const original = wolf.events;
  try {
    const skill = original.find((entry) => entry.kind === kind);
    wolf.events = [{ ...skill, chance: 1 }];
    return run();
  } finally {
    wolf.events = original;
  }
}

test('普通狼与巴罗村关底 BOSS 的直伤均从防御除数 1 起算', () => {
  const order = ['dahuil', 'dqcyl'];
  assert.deepEqual(order.map((id) => B.wolves[id].defense), [1, 5]);
  const { events } = traceBattle({ B2: { type: 'shaota', level: 1 } }, order,
    { bossWave: true, spacing: 80 }, ([tower]) => Object.assign(tower, { damage: 100, range: 6 }));
  const hits = events.filter((event) => event.type === 'damage' && event.source === 'direct');
  assert.deepEqual(order.map((_, wolf) => hits.find((event) => event.wolf === wolf)?.damage), [100, 100]);
});

test('随机 BOSS 按配置抽强度与入队位置，单列胜负且保留普通波人口', async () => {
  assert.equal(Object.values(B.maps).filter((map) => map.randomBoss.length).length, 43);
  for (const id of ['m1', 'm2']) assert.deepEqual(S.sampleRandomBossWaves(B.maps[id], 4, 123), []);
  const map = B.maps.m6w4;
  const seed = 123;
  const ordinary = S.sampleWaves(map, 32, seed);
  const waves = S.sampleRandomBossWaves(map, 32, seed);
  assert.deepEqual(waves, S.sampleRandomBossWaves(map, 32, seed));
  assert.ok(new Set(waves.map((wave) => wave.randomBossIndex)).size > 1);
  assert.ok(new Set(waves.map((wave) => wave.difficulty)).size > 1);
  for (const [i, wave] of waves.entries()) {
    const order = [...wave.order];
    const [id] = order.splice(wave.randomBossIndex, 1);
    assert.ok(map.randomBoss.some(([, configured, difficulty]) => id === configured && wave.difficulty === difficulty));
    assert.deepEqual(order, ordinary[i].order);
    assert.equal(wave.entranceRolls.length, wave.order.length);
  }
  const { events, result } = traceBattle({}, ['dahuil', 'ybklr_A'], { randomBossIndex: 1, difficulty: 1.2 });
  const spawns = events.filter((event) => event.type === 'spawn');
  assert.deepEqual(spawns.slice(0, 2).map(({ hp, boss }) => [hp, boss]), [[174, false], [777, true]]);
  assert.equal(result.bossLeaks, 1);
  const report = await S.evaluateRandomBoss(S.loadBoard('m6w4'));
  const count = S.sampleDefaults.randomBossSamples;
  assert.equal(report.stats.waves, count);
  assert.equal(report.stats.bossLeaks, count);
  assert.equal(report.score, map.scoreMax - 1);
});

test('单口和加密波同时缩放血量，所有入口同时出狼时忽略单口选项', () => {
  const terrain = 'S....E\n......\nS....E';
  const config = { spacing: 20, intervalMs: 800, density: 2, soloEntrance: 1, difficulty: 1 };
  const spawns = (entranceRule) => traceBattle({}, ['dahuil', 'dahuil'],
    { ...config, entranceRule }, undefined, terrain).events.filter((event) => event.type === 'spawn');
  assert.deepEqual(spawns(1).map(({ entrance, frame, hp }) => [entrance, frame, hp]), [[1, 0, 103], [1, 10, 103]]);
  assert.deepEqual(spawns(0).map(({ entrance, frame, hp }) => [entrance, frame, hp]), [[0, 0, 122], [1, 0, 122]]);
});

test('忍者狼分身按当前和最大血量分别缩放，分身到期消失且不计击杀或漏狼', () => {
  const { events, result } = withCertainSkill('renzhel', 'divide', () => traceBattle({
    C2: { type: 'shaota', level: 1 },
  }, ['renzhel'], {}, ([tower]) => Object.assign(tower, { flash: true, range: 3, damage: 30, cooldown: 1000 }),
  'S......E\n........\n########'));
  const [parent, ...clones] = events.filter((event) => event.type === 'spawn');
  assert.equal(clones.length, 2);
  assert.ok(clones.every((event) => event.cloneOf === parent.wolf && event.frame === 100));
  const health = events.find((event) => event.type === 'damage' && event.wolf === parent.wolf).hp;
  assert.ok(health < parent.maxHP);
  assert.deepEqual(clones.map(({ hp, maxHP }) => [hp, maxHP]), Array(2).fill([
    Math.floor(health * .35), Math.floor(parent.maxHP * .35),
  ]));
  assert.deepEqual(events.filter((event) => event.type === 'clone-end').map(({ frame }) => frame), [225, 225]);
  assert.equal(result.leaks, 1);
  assert.equal(result.defeated, 0);
});

test('异变科里尔变身恢复新形态的满血，延续随机 BOSS 身份与漏狼计数', () => {
  const { events, result } = withCertainSkill('ybklr_A', 'morph', () => traceBattle({
    B2: { type: 'shaota', level: 1 },
  }, ['ybklr_A'], { randomBossIndex: 0, difficulty: 1.2 }, ([tower]) =>
    Object.assign(tower, { flash: true, damage: 560, cooldown: 1000 })));
  const [original, transformed] = events.filter((event) => event.type === 'spawn');
  assert.equal(original.hp, 777);
  assert.equal(transformed.id, 'ybklr_AX');
  assert.equal(transformed.frame, 150);
  assert.equal(transformed.hp, 648);
  assert.equal(transformed.hp, transformed.maxHP);
  assert.equal(transformed.boss, true);
  assert.equal(result.leaks, 1);
  assert.equal(result.bossLeaks, 1);
  assert.equal(result.defeated, 0);
});

test('嘲讽使范围内普通塔改射施法狼，配置护盾吸收伤害，结束后恢复目标', () => {
  const { events } = withCertainSkill('sdys', 'taunt', () => traceBattle({
    B2: { type: 'shaota', level: 1 },
  }, ['dahuil', 'sdys'], { spacing: 10 }, ([tower]) =>
    Object.assign(tower, { damage: 10, range: 6, cooldown: 5 })));
  const taunt = events.find((event) => event.type === 'cast' && event.skill === 'taunt');
  assert.equal(taunt.frame, 60);
  const fire = events.filter((event) => event.type === 'fire');
  assert.equal(fire.findLast((event) => event.frame < 60).wolf, 0);
  assert.ok(fire.some((event) => event.frame >= 60 && event.frame < 135 && event.wolf === 1));
  assert.equal(fire.find((event) => event.frame >= 135).wolf, 0);
  assert.ok(events.some((event) => event.type === 'damage' && event.wolf === 1
    && event.frame >= 60 && event.frame < 135 && event.damage === 1));
});

test('灵魂治愈转移子弹伤害，施法者倒地后恢复原伤害', () => {
  const healer = B.wolves.jisil_Z;
  const hp = healer.hp_factor;
  try {
    healer.hp_factor = { a: 8, b: 0, c: 0 };
    const { events } = withCertainSkill('jisil_Z', 'links', () => traceBattle({
      B2: { type: 'shaota', level: 1 },
    }, ['dahuil', 'jisil_Z'], { phase: 20, difficulty: 1 }, ([tower]) =>
      Object.assign(tower, { y: .6, damage: 50, range: 6, cooldown: 12, projectileRadius: .75 }),
    'S......E\n........\nS......E'));
    const link = events.find((event) => event.type === 'link');
    assert.deepEqual([link.caster, link.wolf, link.until - link.frame], [1, 0, 1750]);
    const shared = events.find((event) => event.source === 'soul-link');
    assert.deepEqual([shared.wolf, shared.damage, shared.hp], [1, 10, 0]);
    const hits = events.filter((event) => event.type === 'damage' && event.wolf === 0);
    assert.deepEqual(hits.slice(0, 2).map(({ damage }) => damage), [40, 50]);
  } finally {
    healer.hp_factor = hp;
  }
});

test('速降狼从距出口 7 至 9 格的位置空降，100 帧落地后进入地面火力', () => {
  const { events } = traceBattle({ E2: { type: 'shaota', level: 1 } }, ['sujiangl'], {}, ([tower]) =>
    Object.assign(tower, { flash: true, damage: 3, airRate: 0, range: 4, cooldown: 5 }));
  const spawn = events.find((event) => event.type === 'spawn');
  const land = events.find((event) => event.type === 'land');
  assert.ok(12 - spawn.x + spawn.y >= 7 && 12 - spawn.x + spawn.y <= 9);
  assert.deepEqual([spawn.bottom, spawn.airborne, land.frame, land.x, land.y],
    [2, true, 99, spawn.x, spawn.y]);
  assert.ok(events.some((event) => event.type === 'damage'));
  assert.ok(events.every((event) => event.type !== 'damage' || event.frame >= land.frame));
});

test('减速光环使冷却延长，两只同强度雪狼的光环取最强且离开后解除', () => {
  const shots = (order) => traceBattle({ A2: { type: 'shaota', level: 1 } }, order, { spacing: 1 },
    ([tower]) => Object.assign(tower, { flash: true, damage: 1, range: 15, cooldown: 20 }))
    .events.filter((event) => event.type === 'fire').map(({ frame }) => frame);
  const ordinary = shots(['dahuil']);
  const one = shots(['xuel_Z']);
  const two = shots(['xuel_Z', 'xuel_Z']);
  assert.deepEqual(ordinary.slice(0, 3), [0, 20, 40]);
  assert.deepEqual(one.slice(0, 3), [0, 23, 46]);
  assert.deepEqual(two.slice(0, 3), one.slice(0, 3));
  assert.deepEqual(one.slice(-3).map((time, _, times) => time - times[0]), [0, 20, 40]);
});

test('红炮胆怯、毒镶和毒地使用各自的技能参数', () => {
  const poison = B.gemEffects('xiangqianta', 5, 'lv5');
  assert.equal(poison.poison, 1.8);
  assert.equal(poison.poisonTime, 300);
  assert.equal(B.gemEffects('xiangqianta', 5, 'lv5', 60).poison, 3.6);
  const cannon = B.gemEffects('paota', 5, 'hong5');
  assert.equal(cannon.fearChance, .1);
  assert.equal(cannon.airRate, 0);
  assert.equal(B.gemEffects('sandanta', 5, 'lv1').airRate, 2);
  assert.equal(B.gemEffects('paota', 5, 'hei5').arc, -.008);
});

test('较强的两秒毒失效后恢复弱毒，且每秒只扣一次血', () => {
  const { events } = traceBattle({
    B2: { type: 'xiangqianta', level: 1, gem: 'lv1' },
    C2: { type: 'paota', level: 1, gem: 'lv5' },
  }, ['dahuil'], { baseLevel: 18 }, (roster) => {
    // Hold geometry and shot timing constant to isolate the status rules.
    for (const tower of roster) Object.assign(tower, { x: 0, y: 1, flash: true, cooldown: 1000 });
    roster[0].damage = 10;
    roster[1].damage = 40;
  });
  const ticks = events.filter((event) => event.source === 'poison');
  assert.deepEqual(ticks.slice(0, 3).map(({ frame, damage }) => [frame, damage]), [[25, 20], [50, 10], [75, 10]]);
  assert.equal(ticks.at(-1).frame, 275);
});

test('隐身期间普通塔无法攻击，光镶仍可命中', () => {
  const { events } = traceBattle({
    C2: { type: 'xiangqianta', level: 8, gem: 'huang5' }, D2: { type: 'shaota', level: 5, gem: '' },
  }, ['wushil'], { baseLevel: 18 });
  const hide = events.find((event) => event.skill === 'invisible');
  assert.equal(hide.frame, 50);
  const hiddenHits = events.filter((event) => event.type === 'damage' && event.frame >= hide.frame && event.frame < 200);
  assert.ok(hiddenHits.length > 0);
  assert.ok(hiddenHits.every(({ tower }) => tower === 'C2'));
  assert.ok(events.some(({ type, tower, frame }) => type === 'damage' && tower === 'D2' && frame >= 200));
});

test('护士群疗在前摇后同时恢复多只狼，固定种子可重放', () => {
  const run = () => traceBattle({ C2: { type: 'xiangqianta', level: 1, gem: 'huang5' } },
    ['hushil', 'hushil'], {}, ([tower]) => { tower.damage = 30; });
  const trace = run();
  assert.deepEqual(run(), trace);
  const start = trace.events.find((event) => event.type === 'cast-start');
  const heals = trace.events.filter((event) => event.type === 'heal' && event.frame === start.end);
  assert.equal(start.end - start.frame, 25);
  assert.deepEqual(heals.map(({ wolf, recovery }) => [wolf, recovery]), [[0, 19], [1, 19]]);
});

test('前摇中的护士受到眩晕会取消本次群疗', () => {
  const { events } = traceBattle({
    C2: { type: 'xiangqianta', level: 1, gem: 'huang5' }, D2: { type: 'paota', level: 1, gem: 'huang5' },
  }, ['hushil', 'hushil'], {}, ([light, control]) => {
    light.damage = 30;
    // Use guaranteed, short stuns to exercise the interruption independently of cannon aiming.
    Object.assign(control, { airRate: 1, damage: 1, flash: true, stunChance: 1, stunTime: 2, cooldown: 20, range: 7 });
  });
  const interrupted = events.find((start) => start.type === 'cast-start' && events.some((event) =>
    event.type === 'interrupt' && event.wolf === start.wolf && start.frame < event.frame && event.frame < start.end));
  assert.ok(interrupted);
  assert.ok(!events.some(({ type, caster, frame }) => type === 'heal' && caster === interrupted.wolf && frame === interrupted.end));
});

test('乌云封锁期间停止开火，状态到期后恢复', () => {
  const { events } = traceBattle({ C2: { type: 'shaota', level: 1, gem: '' } }, ['weisuol', 'weisuol'], {}, ([tower]) => {
    Object.assign(tower, { x: 1.5, y: .5, range: 8 });
  });
  const cloud = events.find((event) => event.type === 'cloud');
  assert.ok(cloud);
  const shots = events.filter(({ type, tower }) => type === 'fire' && tower === cloud.tower);
  assert.ok(shots.some(({ frame }) => frame < cloud.frame));
  assert.ok(shots.some(({ frame }) => frame >= cloud.until));
  assert.ok(shots.every(({ frame }) => frame < cloud.frame || frame >= cloud.until));
});

test('乌云以塔等级和宝石品质判定门槛，空镶计入平均值而墙不计入', () => {
  const cells = {
    B2: { type: 'paota', level: 1, gem: '' },
    C2: { type: 'xiangqianta', level: 4, gem: 'lv5' },
    D2: { type: 'shaota', level: 95, gem: '' },
    E2: { type: 'wall' },
  };
  const run = (cells) => traceBattle(cells, ['weisuol'], {}, (roster) => {
    assert.deepEqual(roster.map(({ ability }) => ability), [1, 14.4, 95]);
    Object.assign(roster[0], { x: 1, y: .2, cooldown: 1, damage: 500 });
    Object.assign(roster[1], { x: 1, y: .4, cooldown: 1000, damage: 0 });
    Object.assign(roster[2], { x: 1, y: .6, cooldown: 1000, damage: 0 });
    for (const tower of roster) tower.range = 0;
  }).events.find(({ type }) => type === 'cloud');
  assert.equal(run(cells)?.tower, 'D2');
  assert.equal(run({ ...cells, F2: { type: 'xiangqianta', level: 5, gem: '' } })?.tower, 'C2');
});

test('僵尸狼在 8 秒后于原处恢复配置血量，重生次数用完才结算击杀', () => {
  const { events, result } = traceBattle({ C2: { type: 'xiangqianta', level: 1, gem: 'huang5' } }, ['jiangshil'], {}, ([tower]) => {
    Object.assign(tower, { damage: 10000, cooldown: 1, range: 2 });
  });
  const [spawn] = events;
  const death = events.find(({ type }) => type === 'death');
  const revivals = events.filter(({ type }) => type === 'revive');
  assert.deepEqual(revivals.map(({ frame, hp }) => [frame, hp]),
    [[Math.ceil((death.frame + 200) / 5) * 5, Math.floor(spawn.hp * .8)]]);
  assert.ok(events.every(({ type, frame }) => type !== 'damage' || frame <= death.frame || frame >= revivals[0].frame));
  assert.deepEqual([result.defeated, result.pending, result.leaks], [1, 0, 0]);
});

test('搬运狼死后在尸体位置转生，护士沿空中路线继续前进', () => {
  const { events, result } = traceBattle({ B2: { type: 'xiangqianta', level: 1, gem: 'huang5' } }, ['bylX'], {}, ([tower]) => {
    Object.assign(tower, { x: 3.5, y: 0, range: .6, damage: 10000, airRate: 0 });
  }, 'S....^......E\n.............\n#############');
  const death = events.find(({ type }) => type === 'death');
  const nurse = events.find(({ type, id }) => type === 'spawn' && id === 'hushil');
  assert.equal(nurse.frame, Math.ceil((death.frame + 125) / 5) * 5);
  assert.equal(nurse.airborne, true);
  assert.ok(Math.abs(nurse.x - death.x) < 1e-8 && Math.abs(nurse.y - death.y) < 1e-8);
  const leak = events.find(({ type, wolf }) => type === 'leak' && wolf === nurse.wolf);
  assert.ok(leak && leak.frame - nurse.frame < 600);
  assert.deepEqual([result.defeated, result.summoned, result.pending, result.leaks], [1, 0, 0, 1]);
});

test('死亡自爆有延迟，会同时封锁半径内的强塔和弱塔', () => {
  const { events, result } = traceBattle({
    B2: { type: 'xiangqianta', level: 50, gem: 'huang5' }, C2: { type: 'shaota', level: 1 },
    D2: { type: 'shaota', level: 1 },
  }, ['zibaol'], {}, ([killer, weak, distant]) => {
    Object.assign(killer, { x: 1, y: 0, damage: 10000 });
    Object.assign(weak, { x: 1.5, y: 0 });
    Object.assign(distant, { x: 8, y: 0 });
  });
  const death = events.find(({ type }) => type === 'death');
  const burst = events.find(({ type }) => type === 'burst');
  assert.equal(burst.frame, Math.ceil((death.frame + 13) / 5) * 5);
  assert.deepEqual(events.filter(({ type }) => type === 'cloud').map(({ tower, until }) => [tower, until]),
    [['B2', burst.frame + 50], ['C2', burst.frame + 50]]);
  assert.equal(result.defeated, 1);
});

test('弹簧狼按技能数据闪烁，贵族狼召出的飞贼继承等级并使用召唤血量倍率', () => {
  const spring = traceBattle({}, ['tanhuangl']);
  const blinks = spring.events.filter(({ type }) => type === 'blink');
  assert.ok(blinks.length > 0 && blinks[0].frame >= 50);
  assert.equal(blinks[0].distance, 2);
  assert.ok(blinks.every(({ frame }, index) => !index || frame - blinks[index - 1].frame >= 75));
  const { result, events } = traceBattle({}, ['gzl_Z']);
  const finish = events.find(({ type, skill }) => type === 'cast' && skill === 'summon');
  const thief = events.find(({ type, id }) => type === 'spawn' && id === 'feizeil');
  const { a, b, c } = B.wolves.feizeil.hp_factor;
  const { params } = B.wolves.gzl_Z.events.find(({ kind }) => kind === 'summon');
  assert.equal(thief.frame, finish.frame);
  assert.equal(thief.hp, Math.floor((a + b + c) * params[2]));
  assert.ok(thief.airborne && thief.x > 0 && result.summoned > 0);
});

test('闪烁在传送入口前结束，随后由普通移动通过传送阵', () => {
  const blocked = Array(13).fill(20);
  const terrain = JSON.stringify([[31, 10, 41, 20, 20, 20, 20, 42, 10, 10, 10, 10, 32], blocked, blocked]);
  const { events, result } = traceBattle({}, ['tanhuangl'], {}, undefined, terrain);
  const first = events.find(({ type }) => type === 'blink');
  assert.ok(first.x > 1.99 && first.x < 2 && first.distance < 2);
  assert.equal(result.leaks, 1);
  assert.equal(result.pending, 0);
});

test('自适应搜索期间取消会结束任务并保留输入', async () => {
  const board = S.loadBoard('m1');
  const original = structuredClone(board);
  const stop = new DOMException('已停止', 'AbortError');
  let cancelled = false;
  const checkpoint = () => { if (cancelled) throw stop; };
  const progress = (count, stage) => { if (stage === '自适应搜索') cancelled = true; };
  await assert.rejects(S.search(board, { silver: 3000, gems: { hong1: 2 } }, .99, checkpoint, progress),
    (error) => error === stop);
  assert.deepEqual(board, original);
});

test('比丘村已达标的旧阵也会试换哨塔宝石，包括把腾出的红碎片移到空槽', async () => {
  const board = B.preset();
  board.baseline = {};
  board.cells = Object.fromEntries(['B1', 'D2', 'E2', 'B5', 'C5', 'D5'].map((key) => [key, { type: 'wall' }]));
  Object.assign(board.cells, {
    A3: { type: 'shaota', level: 35, gem: 'hong1' },
    B3: { type: 'xiangqianta', level: 1, gem: 'hong1' },
    C3: { type: 'shaota', level: 33, gem: 'lv1' },
    E4: { type: 'shaota', level: 33, gem: '' },
    F4: { type: 'xiangqianta', level: 1, gem: 'hong1' },
  });
  const caps = { silver: 10000, gems: { hong1: 3, lv1: 3 } };
  const original = structuredClone(board);
  const { board: winner } = await S.search(board, caps, .99);
  assert.deepEqual(board, original);
  assert.ok(S.withinBudget(B.budget(winner.cells), caps));
  const [bossBefore, bossAfter] = await Promise.all([S.evaluateBoss(board), S.evaluateBoss(winner)]);
  assert.ok(bossAfter.stats.wins > bossBefore.stats.wins);

  const recycled = [...globalThis.SolverNeighborhoods.gemPolish({ board }, caps)].find(({ cells }) =>
    cells.A3.gem === 'lv1' && cells.C3.gem === 'lv1' && cells.E4.gem === 'hong1');
  assert.ok(recycled);
  assert.ok(S.withinBudget(B.budget(recycled.cells), caps));
  const waves = S.sampleWaves(B.maps.m2, 512, 0x0cb715e1);
  const before = await S.evaluate(board, waves);
  const after = await S.evaluate(recycled, waves);
  assert.ok(after.wins > before.wins || (after.wins === before.wins && after.leakHP < before.leakHP));
});

function guideFixture(map, cells, gems) {
  const terrain = S.parseTerrain('S...............E\n###..#######..###\n#################');
  const board = { ...S.loadBoard(map, terrain), cells };
  const routes = S.canEvaluate(board);
  const caps = { silver: 20000, gems };
  const cost = B.budget(cells).total;
  const evaluation = globalThis.SolverEvaluation.create(board, B.maps[map]);
  const positions = [3, 4, 12, 13].map((x) => [B.cellKey(x, 1), x, 1]);
  const operators = globalThis.SolverNeighborhoods.create({ caps, evaluation, positions,
    next: () => .5, canUseRoutes: (candidate) => candidate.ground.every(Boolean) && candidate.air.every(Boolean) });
  const entry = { board, routes, cost, quick: evaluation.inspect(board, routes) };
  return {
    operators,
    entry,
    evaluation,
    proposals(name) {
      const candidates = operators.find((operator) => operator.name === name).propose(entry, 1);
      assert.ok(candidates.length);
      assert.ok(candidates.every((candidate) => S.withinBudget(B.budget(candidate.cells), caps) && S.canEvaluate(candidate)));
      return candidates;
    },
  };
}

test('冰炮算子可以同时建冰镶和黑炮，并比较几个冰镶等级', () => {
  const fixture = guideFixture('m1', {}, { lan4: 1, hei4: 1 });
  const candidates = fixture.proposals('冰镶与炮塔协同');
  const paired = candidates.find(({ cells }) => Object.values(cells).some((tower) => tower.gem === 'hei4'));
  assert.ok(paired);
  assert.ok(Object.values(paired.cells).some((tower) => tower.gem === 'lan4' && tower.type === 'xiangqianta'));
  assert.ok(candidates.some(({ cells }) => Object.values(cells).some((tower) => tower.gem === 'lan4' && tower.level === 20)));
});

test('补毒优先填远处的覆盖缺口，同样能移动已用完库存的毒塔', () => {
  const cells = { D2: { type: 'shaota', level: 35, gem: 'lv4' } };
  const additional = guideFixture('m1', cells, { lv4: 2 }).proposals('补毒覆盖缺口');
  const [first] = additional;
  assert.ok(first.cells.M2?.gem === 'lv4' || first.cells.N2?.gem === 'lv4');
  const relocated = guideFixture('m1', cells, { lv4: 1 }).proposals('补毒覆盖缺口');
  assert.ok(relocated.every(({ cells }) => !cells.D2 && Object.values(cells).filter(({ gem }) => gem === 'lv4').length === 1));
});

test('防空算子比较黑散、毒散和黄散，纯陆图无需运行防空算子', () => {
  const stock = { hei4: 1, lv4: 1, huang4: 1 };
  for (const map of ['m9B', 'm3']) {
    const candidates = guideFixture(map, {}, stock).proposals('按狼种补防空');
    for (const gem of Object.keys(stock)) {
      assert.ok(candidates.some(({ cells }) => Object.values(cells).some((tower) => tower.type === 'sandanta' && tower.gem === gem)));
    }
  }
  assert.ok(guideFixture('m1', {}, stock).operators.every(({ name }) => name !== '按狼种补防空'));
});

test('塔墙换位保留全部路线、塔等级和资源用量', () => {
  const tower = { type: 'shaota', level: 35, gem: 'lv4' };
  const cells = { D2: tower, N2: { type: 'wall' } };
  const { entry, evaluation } = guideFixture('m1', cells, { lv4: 1 });
  const [candidate] = globalThis.SolverNeighborhoods.wallReassignments(entry, evaluation);
  assert.deepEqual(candidate.cells, { D2: { type: 'wall' }, N2: tower });
  assert.deepEqual(B.budget(candidate.cells), B.budget(cells));
  assert.deepEqual(S.canEvaluate(candidate), entry.routes);
});

// Regression: shared policy uses the ordinary target and independent enabled BOSS goals.
test('统一目标：达标仍优先提高防守，普通目标参与多模式取舍', () => {
  const stats = (wins, waves) => ({ wins, waves, leaks: waves - wins, bossLeaks: 0, pending: 0, leakHP: 0 });
  const entry = (cost, normal, mixed, boss) => ({ cost, modes: [normal, mixed, boss] });
  const cheaper = entry(18000, stats(96, 100), stats(10, 10), stats(10, 10));
  const stronger = entry(29000, stats(99, 100), stats(10, 10), stats(10, 10));
  assert.ok(S.compareCandidates(cheaper, stronger, .95) > 0);
  assert.ok(S.compareCandidates(cheaper, stronger, .99) > 0);
  const tradeoff = entry(20000, stats(100,100), stats(99,100), stats(10,10));
  assert.ok(S.compareCandidates(cheaper, tradeoff, .95) < 0);
  assert.ok(S.compareCandidates(cheaper, tradeoff, .99) > 0);
  assert.ok(S.compareCandidates(cheaper, { ...cheaper, cost: 20000 }, .95) < 0);
  const bossFailure = entry(10000, stats(1000, 1000), stats(0, 2), stats(2, 2));
  assert.ok(S.compareCandidates(bossFailure, stronger, .95) > 0);
  assert.ok(S.compareCandidates(entry(10000, stats(96,100), null, null),
    entry(20000, stats(99,100), null, null), .95) > 0);
});

test('统一合法性：禁用支援建筑、超预算、越界和非法塔等级均拒绝', () => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  const caps = { silver: 10000000, gems: {}, supports: false };
  const routeOK = (routes) => routes.ground.every(Boolean);
  const candidate = (cells) => ({ ...board, cells });
  assert.equal(S.withinBudget(B.budget({ C2: { type: 'denglou' } }), caps), false);
  assert.equal(S.validateCandidate(candidate({ C2: { type: 'denglou' } }), caps, routeOK), null);
  assert.ok(S.validateCandidate(candidate({ C2: { type: 'denglou' } }), { ...caps, supports: true }, routeOK));
  assert.equal(S.validateCandidate(candidate({ C2: { type: 'shaota', level: 999 } }), caps, routeOK), null);
  assert.equal(S.validateCandidate(candidate({ X2: { type: 'wall' } }), caps, routeOK), null);
  assert.equal(S.validateCandidate(candidate({ C2: { type: 'shaota', level: 1 } }), { ...caps, silver: 0 }, routeOK), null);
  assert.equal(S.validateCandidate(candidate({ B1: { type: 'wall' } }), caps, routeOK), null);
  assert.ok(S.validateCandidate(candidate({}), { ...caps, silver: 0 }, routeOK));
});

test('持续搜索超时且原阵超预算时返回空结果而非非法阵', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 0, gems: {}, supports: false, samples: 1, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    assert.equal(await verify(candidate), false); // Guard even if an internal caller submits an illegal layout.
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.equal(result.board, null);
  assert.equal(result.review, null);
  assert.equal(result.timed.reviewed, 0);
  assert.equal(result.timed.timedOut, true);
  assert.equal(B.budget(board.cells).total, B.towers.shaota.price);
});

test('固定搜索拒绝未满足硬约束的候选，即使来自内部求解器', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  const caps = { silver: 0, gems: {}, supports: false, samples: 1, randomBossSamples: 0, bossSamples: 0 };
  t.mock.method(globalThis.LayoutSolver, 'search', async () => ({ board: { ...board, cells: { C2: { type: 'shaota', level: 1 } } }, alternatives: [board], tested: 1 }));
  const result = await S.search(board, caps, .99);
  assert.deepEqual(result.board.cells, {});
  assert.equal(result.review.stats.waves, 1);
});


test('省钱排序仅在各启用波型达标时优先造价，最强防御排序不变', () => {
  const stats = (wins, waves) => ({ wins, waves, pending: 0, leaks: waves - wins, leakHP: 0 });
  const item = (cost, wins, boss = 10) => ({ cost, modes: [stats(wins, 100), stats(boss, 10), null] });
  const cheap = item(23907, 99), strong = item(29579, 100), weak = item(20000, 98), bossFail = item(18000, 100, 9);
  assert.ok(S.compareEconomy(cheap, strong, .99) < 0);
  assert.ok(S.compareCandidates(cheap, strong, .99) > 0);
  assert.ok(S.compareEconomy(weak, cheap, .99) > 0);
  assert.ok(S.compareEconomy(bossFail, cheap, .99) > 0);
  assert.ok(S.compareEconomy(item(100, 97), weak, .99) > 0);
});

test('省钱邻域包含逐级降级、一级冰镶替换且不修改原阵', () => {
  const board = S.loadBoard('m2A');
  board.cells = { F2: { type: 'shaota', level: 49, gem: 'hong2' }, I3: { type: 'shaota', level: 92, gem: 'lv2' }, E6: { type: 'sandanta', level: 51, gem: 'lan2' } };
  const caps = { silver: 30000, gems: { hong2: 2, lv2: 2, lan2: 1 }, supports: false };
  const variants = [...globalThis.SolverNeighborhoods.economyVariants({ board }, caps)];
  assert.ok(variants.some(v => v.cells.I3.level === 91));
  assert.ok(variants.some(v => v.cells.E6.type === 'xiangqianta' && v.cells.E6.level === 1 && v.cells.E6.gem === 'lan2'));
  assert.ok(variants.every(v => B.budget(v.cells).total < B.budget(board.cells).total));
  assert.equal(board.cells.I3.level, 92);
});

test('限时省钱模式接受达标低成本结果且超时不返回未复测候选', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 2, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    assert.equal(rules.economy, true);
    assert.equal(await verify({ ...candidate, cells: {} }), true);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'economy' }, caps, 0);
  assert.deepEqual(result.board.cells, {});
  assert.equal(result.review.stats.waves, 2);
  assert.equal(result.timed.metTarget, true);
  assert.equal(result.timed.timedOut, true);
});


test('统一限时入口为已复测阵容提供失败路线诊断', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { silver: 100, gems: {}, samples: 2, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check) => {
    const routes = S.canEvaluate(candidate);
    const quick = globalThis.SolverEvaluation.create(candidate, B.maps[candidate.scenario.map]).inspect(candidate, routes);
    const focus = await rules.focusCandidate({ board: candidate, routes, quick });
    assert.ok(focus instanceof Map);
    assert.ok(focus.size > 0);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.deepEqual(result.board.cells, board.cells);
  assert.equal(result.review.stats.waves, 2);
});

test('本地页面保留统一搜索入口及两种目标', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.match(html, /id="run"[^>]*>自动优化阵容/);
  assert.match(html, /id="search-objective"/);
  assert.match(html, /value="timed">预算内最强防御/);
  assert.match(html, /value="economy">达标最低成本/);
  assert.doesNotMatch(html, /id="(?:timed-search|economy-search|refine)"/);
});


test('逐级复测复用前缀并与直接完整评估一致', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { ...board.limits, silver: 100, gems: {}, samples: 70, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const expected = await S.evaluateLayout({ ...board, limits: caps });
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (_, __, ___, check) => {
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.deepEqual(result.review, expected);
  assert.equal(result.timed.reviewWaves, caps.samples);
  assert.equal(result.timed.reviewed, 1);
});

test('100% 目标下候选一旦数学上无法超越即提前筛除，不改变达标旧阵', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { ...board.limits, silver: 100, gems: {}, samples: 128, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  let simulations = 0;
  t.mock.method(performance, 'now', () => time);
  // Only the initial reference passes. Every candidate wave fails.
  t.mock.method(B, 'simulate', () => {
    const pass = simulations++ < caps.samples;
    return { leaks: pass ? 0 : 1, pending: 0, leakHP: pass ? 0 : 10, minMargin: 1 };
  });
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    assert.equal(await verify({ ...candidate, cells: {} }), false);
    assert.equal(await verify({ ...candidate, cells: {} }), false); // Cached rejection.
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'economy' }, caps, 1);
  assert.deepEqual(result.board.cells, board.cells);
  assert.equal(result.review.stats.wins, caps.samples);
  assert.equal(result.timed.reviewed, 1);
  assert.equal(result.timed.screened, 1);
  assert.equal(result.timed.heuristicRejected, 0);
  assert.equal(result.timed.reviewWaves, caps.samples + 1);
  assert.equal(simulations, caps.samples + 1);
});


test('全部波次已完成的失败阵仍计入完整复测数', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { ...board.limits, silver: 100, gems: {}, samples: 2, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0;
  let simulations = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', () => {
    const pass = simulations++ < 3; // The challenger fails only its last wave.
    return { leaks: pass ? 0 : 1, pending: 0, leakHP: pass ? 0 : 10, minMargin: 1 };
  });
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    assert.equal(await verify({ ...candidate, cells: {} }), false);
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'economy' }, caps, 1);
  assert.equal(result.timed.reviewed, 2);
  assert.equal(result.timed.screened, 0);
  assert.equal(result.timed.reviewWaves, 4);
  assert.equal(result.review.stats.wins, 2);
});


test('统计筛选每第八个挑战者绕过启发式，仍须完整复测', async (t) => {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n.......#\n########'));
  board.cells = { C2: { type: 'shaota', level: 1 } };
  const caps = { ...board.limits, silver: 100, gems: {}, samples: 512, randomBossSamples: 0, bossSamples: 0, searchSeconds: 1 };
  let time = 0, candidateIndex = 0;
  const waves = S.sampleWaves(B.maps.m1, caps.samples, 0x0cb715e1);
  const indices = new Map(waves.map((wave, index) => [wave.combatSeed, index]));
  assert.equal(indices.size, caps.samples);
  t.mock.method(performance, 'now', () => time);
  t.mock.method(B, 'simulate', (_, __, { combatSeed }) => {
    const i = indices.get(combatSeed);
    assert.notEqual(i, undefined);
    const pass = candidateIndex === 0 ? i < 460 : i >= 64 || i % 2 === 0;
    return { leaks: pass ? 0 : 1, pending: 0, leakHP: pass ? 0 : 10, minMargin: 1 };
  });
  t.mock.method(globalThis.LayoutSolver, 'evolve', async (candidate, _, rules, check, verify) => {
    const layouts = Array.from({ length: 7 }, (_, i) => ({ [String.fromCharCode(65 + i) + '2']: { type: 'wall' } }));
    layouts.push({ A2: { type: 'wall' }, B2: { type: 'wall' } });
    for (const cells of layouts) {
      candidateIndex++;
      assert.equal(await verify({ ...candidate, cells }), candidateIndex === 8);
    }
    time = 1000;
    await check();
  });
  const result = await S.search({ ...board, searchMode: 'timed' }, caps, .99);
  assert.equal(result.timed.heuristicRejected, 7);
  assert.ok(result.timed.reviewWaves >= 1472 && result.timed.reviewWaves <= 1472 + 7 * 8);
  assert.equal(result.timed.reviewed, 2);
  assert.equal(result.review.stats.wins, 480);
});


test('呼噜噜村玩家挂机阵成本、地空路径与功能塔消融基准', async () => {
  const board = structuredClone(require('../layouts/呼噜噜村-玩家挂机阵6w.json'));
  const routes = S.canEvaluate(board);
  assert.equal(B.budget(board.cells).total, 64802);
  assert.ok(S.withinBudget(B.budget(board.cells), board.limits));
  board.limits = { ...board.limits, samples: 32, randomBossSamples: 64, bossSamples: 8 };
  const full = await S.evaluateLayout(board);
  assert.deepEqual([full.stats.wins, full.randomBoss.stats.wins, full.boss.stats.wins], [32, 62, 8]);
  const withoutIce = structuredClone(board);
  for (const key of ['D4', 'D6', 'J4']) withoutIce.cells[key] = { type: 'wall' };
  assert.deepEqual(S.canEvaluate(withoutIce), routes);
  assert.equal(B.budget(withoutIce.cells).total, 64232);
  const reduced = await S.evaluateLayout(withoutIce);
  assert.deepEqual([reduced.stats.wins, reduced.randomBoss.stats.wins, reduced.boss.stats.wins], [32, 53, 8]);
  const withoutYellow = structuredClone(board);
  withoutYellow.cells.D5 = { type: 'wall' };
  assert.deepEqual(S.canEvaluate(withoutYellow), routes);
  const noYellow = await S.evaluateLayout(withoutYellow);
  assert.deepEqual([noYellow.stats.wins, noYellow.randomBoss.stats.wins, noYellow.boss.stats.wins], [0, 0, 0]);
});

test('通用冰控种子为主力分配升级预算，不升级预留一级控制塔', async () => {
  const board = structuredClone(require('../layouts/呼噜噜村-玩家挂机阵6w.json'));
  board.cells = {};
  const caps = board.limits;
  const evaluation = globalThis.SolverEvaluation.create(board, B.maps[board.scenario.map]);
  const positions = [];
  for (let y = 0; y < board.height; y++) for (let x = 0; x < board.width; x++) {
    if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
  }
  const canUseRoutes = (routes) => routes.ground.every(Boolean) && routes.air.every(Boolean);
  let seed = 1;
  const next = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
  const iterator = globalThis.SolverSeeds.generate(board, caps, { positions, next, canUseRoutes, evaluation, topologySeeds: [] });
  try {
    for (let i = 0; i < 2; i++) {
      const { value: candidate, done } = await iterator.next();
      assert.equal(done, false);
      assert.ok(S.withinBudget(B.budget(candidate.cells), caps));
      assert.ok(S.canEvaluate(candidate));
      const towers = Object.values(candidate.cells).filter((cell) => cell.type !== 'wall');
      const control = towers.filter((cell) => cell.gem?.startsWith('lan'));
      assert.equal(control.length, 4);
      assert.ok(control.every((cell) => cell.level === 1));
      assert.equal(towers.filter((cell) => cell.type === 'shaota' && cell.gem === 'zi2').length, 2);
      assert.ok(towers.some((cell) => cell.type === 'xiangqianta' && cell.gem === 'huang2' && cell.level > 1));
    }
  } finally {
    await iterator.return();
  }
});
