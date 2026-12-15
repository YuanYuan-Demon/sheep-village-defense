import BattleData from '../data/data.js';
import Battle from '../simulation/battle.ts';
import TerrainData from '../data/terrain-data.js';
import LayoutSolver from '../optimizer/solver.js';
import SolverEvaluation from '../optimizer/solver-evaluation.js';
import SolverNeighborhoods from '../optimizer/solver-neighborhoods.js';
import { random, sampleWaves, sampleBossWaves, sampleRandomBossWaves } from './wave-sampling.ts';
import { validateTerrain, parseTerrain, loadBoard, mapWarnings, routeRequirements, hasRoutes, canEvaluate, withinBudget, validateCandidate } from './board-constraints.ts';
import { confidence } from './evaluation-stats.ts';
import { reviewSeeds, sampleDefaults, maxSamples, prepareTraceReview, prepareEvaluator, evaluate, evaluateBoss, prepareBossBattle, evaluateRandomBoss, prepareReview, evaluateLayout } from './formal-review.ts';
import { defenseObjective, compareCandidates, compareEconomy, defenseModes, reviewModes, compareReviewed, noWinRegression, improvesReviewed, improvesRefinement, screeningModes, cannotImprove, reviewOrder } from './defense-objective.ts';
const api = (() => {
  'use strict';

  const B = Battle;
  const terrainData = TerrainData;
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
  const goal = (values) => values.reduce((total, value) => total + value, 0);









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
  return api;
})();
export { api as default, api as Stability, api as 'module.exports' };
