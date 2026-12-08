(() => {
  'use strict';

  if (typeof module !== 'undefined' && module.exports) {
    require('./solver-topology.js');
    require('./solver-evaluation.js');
    require('./solver-seeds.js');
    require('./solver-neighborhoods.js');
    require('./solver.js');
  }

  const B = globalThis.Battle;
  const terrainData = globalThis.TerrainData;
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
    if (mapId === 'm2' && !customTerrain) return B.preset();
    const map = B.maps[mapId];
    const terrain = customTerrain ?? terrainData[mapId];
    const board = B.preset();
    if (terrain) {
      board.terrain = validateTerrain(terrain);
      board.width = terrain[0].length;
      board.height = terrain.length;
    }
    board.cells = {};
    board.baseline = {};
    Object.assign(board.scenario, {
      map: mapId, score: Math.max(0, map.scoreMax - 1), difficulty: 1.3, spacing: map.spacing,
      population: map.population, pool: map.wolves.join(' '), wave: map.wolves.join(' '),
    });
    return board;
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
    const includedWolves = [...new Set([...map.wolves, ...map.boss])];
    if (includedWolves.some((id) => B.wolves[id]?.movement === '空降')) warnings.push('空降狼按落地后的路线估算。');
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

  function hasRoutes(routes, map) {
    const usesGround = map.wolves.some((id) => B.wolves[id]?.movement !== '飞行');
    const usesAir = map.wolves.some((id) => B.wolves[id]?.movement === '飞行');
    return (!usesGround || (routes.ground.length && routes.ground.every(Boolean)))
      && (!usesAir || (routes.air.length && routes.air.every(Boolean)));
  }

  function canEvaluate(board) {
    if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    const routes = B.findRoutes(board);
    if (!hasRoutes(routes, B.maps[board.scenario.map])) throw new Error('至少一个入口的地面或飞行路线被堵住。');
    return routes;
  }

  function stats() {
    return { waves: 0, wins: 0, pending: 0, leaks: 0, leakHP: 0, margin: Infinity };
  }

  function addResult(result, test) {
    result.waves++;
    if (!test.leaks && !test.pending) {
      result.wins++;
      result.margin = Math.min(result.margin, test.minMargin);
    }
    if (test.pending) result.pending++;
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

  function prepareEvaluator(board, routes) {
    const map = B.maps[board.scenario.map];
    const plan = B.prepare(board, routes);
    const config = {
      score: board.scenario.score, difficulty: 1.3, spacing: map.spacing,
      baseLevel: map.baseLevel, scoreScale: map.scoreScale, entranceRule: map.entranceRule,
    };
    return async (waves, checkpoint, result = stats()) => {
      for (const { order, entranceRolls, combatSeed, bossWave } of waves) {
        const score = bossWave ? map.scoreMax : config.score;
        const test = B.simulate(plan, order, { ...config, score, entranceRolls, combatSeed, bossWave });
        addResult(result, test);
        const wait = checkpoint?.();
        if (wait) await wait;
      }
      return result;
    };
  }

  async function evaluate(board, waves, checkpoint) {
    return prepareEvaluator(board, canEvaluate(board))(waves, checkpoint);
  }

  async function evaluateBoss(board, checkpoint) {
    const map = B.maps[board.scenario.map];
    const seed = 0x9f418f35;
    const waves = sampleBossWaves(map, 16, seed);
    return { ...describeBossWave(map), seed, stats: waves.length ? await evaluate(board, waves, checkpoint) : null };
  }

  function withinBudget(budget, caps) {
    return budget.total <= caps.silver && Object.entries(budget.gems)
      .every(([name, count]) => count <= (caps.gems?.[name] ?? 0))
      && Object.entries(budget.supports ?? {}).every(([type, count]) => {
        const support = B.supports[type];
        return support && (support.limit === null || count <= support.limit);
      });
  }

  async function search(board, caps, target, checkpoint, progress, signal) {
    if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    if (globalThis.RemoteLayoutSearch) {
      return globalThis.RemoteLayoutSearch.search(board, caps, target, checkpoint, progress, signal);
    }
    const map = B.maps[board.scenario.map];
    return globalThis.LayoutSolver.search(board, caps, target, {
      canUseRoutes: (routes) => hasRoutes(routes, map), withinBudget, sampleWaves, sampleBossWaves, prepareEvaluator, random,
    }, checkpoint, progress);
  }

  globalThis.Stability = {
    terrainData, validateTerrain, parseTerrain, loadBoard, mapWarnings, canEvaluate,
    sampleWaves, sampleBossWaves, evaluate, evaluateBoss, confidence, search, withinBudget,
    routeMetrics: globalThis.SolverEvaluation.routeMetrics,
  };
})();
