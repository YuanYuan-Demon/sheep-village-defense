(() => {
  'use strict';

  const B = globalThis.Battle;
  const { runAlns } = typeof module !== 'undefined' && module.exports
    ? require('./alns-bridge.cjs')
    : globalThis.BrowserAlns;

  const passed = (stats) => stats.wins / stats.waves;
  const margin = (stats) => stats.wins ? stats.margin : 0;

  function compareDefense(a, b) {
    return passed(b) - passed(a) || a.pending - b.pending || a.leaks - b.leaks
      || a.leakHP - b.leakHP || (margin(a) < margin(b) ? 1 : margin(a) > margin(b) ? -1 : 0);
  }

  function compare(a, b, target, stage) {
    const left = a[stage];
    const right = b[stage];
    const leftMeets = passed(left) >= target;
    const rightMeets = passed(right) >= target;
    const bossOrder = a.boss && b.boss ? passed(b.boss) - passed(a.boss) : 0;
    const randomBossOrder = a.randomBoss && b.randomBoss
      ? passed(b.randomBoss) - passed(a.randomBoss) || a.randomBoss.bossLeaks - b.randomBoss.bossLeaks : 0;
    return Number(rightMeets) - Number(leftMeets)
      || (leftMeets && rightMeets ? bossOrder : 0)
      || (leftMeets ? a.cost - b.cost : 0)
      || compareDefense(left, right) || bossOrder || randomBossOrder || a.cost - b.cost;
  }

  function objectiveValue(entry, target, silver, prioritizeDefense) {
    const { cost, training } = entry;
    const rate = passed(training);
    const investment = cost / Math.max(1, silver);
    const pressure = 1.6 * (1 - rate) + .2 * training.pending / training.waves
      + .09 * Math.log1p(training.leaks / training.waves) + .02 * Math.log1p(training.leakHP / training.waves)
      - .025 * Math.tanh(margin(training) / 4);
    if (prioritizeDefense) return pressure + .004 * investment;
    if (rate >= target) return .55 * investment + .05 * pressure;
    return .64 + pressure;
  }

  function diverse(entries, limit) {
    const kept = [];
    const counts = new Map();
    for (const entry of entries) {
      const structure = Object.entries(entry.board.cells).map(([key, { type }]) => `${key}:${type}`).join(',');
      const count = counts.get(structure) ?? 0;
      if (count >= 2) continue;
      counts.set(structure, count + 1);
      kept.push(entry);
      if (kept.length === limit) break;
    }
    return kept;
  }

  function reuse(cells, caps) {
    const budget = B.budget(cells);
    const reduced = {};
    const gems = { ...caps.gems };
    const silver = Math.max(0, caps.silver - Object.values(cells)
      .reduce((total, cell) => total + (cell.type === 'wall' ? B.wallCost : 0), 0));
    const ratio = Math.min(1, silver / Math.max(1, budget.total));
    for (const [key, cell] of Object.entries(cells)) {
      if (cell.type === 'wall') {
        reduced[key] = cell;
      } else if (B.towers[cell.type]) {
        const gem = gems[cell.gem] > 0 ? cell.gem : '';
        if (cell.type === 'xiangqianta' && !gem) {
          reduced[key] = { type: 'wall' };
          continue;
        }
        if (gem) gems[gem]--;
        reduced[key] = { ...cell, gem, level: Math.max(1, Math.floor(cell.level * Math.sqrt(ratio))) };
      }
    }
    return reduced;
  }

  function buildablePositions(board) {
    const positions = [];
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
      }
    }
    return positions;
  }

  async function search(board, caps, target, rules, checkpoint, progress) {
    const { canUseRoutes, withinBudget, sampleWaves, sampleBossWaves, sampleRandomBossWaves,
      prepareEvaluator, random, layoutKey, references, referenceSeed } = rules;
    board = structuredClone(board);
    const map = B.maps[board.scenario.map];
    caps = { ...caps, gems: caps.gems ?? {} };
    const next = random(0x12f91357);
    const evaluation = globalThis.SolverEvaluation.create(board, map);
    const neighborhoods = globalThis.SolverNeighborhoods;
    const positions = buildablePositions(board);
    const allowed = new Set(positions.map(([key]) => key));
    const training = sampleWaves(map, 32, 0x16a7e01);
    const validation = sampleWaves(map, 160, 0xb419d03);
    const confirmation = sampleWaves(map, 160, 0x821fa473);
    const bossConfirmation = sampleBossWaves(map, 8, 0x2b519b3f);
    const randomBossConfirmation = sampleRandomBossWaves(map, 8, 0x15a23b77);
    const entries = new Map();
    const routeCache = new Map();
    const screened = [];
    const objective = (stage) => (a, b) => compare(a, b, target, stage);
    const strength = (stage) => (a, b) => compareDefense(a[stage], b[stage]) || a.cost - b.cost;
    const step = async () => {
      const wait = checkpoint?.();
      if (wait) await wait;
    };

    // A layout signature includes resource choices, while the route signature only
    // depends on occupied cells. Both are local to the fixed map and scenario.
    function register(candidate) {
      const keys = Object.keys(candidate.cells).sort();
      const signature = layoutKey(candidate.cells);
      if (entries.has(signature)) return entries.get(signature);
      if (keys.some((key) => !allowed.has(key))) return null;
      const cells = Object.fromEntries(keys.map((key) => [key, candidate.cells[key]]));
      const budget = B.budget(cells);
      if (!withinBudget(budget, caps)) return null;
      const layout = { ...board, cells };
      const occupancy = keys.join(',');
      if (!routeCache.has(occupancy)) {
        const routes = B.findRoutes(layout);
        routeCache.set(occupancy, canUseRoutes(routes) ? routes : null);
        if (routeCache.size > 192) routeCache.delete(routeCache.keys().next().value);
      }
      const routes = routeCache.get(occupancy);
      if (!routes) return null;
      const entry = { board: layout, routes, cost: budget.total, signature };
      entries.set(signature, entry);
      return entry;
    }

    function inspect(entry) {
      entry.quick ??= evaluation.inspect(entry.board, entry.routes);
      return entry.quick;
    }

    let tested = 0;
    async function simulate(entry, stage, waves, label, prior) {
      const run = prepareEvaluator(entry.board, entry.routes);
      entry[stage] = await run(waves, checkpoint, prior);
      if (!entry.tested) {
        entry.tested = true;
        tested++;
        await progress?.(tested, label);
      }
    }

    async function screen(entry, label) {
      if (entry && !entry.training) {
        await simulate(entry, 'training', training.slice(0, 12), label);
        entry.id = screened.length;
        screened.push(entry);
      }
      return entry;
    }

    const empty = register({ ...board, cells: {} });
    if (!empty) throw new Error('预算内没有路线可用的候选布局。');
    await screen(empty, '初始阵型');
    if (!positions.length || caps.silver < B.wallCost || target === 0) return { board: empty.board, tested };

    const original = await screen(register(board), '初始阵型');
    const protectedEntries = new Set();
    for (const { cells } of references) {
      const entry = await screen(register({ ...board, cells }), '初始阵型');
      if (entry) protectedEntries.add(entry);
    }
    for (const cells of [board.cells, board.baseline ?? {}]) {
      await screen(register({ ...board, cells }), '初始阵型');
      if (Object.keys(cells).length) await screen(register({ ...board, cells: reuse(cells, caps) }), '初始阵型');
    }
    const resizedReference = referenceSeed
      ? await screen(register({ ...board, cells: reuse(referenceSeed, caps) }), '初始阵型') : null;
    const wallLimit = Math.min(15, Math.floor(caps.silver * .17 / B.wallCost));
    const topologySeeds = [empty];
    if (wallLimit) {
      const cuts = await globalThis.SolverTopology.cuts(empty.board, wallLimit, next, canUseRoutes, checkpoint);
      if (wallLimit >= 5) {
        const corridors = await globalThis.SolverTopology.corridorSeeds(empty.board, Math.min(10, wallLimit),
          canUseRoutes, checkpoint);
        for (const { cells } of corridors.slice(0, 2)) topologySeeds.push(register({ ...board, cells }));
      }
      for (const cut of cuts.slice(0, 7)) {
        const cells = Object.fromEntries(cut.map((key) => [key, { type: 'wall' }]));
        const seed = register({ ...board, cells });
        if (seed) topologySeeds.push(seed);
      }
    }
    const context = { caps, next, checkpoint, positions, evaluation, canUseRoutes,
      topologySeeds: [...new Set(topologySeeds)].filter(Boolean).map((seed) => ({ cells: seed.board.cells, routes: seed.routes })) };
    for await (const candidate of globalThis.SolverSeeds.generate(board, caps, context)) {
      await screen(register(candidate), '初始阵型');
      await step();
    }

    const operators = neighborhoods.create(context);
    const byObjective = objective('training');
    const byDefense = strength('training');
    const initialByDefense = diverse([...screened].sort(byDefense), 4);
    const initialByCost = [...screened].sort(byObjective)[0];
    const iterations = 36 + Math.min(14, Math.floor(positions.length / 8));
    const state = (entry, prioritizeDefense) => ({
      id: entry.id, value: objectiveValue(entry, target, caps.silver, prioritizeDefense),
    });
    const starts = [initialByCost, initialByDefense[0]];
    const protectedStart = [...protectedEntries].sort(byDefense)[0];
    if (protectedStart && !starts.includes(protectedStart)) starts.push(protectedStart);
    const runs = starts.map((entry, index) => ({
      ...state(entry, index > 0), iterations: index < 2 ? iterations : 20,
    }));
    const searchStats = { initialLayouts: screened.length,
      startingRoutes: new Set(starts.map((entry) => JSON.stringify(entry.routes.ground))).size,
      iterations: runs.reduce((count, run) => count + run.iterations, 0) };
    await runAlns({
      operators: operators.map(({ name }) => name),
      runs,
      seed: 0x5c3de452,
    }, async ({ operator, id, run, iteration }) => {
      const current = screened[id];
      const prioritizeDefense = run > 0;
      inspect(current);
      const options = await operators[operator].propose(current, iteration);
      const offers = [...new Set(options.map(register).filter((entry) => entry && entry !== current))];
      const scores = new Map();
      for (const entry of offers) {
        scores.set(entry, inspect(entry).score
          - (!prioritizeDefense && passed(current.training) >= target ? .14 * entry.cost / Math.max(1, caps.silver) : 0));
        await step();
      }
      offers.sort((a, b) => scores.get(b) - scores.get(a));
      const fresh = offers.filter((entry) => !entry.training);
      const choices = new Set([offers[0], fresh[0], iteration % 3 === 0 ? fresh[Math.floor(next() * fresh.length)] : null]);
      let preferred = null;
      for (const entry of choices) {
        if (!entry) continue;
        await screen(entry, '自适应搜索');
        const offer = state(entry, prioritizeDefense);
        if (!preferred || offer.value < preferred.value) preferred = offer;
      }
      for (const entry of offers) {
        if (!entry.training) entries.delete(entry.signature);
      }
      await step();
      return preferred ?? state(current, prioritizeDefense);
    }, checkpoint);

    // Promote both inexpensive contenders and robust defenses. The narrow L2
    // differences are easy to overfit, so only independent L3 waves pick the winner.
    const cheapest = [...screened].sort(byObjective);
    const robust = [...screened].sort(byDefense);
    const bySpecialty = (test) => robust.filter(({ board: { cells } }) => Object.values(cells).some(test)).slice(0, 2);
    const promoted = new Set([original, ...protectedEntries, ...diverse(cheapest, 12), ...diverse(robust, 12), ...initialByDefense,
      ...bySpecialty((cell) => B.supports[cell.type]), ...bySpecialty((cell) => B.towers[cell.type]?.pierceHits)]);
    for (const entry of cheapest.slice(0, 4)) {
      if (passed(entry.training) < target) break;
      for (const candidate of neighborhoods.economies(entry)) {
        const reduced = await screen(register(candidate), '调低造价');
        if (reduced && passed(reduced.training) >= target) promoted.add(reduced);
      }
    }
    promoted.delete(null);
    for (const entry of promoted) {
      await simulate(entry, 'promotion', training.slice(12), '复核', { ...entry.training });
    }
    const contenders = [...promoted];
    const byPromotion = objective('promotion');
    const finalists = new Set([original, ...protectedEntries, ...diverse([...contenders].sort(byPromotion), 8),
      ...diverse(contenders.sort(strength('promotion')), 6), ...initialByDefense.slice(0, 2)]);
    finalists.delete(null);
    await progress?.(tested, '复核');
    for (const entry of finalists) await simulate(entry, 'validation', validation, '复核');
    const byValidation = objective('validation');
    const ranked = [...finalists].sort(byValidation);
    let winner = ranked[0];

    async function validateVariant(candidate, label) {
      const entry = register(candidate);
      if (!entry) return;
      if (!entry.validation) await simulate(entry, 'validation', validation, label);
      if (byValidation(entry, winner) < 0) winner = entry;
    }

    for (const base of new Set([winner, original && original.cost <= winner.cost ? original : null])) {
      if (!base) continue;
      inspect(base);
      for (const candidate of neighborhoods.gemPolish(base, caps)) await validateVariant(candidate, '试配宝石');
    }

    // A strong topology can have an unlucky initial assignment. Test inexpensive
    // pair swaps on several finalists before choosing the superior layout.
    for (const base of new Set([...diverse(ranked, 3), ...initialByDefense.slice(0, 4)])) {
      let swaps = 0;
      for (const candidate of neighborhoods.gemSwaps(base)) {
        await validateVariant(candidate, '试配宝石');
        if (++swaps >= 4) break;
      }
    }

    if (passed(winner.validation) < target) {
      const variants = [];
      inspect(winner);
      for (const candidate of neighborhoods.wallReassignments(winner, evaluation)) {
        const entry = await screen(register(candidate), '试调塔位');
        if (entry) variants.push(entry);
        await step();
      }
      for (const entry of variants.sort(byDefense).slice(0, 4)) {
        await validateVariant(entry.board, '试调塔位');
      }
    }

    const verified = [...entries.values()].filter((entry) => entry.validation).sort(byValidation);
    const lastRound = new Set([winner, ...protectedEntries, ...verified.slice(0, 3), ...diverse(verified, 6),
      ...diverse([...verified].sort(strength('validation')), 3)]);
    await progress?.(tested, '复核');
    for (const entry of lastRound) {
      await simulate(entry, 'confirmation', confirmation, '复核', { ...entry.validation });
      if (bossConfirmation.length) await simulate(entry, 'boss', bossConfirmation, '复核');
      if (randomBossConfirmation.length) await simulate(entry, 'randomBoss', randomBossConfirmation, '复核');
    }
    const rankedFinal = [...lastRound].sort(objective('confirmation'));
    const [result] = rankedFinal;
    const challengers = rankedFinal.filter((entry) => entry !== result && !protectedEntries.has(entry));
    const strongest = [...challengers].sort(strength('confirmation'))[0];
    const alternatives = [...new Set([challengers[0], strongest, resizedReference])].filter(Boolean).map((entry) => entry.board);
    return { board: result.board, tested, alternatives, searchStats };
  }

  async function evolve(board, caps, rules, checkpoint, review, counters) {
    const { canUseRoutes, withinBudget, layoutKey, prepareEvaluator, random, waveBatches, references, referenceSeed } = rules;
    const map = B.maps[board.scenario.map];
    const evaluation = globalThis.SolverEvaluation.create(board, map);
    const positions = buildablePositions(board);
    const allowed = new Set(positions.map(([key]) => key));
    const next = random(Math.floor(Math.random() * 2 ** 32));
    const context = { caps, next, checkpoint, positions, evaluation, canUseRoutes, topologySeeds: [] };
    const operators = globalThis.SolverNeighborhoods.create(context);
    let pool = [];
    let champion = null;
    const waiting = [];
    const seen = new Set();
    const rank = (a, b) => compareDefense(a.training, b.training) || b.quick.score - a.quick.score || a.cost - b.cost;

    function proposal(candidate) {
      const signature = layoutKey(candidate.cells);
      if (seen.has(signature) || Object.keys(candidate.cells).some((key) => !allowed.has(key))) return null;
      const budget = B.budget(candidate.cells);
      if (!withinBudget(budget, caps)) return null;
      const routes = B.findRoutes(candidate);
      if (!canUseRoutes(routes)) return null;
      return { board: candidate, cost: budget.total, routes, signature, quick: evaluation.inspect(candidate, routes) };
    }

    async function train(entry) {
      entry.training = await prepareEvaluator(entry.board, entry.routes)(waveBatches, checkpoint);
      seen.add(entry.signature);
      if (seen.size > 6000) seen.delete(seen.values().next().value);
      counters.tested++;
      pool.push(entry);
      pool.sort(rank);
      pool = diverse(pool, 8);
      waiting.push(entry);
      waiting.sort(rank);
      if (waiting.length > 12) waiting.pop();
    }

    async function reviewCandidate() {
      const entry = waiting.shift();
      if (entry && await review(entry.board)) champion = entry;
    }

    for (const { cells } of references) {
      const entry = proposal({ ...board, cells });
      if (!entry) continue;
      await train(entry);
      if (await review(entry.board)) champion = entry;
    }
    for (const cells of [board.cells, board.baseline, referenceSeed].filter(Boolean)) {
      if (!Object.keys(cells).length) continue;
      const entry = proposal({ ...board, cells: reuse(cells, caps) });
      if (entry) await train(entry);
    }
    if (positions.length && caps.silver >= B.towers.shaota.price) {
      const empty = { ...board, cells: {} };
      const wallLimit = Math.min(10, Math.floor(caps.silver * .17 / B.wallCost));
      const seedLayouts = globalThis.SolverSeeds.generate(board, caps, context);
      for await (const candidate of seedLayouts) {
        const entry = proposal(candidate);
        if (entry) await train(entry);
        if (!counters.reviewed && waiting.length >= 3) await reviewCandidate();
        await checkpoint();
      }
      if (wallLimit) {
        const cuts = await globalThis.SolverTopology.cuts(empty, wallLimit, next, canUseRoutes, checkpoint);
        context.topologySeeds = cuts.slice(0, 4).map((cut) => {
          const cells = Object.fromEntries(cut.map((key) => [key, { type: 'wall' }]));
          return { cells, routes: B.findRoutes({ ...board, cells }) };
        });
        if (context.topologySeeds.length) {
          for await (const candidate of globalThis.SolverSeeds.generate(board, caps, context)) {
            const entry = proposal(candidate);
            if (entry) await train(entry);
            await checkpoint();
          }
        }
      }
    }
    if (!pool.length) {
      const empty = { ...board, cells: {} };
      if (!canUseRoutes(B.findRoutes(empty))) throw new Error('预算内没有路线可用的候选布局。');
      if (!counters.reviewed) await review(empty);
      return;
    }
    await reviewCandidate();
    if (!positions.length || caps.silver < B.towers.shaota.price) return;

    for (;;) {
      await checkpoint();
      const round = counters.rounds + 1;
      const parent = round % 3 === 1 ? (champion ?? pool[0]) : pool[Math.floor(next() * pool.length)];
      const operator = operators[(round - 1) % operators.length];
      const options = [];
      for (const candidate of await operator.propose(parent, round)) {
        const entry = proposal(candidate);
        if (entry) options.push(entry);
        await checkpoint();
      }
      options.sort((a, b) => b.quick.score - a.quick.score);
      for (const entry of [options[0], options[1], options[Math.floor(next() * options.length)]]) {
        if (entry && !seen.has(entry.signature)) await train(entry);
      }
      counters.rounds = round;
      if (round % 4 === 0 || waiting.length >= 8) await reviewCandidate();
    }
  }

  globalThis.LayoutSolver = { search, evolve };
})();
