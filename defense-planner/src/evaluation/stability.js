(() => {
  'use strict';

  const isCommonJS = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const BattleData = isCommonJS ? require('../data/data.js') : globalThis.BattleData;
  const B = isCommonJS ? require('../simulation/battle.js') : globalThis.Battle;
  const terrainData = isCommonJS ? require('../data/terrain-data.js') : globalThis.TerrainData;
  const LayoutSolver = isCommonJS ? require('../optimizer/solver.js') : globalThis.LayoutSolver;
  const SolverEvaluation = isCommonJS ? require('../optimizer/solver-evaluation.js') : globalThis.SolverEvaluation;
  const SolverNeighborhoods = isCommonJS ? require('../optimizer/solver-neighborhoods.js') : globalThis.SolverNeighborhoods;
  const reviewSeeds = { ordinary: 0x0cb715e1, randomBoss: 0x7efb2dac, boss: 0x9f418f35 };
  const sampleDefaults = { samples: 512, randomBossSamples: 128, bossSamples: 64 };
  const maxSamples = 10000;
  const defaultSearchSeconds = 60;
  const maxSearchSeconds = 3600;
  // The 23,738-silver Kaxi layout also ships as a portable plan in layouts/.
  const kaxiReference = Object.fromEntries([
    ...'F1 J1 D2 D3 G4 E5 J5 H6 F7 E6 I4 J7'.split(' ').map((key) => [key, { type: 'wall' }]),
    ...[
      ['F2', 'sandanta', 15, 'hong2'], ['H2', 'shaota', 37, 'lan2'], ['F3', 'sandanta', 43, 'lv2'],
      ['D4', 'paota', 1, ''], ['G5', 'sandanta', 6, 'hong2'], ['E7', 'paota', 6, ''],
      ['I3', 'shaota', 77, 'lv2'], ['D5', 'sandanta', 14, 'lan2'],
    ].map(([key, type, level, gem]) => [key, { type, level, gem }]),
  ]);
  const knownTiles = new Set([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 31, 32,
    41, 42, 43, 44, 45, 46, 50, 51, 52, 60, 61, 71, 72, 73, 74]);
  const goal = (values) => values.reduce((total, value) => total + value, 0);

  function validateTerrain(input) {
    if (!Array.isArray(input) || input.length < 3 || input.length > 24
        || !Array.isArray(input[0]) || input[0].length < 3 || input[0].length > 24) {
      throw new Error('地形须为 3 至 24 行、3 至 24 列的方格。');
    }
    const width = input[0].length;
    const valid = input.every((row) => Array.isArray(row) && row.length === width
      && row.every((tile) => knownTiles.has(tile)));
    if (!valid) throw new Error('地形各行须等宽，并使用支持的地形编号。');
    const tiles = input.flat();
    if (!tiles.includes(31) || !tiles.includes(32)) throw new Error('地形须包含入口和出口。');
    for (const entry of [41, 43, 45]) {
      if (tiles.includes(entry) && !tiles.includes(entry + 1)) throw new Error('传送入口缺少对应出口。');
    }
    return input.map((row) => [...row]);
  }

  function parseTerrain(text) {
    if (text.trim().startsWith('[')) return validateTerrain(JSON.parse(text));
    const symbols = { '.': 10, '#': 20, S: 31, E: 32, '~': 14, '^': 17 };
    return validateTerrain(text.trim().split(/\r?\n/).map((row) =>
      [...row.replace(/\s/g, '').toUpperCase()].map((symbol) => symbols[symbol])));
  }

  function loadBoard(mapId, customTerrain) {
    if (!Object.hasOwn(B.maps, mapId)) throw new Error('关卡配置无效。');
    const map = B.maps[mapId];
    const rawTerrain = customTerrain ?? terrainData[mapId];
    const terrain = rawTerrain ? validateTerrain(rawTerrain) : null;
    return {
      width: terrain ? terrain[0].length : 6,
      height: terrain ? terrain.length : 6,
      terrain,
      entry: terrain ? null : { cell: 'A1', dir: 'north', length: 2 },
      exit: terrain ? null : { cell: 'F5', dir: 'east', length: 1 },
      cells: {},
      baseline: {},
      scenario: {
        map: mapId, mode: 'single', score: Math.max(0, map.scoreMax - 1),
        difficulty: 1.3, spacing: map.spacing, timingIndex: 0,
        population: map.population, pool: map.wolves.join(' '), wave: map.wolves.join(' '),
      },
    };
  }

  function mapWolfIds(map) {
    const ids = new Set([...map.wolves, ...map.boss, ...map.randomBoss.map(([, id]) => id)]);
    for (const id of ids) {
      const wolf = B.wolves[id];
      for (const child of wolf?.reborn ?? []) ids.add(child);
      for (const { kind, params } of wolf?.events ?? []) {
        if (kind === 'morph' || kind === 'summon') ids.add(params[0]);
      }
    }
    return [...ids].filter((id) => Object.hasOwn(B.wolves, id));
  }

  function mapWarnings(board) {
    const map = B.maps[board.scenario.map];
    const warnings = [];
    if (!board.terrain && board.scenario.map !== 'm2') return ['请先录入该关的地形。'];
    const tiles = board.terrain?.flat() ?? [];
    if (tiles.some((tile) => [50, 51, 52, 61, 71, 72, 73, 74].includes(tile))) {
      warnings.push('弹簧、木箱、传送带按静态地形估算。');
    }
    if ([42, 44, 46].some((tile) => tiles.filter((id) => id === tile).length > 1)) {
      warnings.push('多出口传送阵按首个对应出口估算。');
    }
    const includedWolves = mapWolfIds(map);
    if (includedWolves.some((id) => B.wolves[id].airborne)) warnings.push('空降点按到出口的格数抽样。');
    const skills = includedWolves.filter((id) => B.wolves[id]?.otherSkills.length)
      .map((id) => B.wolves[id].name);
    if (skills.length) warnings.push([...new Set(skills)].join('、') + '包含部分未建模的技能。');
    return warnings;
  }

  function random(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value + 0x6D2B79F5) >>> 0;
      let number = Math.imul(value ^ (value >>> 15), 1 | value);
      number ^= number + Math.imul(number ^ (number >>> 7), 61 | number);
      return ((number ^ (number >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sampleWaves(map, count, seed) {
    const next = random(seed);
    const nextEffect = random(seed ^ 0x1572b941);
    const pool = map.proportions.map(([threshold, id], index) => ({
      id, weight: threshold - (map.proportions[index - 1]?.[0] ?? 0), population: B.wolves[id]?.pop,
    })).filter((wolf) => wolf.weight > 0);
    if (pool.some((wolf) => !Number.isInteger(wolf.population) || wolf.population < 1)) {
      throw new Error('狼池缺少人口或战斗配置。');
    }
    if (!pool.some((wolf) => wolf.population < 99 && wolf.population <= map.population)) {
      throw new Error('这个关卡无可计算的普通狼队。');
    }
    return Array.from({ length: count }, () => {
      let remaining = map.population;
      const order = [];
      while (remaining > 0) {
        const available = pool.filter((wolf) => wolf.population < 99 && wolf.population <= remaining);
        if (!available.length) break;
        let roll = next() * goal(available.map((wolf) => wolf.weight));
        const selected = available.find((wolf) => (roll -= wolf.weight) < 0) ?? available.at(-1);
        order.push(selected.id);
        remaining -= selected.population;
      }
      for (let index = order.length - 1; index > 0; index--) {
        const other = Math.floor(next() * (index + 1));
        [order[index], order[other]] = [order[other], order[index]];
      }
      return { order, entranceRolls: order.map(() => next()), combatSeed: Math.floor(nextEffect() * 4294967296) };
    });
  }

  function describeBossWave(map) {
    const order = map.boss;
    const missing = [...new Set(order.filter((id) => !Object.hasOwn(B.wolves, id)))];
    return { order, missing, score: map.scoreMax, bosses: order.filter((id) => B.wolves[id]?.pop >= 100) };
  }

  function sampleBossWaves(map, count, seed) {
    const { order, missing } = describeBossWave(map);
    if (!order.length || missing.length) return [];
    const next = random(seed);
    return Array.from({ length: count }, () => ({
      order, bossWave: true,
      entranceRolls: map.entranceRule < 0 ? order.map(() => next()) : [],
      combatSeed: Math.floor(next() * 4294967296),
    }));
  }

  function sampleRandomBossWaves(map, count, seed) {
    const list = map.randomBoss;
    if (!list.length || !count) return [];
    const next = random(seed ^ 0x79cc20a1);
    return sampleWaves(map, count, seed).map(({ order, entranceRolls, combatSeed }) => {
      const roll = next();
      const [, id, difficulty] = list.find(([threshold]) => roll < threshold) ?? list.at(-1);
      const randomBossIndex = Math.floor(next() * (order.length + 1));
      order.splice(randomBossIndex, 0, id);
      entranceRolls.splice(randomBossIndex, 0, next());
      return { order, entranceRolls, combatSeed, randomBossIndex, difficulty };
    });
  }

  function routeRequirements(map) {
    const ids = mapWolfIds(map);
    return {
      ground: ids.some((id) => B.wolves[id].movement !== '飞行'),
      air: ids.some((id) => B.wolves[id].movement === '飞行'),
    };
  }

  function hasRoutes(routes, { ground: usesGround, air: usesAir }) {
    return (!usesGround || (routes.ground.length && routes.ground.every(Boolean)))
      && (!usesAir || (routes.air.length && routes.air.every(Boolean)));
  }

  function canEvaluate(board) {
    if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    const routes = B.findRoutes(board);
    if (!hasRoutes(routes, routeRequirements(B.maps[board.scenario.map]))) {
      throw new Error('至少一个入口的地面或飞行路线被堵住。');
    }
    return routes;
  }

  function stats() {
    return { waves: 0, wins: 0, pending: 0, leaks: 0, leakHP: 0, margin: Infinity,
      pendingUnits: 0, pendingBosses: 0, pendingHP: 0, pendingProgress: 0, frameLimitWaves: 0,
      noProgressWaves: 0, extendedWaves: 0, extendedFrames: 0, simulatedFrames: 0, longestBattleFrames: 0 };
  }

  function addResult(result, test) {
    result.waves++;
    if (!test.leaks && !test.pending) {
      result.wins++;
      result.margin = Math.min(result.margin, test.minMargin);
    }
    if (test.pending) result.pending++;
    result.pendingUnits = (result.pendingUnits ?? 0) + (test.pendingUnits ?? test.pending ?? 0);
    result.pendingBosses = (result.pendingBosses ?? 0) + (test.pendingBosses ?? 0);
    result.pendingHP = (result.pendingHP ?? 0) + (test.pendingHP ?? 0);
    result.pendingProgress = (result.pendingProgress ?? 0) + (test.pendingProgress ?? 0);
    result.frameLimitWaves = (result.frameLimitWaves ?? 0) + Number(test.termination === 'frame-limit');
    result.noProgressWaves = (result.noProgressWaves ?? 0) + Number(test.termination === 'no-progress');
    result.extendedWaves = (result.extendedWaves ?? 0) + Number((test.extendedFrames ?? 0) > 0);
    result.extendedFrames = (result.extendedFrames ?? 0) + (test.extendedFrames ?? 0);
    result.simulatedFrames = (result.simulatedFrames ?? 0) + (test.frames ?? 0);
    result.longestBattleFrames = Math.max(result.longestBattleFrames ?? 0, test.frames ?? 0);
    result.leaks += test.leaks;
    result.leakHP += test.leakHP;
    if (test.bossLeaks !== undefined) result.bossLeaks = (result.bossLeaks ?? 0) + test.bossLeaks;
  }

  function confidence({ wins, waves }) {
    const p = wins / waves;
    const z = 1.96;
    const correction = z * z / waves;
    const mid = (p + correction / 2) / (1 + correction);
    const radius = z / (1 + correction) * Math.sqrt((p * (1 - p) + correction / 4) / waves);
    return [Math.max(0, mid - radius), Math.min(1, mid + radius)];
  }

  function waveConfig(board, map) {
    return {
      score: board.scenario.score, difficulty: 1.3, spacing: map.spacing,
      baseLevel: map.baseLevel, scoreScale: map.scoreScale, entranceRule: map.entranceRule, intervalMs: map.intervalMs,
    };
  }

  function replayConfig(config, map, wave) {
    const { entranceRolls, combatSeed, bossWave, randomBossIndex,
      difficulty = config.difficulty, density, soloEntrance } = wave;
    const score = bossWave ? map.scoreMax : randomBossIndex !== undefined
      ? Math.min(config.score, map.scoreMax - 1) : config.score;
    return { ...config, score, entranceRolls, combatSeed, bossWave, randomBossIndex, difficulty, density, soloEntrance };
  }

  // Use the very same sampler, route validation and wave configuration as formal review.
  function prepareTraceReview(board, mode, count, { terminationPolicy = 'adaptive' } = {}) {
    const samplers = { ordinary: sampleWaves, randomBoss: sampleRandomBossWaves, boss: sampleBossWaves };
    if (!Object.hasOwn(samplers, mode)) throw new Error('无效的追踪波型');
    if (!Number.isInteger(count) || count < 1 || count > maxSamples) throw new Error('无效的追踪样本数');
    const map = B.maps[board.scenario.map];
    const plan = B.prepare(board, canEvaluate(board));
    const config = { ...waveConfig(board, map), terminationPolicy };
    const seed = reviewSeeds[mode];
    const waves = samplers[mode](map, count, seed);
    let unavailableReason = null;
    if (!waves.length) {
      if (mode === 'boss') {
        const { missing } = describeBossWave(map);
        unavailableReason = missing.length ? 'missing-boss-data' : 'no-boss-wave';
      } else if (mode === 'randomBoss') unavailableReason = 'no-random-boss';
      else throw new Error('普通波抽样为空。');
    }
    return { plan, seed, unavailableReason, waves: waves.map(wave => ({
      order: [...wave.order], config: replayConfig(config, map, wave),
    })) };
  }

  function prepareEvaluator(board, routes, { terminationPolicy = 'adaptive' } = {}) {
    const map = B.maps[board.scenario.map];
    const plan = B.prepare(board, routes);
    const config = { ...waveConfig(board, map), terminationPolicy };
    return async (waves, checkpoint, result = stats(), onFailure, onResult, replay) => {
      for (const wave of waves) {
        // Earlier priority probes are incorporated in canonical order without
        // rerunning the battle or counting another completed simulation.
        if (replay?.has(wave)) {
          addResult(result, replay.get(wave));
          continue;
        }
        const { order } = wave;
        const simulation = replayConfig(config, map, wave);
        const test = B.simulate(plan, order, simulation);
        addResult(result, test);
        if (onFailure && (test.leaks || test.pending)) onFailure(wave, simulation);
        const wait = checkpoint?.();
        if (wait) await wait;
        onResult?.(wave, test);
      }
      return result;
    };
  }

  async function evaluate(board, waves, checkpoint) {
    return prepareEvaluator(board, canEvaluate(board))(waves, checkpoint);
  }

  async function evaluateBoss(board, checkpoint, count = sampleDefaults.bossSamples) {
    const map = B.maps[board.scenario.map];
    const seed = reviewSeeds.boss;
    const waves = sampleBossWaves(map, count, seed);
    return { ...describeBossWave(map), seed, stats: waves.length ? await evaluate(board, waves, checkpoint) : null };
  }

  function prepareBossBattle(board) {
    const map = B.maps[board.scenario.map];
    const { order, missing, score } = describeBossWave(map);
    if (missing.length) throw new Error('关底缺少狼配置 ' + missing.join('、') + '。');
    const [wave] = sampleBossWaves(map, 1, reviewSeeds.boss);
    if (!wave) throw new Error('这张关卡没有关底名单。');
    const { entranceRolls, combatSeed } = wave;
    return {
      plan: B.prepare(board, canEvaluate(board)), order,
      config: { ...waveConfig(board, map), score, entranceRolls, combatSeed, bossWave: true },
    };
  }

  function describeRandomBoss(board, map, waves) {
    return {
      score: Math.min(board.scenario.score, map.scoreMax - 1),
      seed: reviewSeeds.randomBoss,
      bosses: [...new Set(waves.map(({ order, randomBossIndex }) => order[randomBossIndex]))],
    };
  }

  async function evaluateRandomBoss(board, checkpoint, count = sampleDefaults.randomBossSamples) {
    const map = B.maps[board.scenario.map];
    const waves = sampleRandomBossWaves(map, count, reviewSeeds.randomBoss);
    return { ...describeRandomBoss(board, map, waves), stats: waves.length ? await evaluate(board, waves, checkpoint) : null };
  }

  function prepareReview(board, limits, simulationOptions) {
    const counts = { ...sampleDefaults, ...limits };
    for (const key of Object.keys(sampleDefaults)) {
      if (!Number.isInteger(counts[key]) || counts[key] < (key === 'samples' ? 1 : 0) || counts[key] > maxSamples) {
        throw new Error('波次样本数无效。');
      }
    }
    const map = B.maps[board.scenario.map];
    const ordinary = sampleWaves(map, counts.samples, reviewSeeds.ordinary);
    const mixed = sampleRandomBossWaves(map, counts.randomBossSamples, reviewSeeds.randomBoss);
    const final = sampleBossWaves(map, counts.bossSamples, reviewSeeds.boss);
    const review = async (candidate, onWave, onFailure) => {
      const run = prepareEvaluator(candidate, canEvaluate(candidate), simulationOptions);
      const batch = (label, waves) => waves.length ? run(waves, onWave?.(label, waves.length), undefined,
        onFailure && ((wave, simulation) => onFailure(label, wave, simulation))) : null;
      const stats = await batch('普通波', ordinary);
      const randomBoss = { ...describeRandomBoss(board, map, mixed), stats: await batch('随机 BOSS 混合波', mixed) };
      const boss = { ...describeBossWave(map), seed: reviewSeeds.boss, stats: await batch('关底 BOSS', final) };
      return { seed: reviewSeeds.ordinary.toString(16).padStart(8, '0'), stats, randomBoss, boss };
    };

    // Exact upper bounds use every simulated wave. Statistical screening uses
    // only the original seeded prefixes, never the biased priority-probe sample.
    // Accumulate the report in canonical order (including probe results) so that
    // even floating-point leakHP totals match an ordinary full evaluation.
    let reviewPositions;
    review.progressive = async (candidate, order, checkpoint, onFailure, {
      onWave, onStage, priorityWaves = [], onPriority, orderStage,
    } = {}) => {
      const run = prepareEvaluator(candidate, canEvaluate(candidate), simulationOptions);
      const groups = [ordinary, mixed, final];
      const labels = ['普通波', '随机 BOSS 混合波', '关底 BOSS'];
      const totals = groups.map((waves) => waves.length);
      const partial = groups.map((waves) => waves.length ? stats() : null);
      const actual = totals.map(total => total ? { waves: 0, wins: 0 } : null);
      let remaining = goal(totals);
      const replay = groups.map(() => new Map());
      const remember = index => (wave, simulation) => onFailure?.(labels[index], wave, simulation);
      function observed(index, priority = false) {
        return (wave, test) => {
          if (priority) {
            replay[index].set(wave, test);
            onPriority?.();
          }
          const current = actual[index];
          current.waves++;
          const failed = test.leaks || test.pending;
          if (!failed) current.wins++;
          remaining--;
          // Success never lowers the optimistic upper bound. Preserve complete
          // review accounting even when the final wave fails.
          if (failed && remaining) onWave?.(actual, totals);
        };
      }
      const requested = [...new Set(priorityWaves)];
      if (requested.length) reviewPositions ??= groups.map(waves => new Map(waves.map((wave, index) => [wave, index])));
      for (const limit of [16, 64, 256, 1024, Infinity]) {
        for (const index of orderStage?.(actual, totals) ?? order) {
          const current = partial[index];
          if (!current || current.waves >= Math.min(limit, totals[index])) continue;
          // A tight family must not wait behind probes from a looser family.
          // Probe each family just before its first canonical prefix.
          if (limit === 16 && requested.length) {
            const positions = reviewPositions[index];
            const probes = requested.filter(wave => positions.has(wave))
              .sort((a, b) => positions.get(a) - positions.get(b));
            if (probes.length) await run(probes, checkpoint, stats(), remember(index), observed(index, true));
          }
          await run(groups[index].slice(current.waves, limit), checkpoint, current,
            remember(index), observed(index), replay[index]);
          if (remaining) onStage?.(partial, totals);
        }
      }
      return {
        seed: reviewSeeds.ordinary.toString(16).padStart(8, '0'),
        stats: partial[0],
        randomBoss: { ...describeRandomBoss(board, map, mixed), stats: partial[1] },
        boss: { ...describeBossWave(map), seed: reviewSeeds.boss, stats: partial[2] },
      };
    };
    return review;
  }

  function evaluateLayout(board, onWave, simulationOptions) {
    return prepareReview(board, board.limits, simulationOptions)(board, onWave);
  }

  function withinBudget(budget, caps) {
    return Number.isFinite(budget.total) && budget.total >= 0 && budget.total <= caps.silver
      && (caps.supports !== false || !Object.values(budget.supports ?? {}).some((count) => count > 0))
      && Object.entries(budget.gems)
      .every(([name, count]) => count <= (caps.gems?.[name] ?? 0))
      && Object.entries(budget.supports ?? {}).every(([type, count]) => {
        const support = B.supports[type];
        return support && (support.limit === null || count <= support.limit);
      });
  }

  // All search paths, including references and final results, share this gate.
  function validateCandidate(board, caps, canUseRoutes, resolveRoutes = B.findRoutes) {
    if (!board.cells || typeof board.cells !== 'object' || Array.isArray(board.cells)) return null;
    for (const [key, cell] of Object.entries(board.cells)) {
      if (!/^[A-Z][1-9][0-9]*$/.test(key) || !cell || typeof cell !== 'object') return null;
      const [x, y] = B.position(key);
      if (x < 0 || x >= board.width || y < 0 || y >= board.height || !B.canBuild(board, x, y)) return null;
      if (cell.type === 'wall' || Object.hasOwn(B.supports, cell.type)) continue;
      const tower = B.towers[cell.type];
      if (!B.towerTypes.includes(cell.type) || !Number.isInteger(cell.level) || cell.level < 1 || cell.level > tower.lev_max
          || (cell.gem && !Object.hasOwn(BattleData.gemSkills, cell.gem))) return null;
    }
    const budget = B.budget(board.cells);
    if (!withinBudget(budget, caps)) return null;
    const routes = resolveRoutes(board);
    return routes && canUseRoutes(routes) ? { budget, routes } : null;
  }

  // The user target applies to ordinary waves. Enabled BOSS modes aim for zero leaks.
  // Compare equal sample sets; absent modes are excluded, never counted as successes.
  function defenseObjective(modes, target) {
    const deficits = modes.map((stats, i) => stats?.waves ? Math.max(0, (i === 0 ? target : 1) - stats.wins / stats.waves) : 0);
    return { worst: Math.max(0, ...deficits), total: deficits.reduce((a, b) => a + b, 0) };
  }

  // Both exact training and formal acceptance use the same objective key.
  // The defense mode still requires per-family win non-regression at its
  // acceptance boundary; economy may trade modes under the shared deficits.
  function compareCandidates(a, b, target) {
    const { defenseKey, compareKeys } = LayoutSolver;
    return compareKeys(defenseKey(a.modes, target, a.cost, defenseObjective),
      defenseKey(b.modes, target, b.cost, defenseObjective));
  }

  function compareEconomy(a, b, target) {
    const { defenseKey, compareKeys } = LayoutSolver;
    return compareKeys(defenseKey(a.modes, target, a.cost, defenseObjective, true),
      defenseKey(b.modes, target, b.cost, defenseObjective, true));
  }

  function layoutKey(cells) {
    return JSON.stringify(Object.keys(cells).sort().map((key) => {
      const { type, level, gem } = cells[key];
      return [key, type, level ?? 0, gem || ''];
    }));
  }

  function knownReference(board) {
    return board.scenario.map === 'm2A' && JSON.stringify(board.terrain) === JSON.stringify(terrainData.m2A)
      ? kaxiReference : null;
  }

  function budgetReferences(board, caps, required, known) {
    const references = new Map();
    for (const [source, cells] of [['上次搜索阵', board.searchReference], ['当前阵容', board.cells],
      ['卡西村挂机阵', known], ['底阵', board.baseline]]) {
      if (!cells || !Object.keys(cells).length || !validateCandidate({ ...board, cells }, caps, (routes) => hasRoutes(routes, required))) continue;
      const key = layoutKey(cells);
      if (references.has(key)) continue;
      references.set(key, { source, cells: structuredClone(cells) });
    }
    return references;
  }

  const defenseModes = (review) => [review.stats, review.randomBoss.stats, review.boss.stats].filter(Boolean);

  const reviewModes = (review) => [review.stats, review.randomBoss.stats, review.boss.stats];
  function compareReviewed(a, b, target) {
    return compareCandidates({ cost: a.cost, modes: reviewModes(a.review) }, { cost: b.cost, modes: reviewModes(b.review) }, target);
  }

  function noWinRegression(candidate, incumbent) {
    return reviewModes(incumbent.review).every((before, index) => {
      const after = reviewModes(candidate.review)[index];
      return !before || (after && after.waves === before.waves && after.wins >= before.wins);
    });
  }

  function improvesReviewed(candidate, incumbent, target) {
    return noWinRegression(candidate, incumbent) && compareReviewed(candidate, incumbent, target) < 0;
  }

  function improvesRefinement(candidate, incumbent) {
    const after = defenseModes(candidate);
    const before = defenseModes(incumbent);
    const threat = LayoutSolver.residualThreat;
    const vectors = stats => [stats.wins, ...threat(stats).map(n => -n)];
    for (let metric = 0; metric < 4; metric++) {
      const values = after.map((stats, index) => vectors(stats)[metric] - vectors(before[index])[metric]);
      if (values.some((value) => value < 0)) return false;
      if (values.some((value) => value > 0)) return true;
    }
    return before.every((stats) => stats.wins === stats.waves)
      && Math.min(...after.map((stats) => stats.margin)) > Math.min(...before.map((stats) => stats.margin)) + .01;
  }

  async function focusRoutes(entry, checkpoint) {
    const plan = B.prepare(entry.board, entry.routes);
    const focus = new Map();
    function emphasize(entrance, air) {
      if (!focus.has(entrance)) focus.set(entrance, new Map());
      const weights = focus.get(entrance);
      weights.set(air, (weights.get(air) ?? 0) + 1);
    }
    for (const { wave, simulation } of entry.failures) {
      const spawned = new Map();
      B.simulate(plan, wave.order, { ...simulation, onEvent(event) {
        if (event.type === 'spawn') spawned.set(event.wolf, event);
        if (event.type === 'leak' && spawned.has(event.wolf)) {
          const { entrance, id } = spawned.get(event.wolf);
          emphasize(entrance, B.wolves[id].movement === '飞行');
        }
      } });
      await checkpoint?.();
    }
    if (!focus.size) {
      const index = entry.quick.power.indexOf(Math.min(...entry.quick.power));
      const path = entry.quick.paths[index];
      if (path) emphasize(path.entrance, path.group.air);
    }
    return focus;
  }

  function rememberFailure(failures, label, wave, simulation) {
    if (!failures.has(label)) failures.set(label, []);
    const pool = failures.get(label);
    if (pool.length < 8) pool.push({ wave, simulation });
  }

  // Bounded local beam: single edits, then a second upgrade on promising edits.
  // Screening mixes known failures with separate seeded controls; only complete
  // three-family review may accept a result. Review samples used for diagnosis
  // are no longer independent evidence of generalization.
  async function polishBudget(initial, caps, target, canUseRoutes, review, checkpoint, progress) {
    let best = initial;
    let tested = 0;
    if (!initial.failures.length || initial.cost >= caps.silver
        || !Object.values(initial.board.cells).some(cell => Object.hasOwn(B.towers, cell.type))) {
      return { best, tested };
    }
    const map = B.maps[initial.board.scenario.map];
    const evaluation = SolverEvaluation.create(initial.board, map);
    const variants = SolverNeighborhoods.budgetVariants;
    const control = [
      ...initial.failures.map(({ wave }) => wave),
      ...sampleWaves(map, 16, 0xa644b6c1),
      ...(initial.review.randomBoss.stats ? sampleRandomBossWaves(map, 12, 0xe7dce5c2) : []),
      ...(initial.review.boss.stats ? sampleBossWaves(map, 4, 0xdaded802) : []),
    ];
    const seen = new Set([layoutKey(initial.board.cells)]);
    const screened = [];
    const { compareKeys, residualThreat } = LayoutSolver;
    const rank = (a, b) => b.trial.wins - a.trial.wins
      || compareKeys(residualThreat(a.trial), residualThreat(b.trial)) || a.cost - b.cost;
    async function gather(candidates, limit, waves = control, output = screened, visited = seen) {
      const legal = [];
      for (const board of candidates) {
        await checkpoint?.();
        const key = layoutKey(board.cells);
        if (visited.has(key)) continue;
        const valid = validateCandidate(board, caps, canUseRoutes);
        if (!valid) continue;
        visited.add(key);
        legal.push({ board, routes: valid.routes, cost: valid.budget.total });
      }
      if (legal.length > limit) {
        for (const entry of legal) {
          entry.quick = evaluation.inspect(entry.board, entry.routes).score;
          await checkpoint?.();
        }
        legal.sort((a, b) => b.quick - a.quick || a.cost - b.cost);
      }
      for (const entry of legal.slice(0, limit)) {
        entry.trial = await prepareEvaluator(entry.board, entry.routes)(waves, checkpoint);
        output.push(entry);
        tested++;
        await progress?.(tested, '剩余预算精调');
      }
    }
    await gather(variants(initial, caps), 128);
    const beam = screened.sort(rank).slice(0, 12);
    function* combinations() {
      for (const entry of beam) yield* variants(entry, caps, true);
    }
    await gather(combinations(), 48);

    const impossible = Symbol('精调候选无法改善');
    async function reviewCandidates(entries) {
      for (const entry of entries) {
        const incumbent = reviewModes(best.review);
        const failures = new Map();
        let report;
        try {
          report = await review.progressive(entry.board, [1, 2, 0], checkpoint,
            (label, wave, simulation) => rememberFailure(failures, label, wave, simulation),
            {
              priorityWaves: best.failures.map(({ wave }) => wave),
              orderStage: (partial, totals) => reviewOrder(partial, totals, incumbent, target, false),
              onWave: (partial, totals) => {
                const upper = screeningModes(partial, totals);
                if (incumbent.some((before, i) => before && upper[i].wins < before.wins)
                    || !incumbent.some((before, i) => before && upper[i].wins > before.wins)) throw impossible;
              },
            });
        } catch (error) {
          if (error !== impossible) throw error;
          continue;
        }
        const candidate = { ...entry, review: report, failures: [...failures.values()].flat() };
        if (improvesReviewed(candidate, best, target)) best = candidate;
      }
    }
    await reviewCandidates(screened.sort(rank).slice(0, 12));

    // A maximum-level first edit often spends nearly all remaining silver,
    // starving the second beam expansion. Reserve a separate half-budget
    // beam, even when its partial edits rank below the fully funded singles.
    // Probe only the incumbent's known failures for this bounded proposal
    // stage; shortlist combinations on the original independent controls.
    // Acceptance still requires complete review of all configured families.
    if (best.failures.length) {
      const splitCaps = { ...caps, silver: initial.cost + Math.floor((caps.silver - initial.cost) / 2) };
      const probes = initial.failures.map(({ wave }) => wave);
      const partial = [], combined = [];
      const splitSeen = new Set([layoutKey(initial.board.cells)]);
      await gather(variants(initial, splitCaps), 64, probes, partial, splitSeen);
      const splitBeam = partial.sort(rank).slice(0, 12);
      function* splitCombinations() {
        for (const entry of splitBeam) yield* variants(entry, caps, true);
      }
      await gather(splitCombinations(), 96, probes, combined, splitSeen);
      const shortlisted = combined.sort(rank).slice(0, 12);
      for (const entry of shortlisted) {
        entry.trial = await prepareEvaluator(entry.board, entry.routes)(control, checkpoint);
      }
      await reviewCandidates(shortlisted.sort(rank));
    }
    return { best, tested };
  }

  async function refine(board, caps, canUseRoutes, review, checkpoint, progress) {
    if (!Object.values(board.cells).some((cell) => Object.hasOwn(B.towers, cell.type))) {
      throw new Error('请先建造或载入一个阵容，再迭代补强。');
    }
    const valid = validateCandidate(board, caps, canUseRoutes);
    if (!valid) throw new Error('当前阵容不满足预算、建造或路线约束，请调整后再补强。');
    const { budget } = valid;
    const map = B.maps[board.scenario.map];
    const evaluation = SolverEvaluation.create(board, map);
    const positions = [];
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
      }
    }
    const operators = SolverNeighborhoods.create({
      caps, positions, evaluation, canUseRoutes, checkpoint, next: random(0x78a2eef1), refining: true,
    });
    async function assess(candidate, routes) {
      const failures = new Map();
      const result = await review(candidate, () => checkpoint, (label, wave, simulation) => {
        if (!failures.has(label)) failures.set(label, []);
        const pool = failures.get(label);
        if (pool.length < 8) pool.push({ wave, simulation });
      });
      return { board: candidate, routes, review: result, failures: [...failures.values()].flat() };
    }
    await progress?.(0, '诊断当前阵');
    let best = { ...await assess(board, canEvaluate(board)), cost: budget.total };
    const control = [
      ...sampleWaves(map, 12, 0xa644b6c1),
      ...(best.review.randomBoss.stats ? sampleRandomBossWaves(map, 6, 0xe7dce5c2) : []),
      ...(best.review.boss.stats ? sampleBossWaves(map, 4, 0xdaded802) : []),
    ];
    const initial = best;
    const polished = await polishBudget(initial, caps, 1, canUseRoutes, review, checkpoint, progress);
    best = polished.best;
    let tested = polished.tested;
    let improved = best !== initial ? 1 : 0;
    const { compareKeys, residualThreat } = LayoutSolver;
    const compare = (a, b) => b.wins - a.wins || compareKeys(residualThreat(a), residualThreat(b))
      || (a.margin === b.margin ? 0 : b.margin > a.margin ? 1 : -1);
    for (let round = 1; round <= 3; round++) {
      await progress?.(round, '迭代补强');
      best.quick = evaluation.inspect(best.board, best.routes);
      best.focus = await focusRoutes(best, checkpoint);
      const seen = new Set([layoutKey(best.board.cells)]);
      const cases = [...best.failures.map(({ wave }) => wave), ...control];
      const previous = await prepareEvaluator(best.board, best.routes)(cases, checkpoint);
      const screened = [];
      for (const [index, operator] of operators.entries()) {
        const proposals = [];
        for (const candidate of await operator.propose(best, round)) {
          const key = layoutKey(candidate.cells);
          if (seen.has(key)) continue;
          const valid = validateCandidate(candidate, caps, canUseRoutes);
          if (!valid) continue;
          seen.add(key);
          const { routes } = valid;
          const quick = evaluation.inspect(candidate, routes);
          const priority = quick.paths.reduce((sum, path, lane) => sum
            + quick.power[lane] * (best.focus.get(path.entrance)?.get(path.group.air) ?? 0), quick.score);
          proposals.push({ candidate, routes, priority });
          await checkpoint?.();
        }
        proposals.sort((a, b) => b.priority - a.priority);
        for (const item of proposals.slice(0, index === 0 ? 18 : 5)) {
          const result = await prepareEvaluator(item.candidate, item.routes)(cases, checkpoint);
          tested++;
          screened.push({ ...item, result });
        }
      }
      screened.sort((a, b) => compare(a.result, b.result) || b.priority - a.priority);
      await progress?.(round, '复测补强阵');
      let accepted = false;
      for (const { candidate, routes } of screened.filter(({ result }) => compare(result, previous) <= 0).slice(0, 4)) {
        const alternative = await assess(candidate, routes);
        if (!improvesRefinement(alternative.review, best.review)) continue;
        best = { ...alternative, cost: B.budget(candidate.cells).total };
        improved++;
        accepted = true;
        break;
      }
      if (!accepted) break;
    }
    return { board: best.board, review: best.review, tested, improved };
  }

  // Upper bound on the final sample win count if every unplayed wave succeeds.
  // The optional Wilson bound is a heuristic only; references and periodic
  // exploration bypass it. No statistical estimate is used for final acceptance.
  function screeningModes(partial, totals, statistical = false) {
    return partial.map((item, index) => {
      const total = totals[index];
      if (!item || !total) return null;
      let wins = item.wins + total - item.waves;
      if (statistical && item.waves >= 64 && item.waves < total) {
        const n = item.waves, p = item.wins / n, z = 3;
        const upper = (p + z * z / (2 * n) + z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n);
        wins = Math.min(wins, Math.max(item.wins, Math.ceil(upper * total)));
      }
      return { waves: total, wins };
    });
  }

  function cannotImprove(modes, incumbent, target, economy) {
    if (!economy) return incumbent.some((item, i) => item && modes[i] && modes[i].wins < item.wins);
    const possible = defenseObjective(modes, target);
    const current = defenseObjective(incumbent, target);
    return possible.worst > current.worst + 1e-12
      || (Math.abs(possible.worst - current.worst) <= 1e-12 && possible.total > current.total + 1e-12);
  }

  // Prioritize families with the smallest remaining loss allowance. In economy
  // mode use the incumbent's worst target deficit for ordering only; rejection
  // still uses the shared lexicographic deficit bound.
  function reviewOrder(partial, totals, incumbent, target, economy) {
    const worst = economy && incumbent ? defenseObjective(incumbent, target).worst : 0;
    const slack = i => {
      if (!totals[i]) return Infinity;
      if (!incumbent?.[i]) return totals[i];
      const allowance = economy
        ? totals[i] * (1 - Math.max(0, (i === 0 ? target : 1) - worst))
        : totals[i] - incumbent[i].wins;
      return allowance - (partial[i].waves - partial[i].wins);
    };
    return [1, 2, 0].sort((a, b) => slack(a) - slack(b));
  }

  async function searchTimed(board, caps, target, rules, checkpoint, progress, signal) {
    caps = { ...caps, gems: caps.gems ?? {} };
    const seconds = caps.searchSeconds ?? defaultSearchSeconds;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > maxSearchSeconds) throw new Error('搜索时长无效。');
    if (caps.searchSeed !== undefined && (!Number.isInteger(caps.searchSeed) || caps.searchSeed < 0 || caps.searchSeed > 0xffffffff)) {
      throw new Error('搜索种子须为 0 至 4294967295 的整数。');
    }
    if (caps.alnsStrategy !== undefined && !['legacy', 'adaptive'].includes(caps.alnsStrategy)) throw new Error('ALNS 策略无效。');
    if (caps.alnsCost !== undefined && !['time', 'work'].includes(caps.alnsCost)) throw new Error('ALNS 成本模式无效。');
    if (caps.alnsAblation !== undefined && (!caps.alnsAblation || typeof caps.alnsAblation !== 'object'
        || Array.isArray(caps.alnsAblation) || Object.entries(caps.alnsAblation).some(([key, value]) =>
          !['ucb', 'timeReward', 'dynamicDestroy', 'escape'].includes(key) || typeof value !== 'boolean'))) {
      throw new Error('ALNS 消融配置无效。');
    }
    const started = performance.now();
    const deadline = started + seconds * 1000;
    // Opt-in diagnostics; adaptive scheduling measures its own time independently.
    const profile = caps.profile === true ? {
      searchSeed: null,
      stages: { trainingMs: 0, reviewMs: 0, candidatePrepMs: 0, operatorMs: 0 },
      reviews: { calls: 0, complete: 0, screened: 0, duplicate: 0, invalid: 0, interrupted: 0, improved: 0 },
      reviewScheduling: { priorityWaves: 0, mathematicalRejected: 0, statisticalRejected: 0, costRejected: 0 },
      sources: {}, convergence: [],
    } : null;
    function profileSource(name) {
      if (!profile) return null;
      return profile.sources[name] ??= { calls: 0, generated: 0, legal: 0, trained: 0,
        trainingWaves: 0, trainingMs: 0, operatorMs: 0,
        reviewCalls: 0, completedReviews: 0, reviewWaves: 0, reviewMs: 0, improvements: 0 };
    }
    const expired = Symbol('搜索时间到');
    const counters = { rounds: 0, tested: 0, reviewed: 0,
      screened: 0, heuristicRejected: 0, reviewWaves: 0, trainingWaves: 0 };
    const reviewed = new Set();
    const economy = Boolean(rules.economy);
    const rejected = Symbol('候选不可能超越当前阵');
    const heuristicRejected = Symbol('候选未通过统计筛选');
    let challengers = 0;
    const meets = (entry) => Boolean(entry && !defenseObjective(reviewModes(entry.review), target).worst);
    let best;
    let updateAt = started;

    function check() {
      signal?.throwIfAborted();
      const now = performance.now();
      if (now >= deadline) throw expired;
      const wait = checkpoint?.();
      if (now < updateAt || !progress) return wait;
      updateAt = now + 250;
      return Promise.resolve(wait).then(() => progress(counters.rounds, '持续搜索', {
        ...counters, remaining: Math.ceil((deadline - now) / 1000),
      }));
    }

    const review = prepareReview(board, caps);
    // Per-search, bounded recency pool; only actual failures from this exact
    // seeded review set enter it. No training samples or other searches leak in.
    const recentFailures = new Map();
    function trackFailure(label, wave) {
      if (!recentFailures.has(label)) recentFailures.set(label, new Set());
      const pool = recentFailures.get(label);
      pool.delete(wave);
      pool.add(wave);
      if (pool.size > 8) pool.delete(pool.values().next().value);
    }
    function verify(candidate, reference = false, origin = reference ? '参考阵' : '初始种子') {
      if (!profile) return verifyCandidate(candidate, reference);
      return measureReview(candidate, reference, origin);
    }

    async function measureReview(candidate, reference, origin) {
      const started = performance.now();
      const waves = counters.reviewWaves;
      const previous = best;
      const source = profileSource(origin);
      const trace = { outcome: 'interrupted' };
      profile.reviews.calls++;
      source.reviewCalls++;
      try {
        return await verifyCandidate(candidate, reference, trace);
      } finally {
        const elapsed = performance.now() - started;
        profile.stages.reviewMs += elapsed;
        profile.reviews[trace.outcome]++;
        source.reviewMs += elapsed;
        source.reviewWaves += counters.reviewWaves - waves;
        if (trace.outcome === 'complete') source.completedReviews++;
        if (best !== previous) {
          profile.reviews.improved++;
          source.improvements++;
        }
      }
    }

    async function verifyCandidate(candidate, reference, trace) {
      if (!candidate || !validateCandidate(candidate, caps, rules.canUseRoutes)) {
        if (trace) trace.outcome = 'invalid';
        return false;
      }
      const key = layoutKey(candidate.cells);
      if (reviewed.has(key)) {
        if (trace) trace.outcome = 'duplicate';
        return best?.key === key;
      }
      await check();
      const cost = B.budget(candidate.cells).total;
      if (economy && meets(best) && cost > best.cost) {
        reviewed.add(key);
        counters.screened++;
        if (profile) profile.reviewScheduling.costRejected++;
        if (trace) trace.outcome = 'screened';
        return false;
      }
      const failures = new Map();
      const incumbent = best && reviewModes(best.review);
      // References keep canonical prefixes; challengers probe recent failure
      // cases before extending the same formal sample set.
      const priorityWaves = incumbent && !reference ? [...recentFailures.values()].flatMap(pool => [...pool]) : [];
      const useHeuristic = Boolean(incumbent && !reference && ++challengers % 8 !== 0);
      let report;
      try {
        report = await review.progressive(candidate, [1, 2, 0], () => {
          counters.reviewWaves++;
          return check();
        }, (label, wave, simulation) => {
          rememberFailure(failures, label, wave, simulation);
          trackFailure(label, wave);
        }, {
          priorityWaves,
          onPriority: profile ? () => { profile.reviewScheduling.priorityWaves++; } : undefined,
          orderStage: (partial, totals) => reviewOrder(partial, totals, incumbent, target, economy),
          onWave: incumbent ? (partial, totals) => {
            if (cannotImprove(screeningModes(partial, totals), incumbent, target, economy)) throw rejected;
          } : undefined,
          onStage: useHeuristic ? (partial, totals) => {
            if (cannotImprove(screeningModes(partial, totals, true), incumbent, target, economy)) throw heuristicRejected;
          } : undefined,
        });
      } catch (error) {
        if (error !== rejected && error !== heuristicRejected) throw error;
        reviewed.add(key);
        counters.screened++;
        if (error === heuristicRejected) counters.heuristicRejected++;
        if (profile) profile.reviewScheduling[error === rejected ? 'mathematicalRejected' : 'statisticalRejected']++;
        if (trace) trace.outcome = 'screened';
        return false;
      }
      await check();
      reviewed.add(key);
      counters.reviewed++;
      if (trace) trace.outcome = 'complete';
      const entry = { board: candidate, review: report, cost, key, failures: [...failures.values()].flat() };
      if (!best || (economy ? compareEconomy({ cost, modes: reviewModes(report) }, { cost: best.cost, modes: reviewModes(best.review) }, target) < 0
        : improvesReviewed(entry, best, target))) {
        best = entry;
        if (profile) profile.convergence.push({ elapsedMs: performance.now() - started, rounds: counters.rounds,
          cost, metTarget: meets(best), ...defenseObjective(reviewModes(report), target),
          modes: reviewModes(report).map(mode => mode && { wins: mode.wins, waves: mode.waves }),
          residualRates: LayoutSolver.residualRates(reviewModes(report)) });
      }
      return best === entry;
    }

    // Replay failures only for the accepted incumbent; other parents use their weakest quick-score route.
    const focusCandidate = (entry) => focusRoutes({ ...entry,
      failures: best?.key === layoutKey(entry.board.cells) ? best.failures : [],
    }, check);
    const map = B.maps[board.scenario.map];
    // Freeze training sample counts for the entire run so all training scores
    // remain comparable. Allocate more independent cases to the weakest reference mode.
    const trainingBatches = () => {
      const modes = best && reviewModes(best.review);
      const extra = (i, base) => modes?.[i] ? base + Math.ceil(8 * (1 - modes[i].wins / modes[i].waves)) : base;
      return [
        ...sampleWaves(map, extra(0, 8), 0x3ad3bd23),
        ...((caps.randomBossSamples ?? sampleDefaults.randomBossSamples) ? sampleRandomBossWaves(map, extra(1, 6), 0x75c35efe) : []),
        ...((caps.bossSamples ?? sampleDefaults.bossSamples) ? sampleBossWaves(map, extra(2, 2), 0xda85dbb5) : []),
      ];
    };
    let timedOut = false;
    try {
      // Reference order is saved result, current board, known guide, baseline.
      // Preserve the previous verified result before accepting alternatives.
      for (const { cells } of rules.references) await verify({ ...board, cells }, true);
      const validationBatches = caps.alnsStrategy === 'legacy' ? [] : [
        sampleWaves(map, 6, 0x962aee15),
        (caps.randomBossSamples ?? sampleDefaults.randomBossSamples) ? sampleRandomBossWaves(map, 4, 0x5a77c8a3) : [],
        (caps.bossSamples ?? sampleDefaults.bossSamples) ? sampleBossWaves(map, 2, 0xf4137d91) : [],
      ];
      const verifiedStatus = () => ({ key: best?.key, metTarget: meets(best) });
      await LayoutSolver.evolve(board, caps, { ...rules, waveBatches: trainingBatches(), validationBatches,
        verifiedStatus, focusCandidate, profile, profileSource, started, deadline }, check, verify, counters);
    } catch (error) {
      if (error !== expired) throw error;
      timedOut = true;
    }
    return {
      // An unfinished search is not a verified success. Keep a legal input only;
      // otherwise return no result instead of claiming an over-budget layout.
      board: best?.board ?? (validateCandidate(board, caps, rules.canUseRoutes) ? board : null),
      review: best?.review ?? null, tested: counters.tested,
      timed: { ...counters, seconds: (performance.now() - started) / 1000, timedOut,
        ...(profile ? { profile } : {}),
        ...(economy ? { economy: true, metTarget: meets(best) } : {}) },
    };
  }

  async function search(board, caps, target, checkpoint, progress, signal, remoteSearch) {
    if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    if (remoteSearch) {
      return remoteSearch.search(board, caps, target, checkpoint, progress, signal);
    }
    caps = { ...caps, gems: caps.gems ?? {} };
    const map = B.maps[board.scenario.map];
    if (!Number.isFinite(target) || target < 0 || target > 1) throw new Error('目标稳定率须在 0% 至 100% 之间。');
    const required = routeRequirements(map);
    const canUseRoutes = (routes) => hasRoutes(routes, required);
    const { searchReference, searchMode, ...searchBoard } = board;
    if (searchMode === 'refine') {
      return refine(searchBoard, caps, canUseRoutes, prepareReview(searchBoard, caps), checkpoint, progress);
    }
    const known = knownReference(board);
    const references = budgetReferences(board, caps, required, known);
    const referenceSeed = known && !withinBudget(B.budget(known), caps) ? known : null;
    const rules = {
      canUseRoutes, withinBudget, validateCandidate, compareCandidates, defenseObjective, target, sampleWaves, sampleBossWaves,
      sampleRandomBossWaves, prepareEvaluator, random, layoutKey, references: [...references.values()], referenceSeed,
    };
    if (searchMode === 'timed' || searchMode === 'economy') {
      const economy = searchMode === 'economy';
      return searchTimed(searchBoard, caps, target, { ...rules, economy,
        compareCandidates: economy ? compareEconomy : compareCandidates }, checkpoint, progress, signal);
    }
    const review = prepareReview(searchBoard, caps);
    const found = await LayoutSolver.search(searchBoard, caps, target, rules, checkpoint, progress);
    const candidates = new Map(references);
    for (const candidate of [found.board, ...(found.alternatives ?? [])]) {
      if (!candidate || !validateCandidate({ ...searchBoard, cells: candidate.cells }, caps, canUseRoutes)) continue;
      const key = layoutKey(candidate.cells);
      if (!candidates.has(key)) candidates.set(key, { cells: candidate.cells });
    }
    let bestReference;
    const alternatives = [];
    for (const { source, cells } of candidates.values()) {
      await progress?.(found.tested, source ? '复测保底阵' : '复测搜索阵');
      const candidate = { ...searchBoard, cells };
      if (!validateCandidate(candidate, caps, canUseRoutes)) continue;
      const failures = new Map();
      const report = await review(candidate, () => checkpoint,
        (label, wave, simulation) => rememberFailure(failures, label, wave, simulation));
      const result = { board: candidate, review: report, failures: [...failures.values()].flat(),
        source, cost: B.budget(cells).total };
      if (source) {
        if (!bestReference || improvesReviewed(result, bestReference, target)) bestReference = result;
      } else alternatives.push(result);
    }
    const eligible = bestReference
      ? [bestReference, ...alternatives.filter((entry) => noWinRegression(entry, bestReference))] : alternatives;
    const initial = eligible.sort((a, b) => compareReviewed(a, b, target))[0];
    if (!initial) throw new Error('预算内没有通过合法性检查的候选阵容。');
    // Keep the protected-reference retention contract in fixed search. Explicit
    // refinement or timed defense search can still improve a retained reference.
    const { best, tested } = initial.source ? { best: initial, tested: 0 }
      : await polishBudget(initial, caps, target, canUseRoutes, review, checkpoint,
        (count, stage) => progress?.(found.tested + count, stage));
    return { board: best.board, tested: found.tested + tested, review: best.review, searchStats: found.searchStats,
      retainedReference: best.source ?? null };
  }

  const api = {
    terrainData, validateTerrain, parseTerrain, loadBoard, mapWarnings, canEvaluate, prepareBossBattle, prepareTraceReview,
    sampleWaves, sampleBossWaves, sampleRandomBossWaves, evaluate, evaluateBoss, evaluateRandomBoss, evaluateLayout,
    confidence, search, withinBudget, validateCandidate, compareCandidates, compareEconomy, sampleDefaults, maxSamples, defaultSearchSeconds, maxSearchSeconds,
    routeMetrics: SolverEvaluation.routeMetrics,
  };
  if (isCommonJS) module.exports = api;
  globalThis.Stability = api;
})();
