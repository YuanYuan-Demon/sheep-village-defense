import Battle from '../simulation/battle.ts';
import SolverEvaluation from './solver-evaluation.ts';
import SolverNeighborhoods from './solver-neighborhoods.ts';
import { targetedReinforcements, reinforcementSeeds, trainingPair } from './solver-reinforcement.ts';
import type { Focus } from './solver-threats.ts';
import { compressionMoves, createBudgetRotation, upgradeInvestment } from './resource-neighborhoods.ts';
import { priceCutReviews, priceCutScreen } from './price-cut-screen.ts';
import SolverTopology from './solver-topology.ts';
import SolverSeeds from './solver-seeds.ts';
import SolverAlns from './solver-alns.ts';
import SolverAlnsPolicy from './solver-alns-policy.ts';
import { passed, residualThreat, compareKeys, residualRates, defenseKey, compareDefense } from '../evaluation/defense-objective.ts';
import type { EvaluationBoard, EvaluationMap } from '../evaluation/board-constraints.ts';
import type { SearchCaps, SearchRules, SearchProgress, SearchProfile, ProfileSource, Counters } from '../evaluation/search-orchestration.ts';
import type { Checkpoint, ReviewMode } from '../evaluation/formal-review.ts';
import type { WaveSample } from '../evaluation/wave-sampling.ts';
import type { EvaluationStats, ModeStats } from '../evaluation/evaluation-stats.ts';
import type { DefenseObjective, CandidateScore } from '../evaluation/defense-objective.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Building, Buildings, TowerCell } from '../simulation/tower-attributes.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { QuickInspection } from './solver-evaluation.ts';
import type { NeighborhoodEntry, NeighborhoodContext } from './solver-neighborhoods.ts';
import type { SeedContext } from './solver-seeds.ts';
import type { AlnsLayout } from './solver-alns.ts';
import type { PolicyState, Phase } from './solver-alns-policy.ts';

type Stage = 'training' | 'promotion' | 'validation' | 'confirmation';
type StatStage = Stage | `${Stage}Mixed` | `${Stage}Boss`;
type TrainingMetrics = Partial<Record<StatStage, ModeStats>> & { cost: number; signature?: string };
type TrainingState = { signature?: string; key: number[]; value: number };
type FixedEntry = Partial<Record<StatStage, EvaluationStats>> & { board: EvaluationBoard; routes: Routes; cost: number; signature: string; quick?: QuickInspection; tested?: boolean; id?: number };
type TimedEntry = NeighborhoodEntry & TrainingMetrics & { signature: string; origin: string; expanded?: CandidateScore; action?: number; phase?: Phase; routeKey?: string };
type VerifiedStatus = { key?: string; metTarget: boolean; weakest?: ReviewMode };
type EvolveRules = SearchRules & { waveBatches: readonly WaveSample[]; validationBatches?: readonly (readonly WaveSample[])[];
  started: number; deadline: number; profile?: SearchProfile | null; profileSource?: (name: string) => ProfileSource | null;
  focusCandidate?: (entry: NeighborhoodEntry) => Promise<Focus>; verifiedStatus?: () => VerifiedStatus; reviewDue?: (reviews?: number) => boolean; reviewed?: ReadonlySet<string> };
type Verify = (board: EvaluationBoard, reference?: boolean, origin?: string) => Promise<boolean>;
type Controller = ReturnType<typeof SolverAlnsPolicy.createController>;
type FixedResult = {board: EvaluationBoard;tested: number;alternatives?: EvaluationBoard[];searchStats?: {initialLayouts:number;startingRoutes:number;iterations:number}};
function present<T>(value: T | null | undefined): value is T { return value != null; }
function isTower(cell: Building): cell is TowerCell { return Object.hasOwn(Battle.towers, cell.type); }
const maps: Readonly<Record<string, EvaluationMap>> = Battle.maps;

const api = (() => {
  'use strict';

  const B = Battle;
  const { runAlns } = SolverAlns;
  const { createController } = SolverAlnsPolicy;


  function modes(entry: TrainingMetrics, stage: Stage) {
    return [entry[stage], entry[`${stage}Mixed`] ?? entry.trainingMixed, entry[`${stage}Boss`] ?? entry.trainingBoss];
  }

  // A scalar for annealing; exact promotion/return decisions use compareCandidates.
  function objectiveValue(entry: TrainingMetrics, target: number, silver: number, defenseObjective: DefenseObjective, prioritizeDefense: boolean): number {
    const stats = modes(entry, 'training');
    const { worst, total } = defenseObjective(stats, target);
    const [bossThreat, units, hp] = residualRates(stats);
    const pressure = stats.filter((w): w is ModeStats => Boolean(w?.waves)).reduce((sum, wave) => sum + 1 - passed(wave), 0)
      + .1 * bossThreat + .04 * Math.log1p(units) + .01 * Math.log1p(hp);
    const investment = entry.cost / Math.max(1, silver);
    // Preserve a second, stronger-defense exploration run; cost is a tie-breaker,
    // not a reason to stop improving once the target is met.
    const losses = stats.filter(present).reduce((sum, wave) => sum + 1 - passed(wave), 0);
    return 2 * worst + total + (prioritizeDefense ? .3 : .15) * losses
      + .001 * Math.min(1, pressure) + .00001 * investment;
  }

  function trainingState(entry: TrainingMetrics, target: number, silver: number, defenseObjective: DefenseObjective, economy = false, verifiedTarget = false): TrainingState {
    const stats = modes(entry, 'training');
    const { worst, total } = defenseObjective(stats, target);
    const losses = stats.filter((w): w is ModeStats => Boolean(w?.waves)).reduce((sum, w) => sum + 1 - passed(w), 0);
    const compress = economy && verifiedTarget && !worst;
    const cost = entry.cost / Math.max(1, silver);
    const detail = residualRates(stats);
    const key = defenseKey(stats, target, cost, defenseObjective, economy && verifiedTarget);
    const smooth = detail.map(n => Math.log1p(n) / (1 + Math.log1p(n)));
    // Scalar is only an annealing-distance proxy; lexicographic comparison
    // determines all training improvements, never the weighted sum.
    const value = compress ? cost : 2 + 2 * worst + total + .1 * losses
      + .02 * smooth.reduce((sum, n) => sum + n, 0) + .00001 * cost;
    return { signature: entry.signature, key, value };
  }

  function compareTrainingStates(a: PolicyState, b: PolicyState): number {
    return compareKeys(a.key!, b.key!);
  }

  function diverse<T extends { board: EvaluationBoard }>(entries: readonly T[], limit: number): T[] {
    const kept: T[] = [];
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const structure = Object.entries(entry.board.cells).sort(([a], [b]) => a.localeCompare(b)).map(([key, { type }]) => `${key}:${type}`).join(',');
      const count = counts.get(structure) ?? 0;
      if (count >= 2) continue;
      counts.set(structure, count + 1);
      kept.push(entry);
      if (kept.length === limit) break;
    }
    return kept;
  }

  function reuse(cells: Buildings, caps: SearchCaps): Buildings {
    const budget = B.budget(cells);
    const reduced: Record<GridKey, Building> = {};
    const gems = { ...caps.gems };
    const silver = Math.max(0, caps.silver - Object.values(cells)
      .reduce((total, cell) => total + (cell.type === 'wall' ? B.wallCost : 0), 0));
    const ratio = Math.min(1, silver / Math.max(1, budget.total));
    for (const [key, cell] of Object.entries(cells)) {
      if (cell.type === 'wall') {
        reduced[key] = cell;
      } else if (isTower(cell)) {
        const gem = cell.gem && gems[cell.gem] > 0 ? cell.gem : '';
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

  function buildablePositions(board: EvaluationBoard): [GridKey, number, number][] {
    const positions: [GridKey, number, number][] = [];
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
      }
    }
    return positions;
  }

  async function search(board: EvaluationBoard, inputCaps: SearchCaps, target: number, rules: SearchRules, checkpoint?: Checkpoint, progress?: SearchProgress): Promise<FixedResult> {
    const { canUseRoutes, validateCandidate, compareCandidates, defenseObjective, sampleWaves, sampleBossWaves, sampleRandomBossWaves,
      prepareEvaluator, random, layoutKey, references, referenceSeed } = rules;
    board = structuredClone(board);
    const map = maps[board.scenario.map];
    const caps = { ...inputCaps, gems: inputCaps.gems ?? {} };
    const next = random(0x12f91357);
    const evaluation = SolverEvaluation.create(board, map);
    const neighborhoods = SolverNeighborhoods;
    const positions = buildablePositions(board);
    const allowed = new Set(positions.map(([key]) => key));
    const training = sampleWaves(map, 32, 0x16a7e01);
    const validation = sampleWaves(map, 160, 0xb419d03);
    const confirmation = sampleWaves(map, 160, 0x821fa473);
    const bossEnabled = (caps.bossSamples ?? 16) > 0;
    const mixedEnabled = (caps.randomBossSamples ?? 32) > 0;
    const bossConfirmation = sampleBossWaves(map, bossEnabled ? 8 : 0, 0x2b519b3f);
    const randomBossConfirmation = sampleRandomBossWaves(map, mixedEnabled ? 8 : 0, 0x15a23b77);
    const bossTraining = sampleBossWaves(map, bossEnabled ? 2 : 0, 0xc48a9331);
    const mixedTraining = sampleRandomBossWaves(map, mixedEnabled ? 3 : 0, 0x2e7ad9b3);
    const entries = new Map<string, FixedEntry>();
    const routeCache = new Map<string, Routes>();
    const screened: FixedEntry[] = [];
    const objective = (stage: Stage) => (a: FixedEntry, b: FixedEntry) => compareCandidates({ cost: a.cost, modes: modes(a, stage) }, { cost: b.cost, modes: modes(b, stage) }, target);
    const strength = (stage: Stage) => (a: FixedEntry, b: FixedEntry) => compareDefense(a[stage]!, b[stage]!) || a.cost - b.cost;
    const step = async () => {
      const wait = checkpoint?.();
      if (wait) await wait;
    };

    // A layout signature includes resource choices, while the route signature only
    // depends on occupied cells. Both are local to the fixed map and scenario.
    function register(candidate: EvaluationBoard): FixedEntry | null {
      const keys = Object.keys(candidate.cells).sort();
      const signature = layoutKey(candidate.cells);
      if (entries.has(signature)) return entries.get(signature)!;
      if (keys.some((key) => !allowed.has(key))) return null;
      const cells = Object.fromEntries(keys.map((key) => [key, candidate.cells[key]]));
      const layout = { ...board, cells };
      const occupancy = keys.join(',');
      const valid = validateCandidate(layout, caps, canUseRoutes, () => {
        if (!routeCache.has(occupancy)) {
          routeCache.set(occupancy, B.findRoutes(layout));
          if (routeCache.size > 192) routeCache.delete(routeCache.keys().next().value!);
        }
        return routeCache.get(occupancy)!;
      });
      if (!valid) return null;
      const entry = { board: layout, routes: valid.routes, cost: valid.budget.total, signature };
      entries.set(signature, entry);
      return entry;
    }

    function inspect(entry: FixedEntry): QuickInspection {
      entry.quick ??= evaluation.inspect(entry.board, entry.routes);
      return entry.quick;
    }

    let tested = 0;
    async function simulate(entry: FixedEntry, stage: StatStage, waves: readonly WaveSample[], label: string, prior?: EvaluationStats) {
      const run = prepareEvaluator(entry.board, entry.routes);
      entry[stage] = await run(waves, checkpoint, prior);
      if (!entry.tested) {
        entry.tested = true;
        tested++;
        await progress?.(tested, label);
      }
    }

    async function screen(entry: FixedEntry | null, label: string): Promise<FixedEntry | null> {
      if (entry && !entry.training) {
        await simulate(entry, 'training', training.slice(0, 12), label);
        if (mixedTraining.length) await simulate(entry, 'trainingMixed', mixedTraining, label);
        if (bossTraining.length) await simulate(entry, 'trainingBoss', bossTraining, label);
        entry.id = screened.length;
        screened.push(entry);
      }
      return entry;
    }

    const empty = register({ ...board, cells: {} });
    if (!empty) throw new Error('预算内没有路线可用的候选布局。');
    await screen(empty, '初始阵型');
    if (!positions.length || caps.silver < B.wallCost || (target === 0 && !bossTraining.length && !mixedTraining.length)) return { board: empty.board, tested };

    const original = await screen(register(board), '初始阵型');
    const protectedEntries = new Set<FixedEntry>();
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
    const topologySeeds: (FixedEntry | null)[] = [empty];
    if (wallLimit) {
      const cuts = await SolverTopology.cuts(empty.board, wallLimit, next, canUseRoutes, checkpoint);
      if (wallLimit >= 5) {
        const corridors = await SolverTopology.corridorSeeds(empty.board, Math.min(10, wallLimit),
          canUseRoutes, checkpoint);
        for (const { cells } of corridors.slice(0, 2)) topologySeeds.push(register({ ...board, cells }));
      }
      for (const cut of cuts.slice(0, 7)) {
        const cells = Object.fromEntries(cut.map((key): [GridKey, Building] => [key, { type: 'wall' }]));
        const seed = register({ ...board, cells });
        if (seed) topologySeeds.push(seed);
      }
    }
    const context = { caps, next, checkpoint, positions, evaluation, canUseRoutes,
      topologySeeds: [...new Set(topologySeeds)].filter(present).map((seed) => ({ cells: seed.board.cells, routes: seed.routes })) };
    for await (const candidate of SolverSeeds.generate(board, caps, context)) {
      await screen(register(candidate), '初始阵型');
      await step();
    }

    const operators = neighborhoods.create(context);
    const byObjective = objective('training');
    const byDefense = strength('training');
    const initialByDefense = diverse([...screened].sort(byDefense), 4);
    const initialByCost = [...screened].sort(byObjective)[0];
    const iterations = 36 + Math.min(14, Math.floor(positions.length / 8));
    const state = (entry: FixedEntry, prioritizeDefense: boolean): AlnsLayout => ({
      id: entry.id!, value: objectiveValue(entry, target, caps.silver, defenseObjective, prioritizeDefense),
    });
    const routeKey = (entry: FixedEntry) => JSON.stringify(entry.routes.ground);
    const distinctStart = [...screened].sort(byDefense).find((entry) => routeKey(entry) !== routeKey(initialByCost));
    const starts = [initialByCost, distinctStart ?? initialByDefense.find((entry) => entry !== initialByCost) ?? initialByCost];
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
      const quick = inspect(current);
      const options = await operators[operator].propose(Object.assign(current,{quick}), iteration);
      const offers = [...new Set(Array.from(options,register).filter((entry): entry is FixedEntry => Boolean(entry && entry !== current)))];
      const scores = new Map<FixedEntry, number>();
      for (const entry of offers) {
        scores.set(entry, inspect(entry).score
          - (!prioritizeDefense ? .005 * entry.cost / Math.max(1, caps.silver) : 0));
        await step();
      }
      offers.sort((a, b) => scores.get(b)! - scores.get(a)!);
      const fresh = offers.filter((entry) => !entry.training);
      // Preserve one independent exploratory offer instead of starving low-heuristic layouts.
      const choices = new Set([offers[0], fresh[0], fresh[Math.floor(next() * fresh.length)]]);
      let preferred: AlnsLayout | null = null;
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
    }, checkpoint ? async () => { await checkpoint(); } : undefined);

    // Promote both inexpensive contenders and robust defenses. The narrow L2
    // differences are easy to overfit, so only independent L3 waves pick the winner.
    const cheapest = [...screened].sort(byObjective);
    const robust = [...screened].sort(byDefense);
    const bySpecialty = (test: (cell: Building) => unknown) => robust.filter(({ board: { cells } }) => Object.values(cells).some(test)).slice(0, 2);
    const promoted = new Set([original, ...protectedEntries, ...diverse(cheapest, 12), ...diverse(robust, 12), ...initialByDefense,
      ...bySpecialty((cell) => B.supports[cell.type]), ...bySpecialty((cell) => isTower(cell) && B.towers[cell.type].pierceHits)]);
    for (const entry of cheapest.slice(0, 4)) {
      if (defenseObjective(modes(entry, 'training'), target).worst) break;
      for (const candidate of neighborhoods.economies(entry)) {
        const reduced = await screen(register(candidate), '调低造价');
        if (reduced && !defenseObjective(modes(reduced, 'training'), target).worst) promoted.add(reduced);
      }
    }
    promoted.delete(null);
    for (const entry of promoted) {
      await simulate(entry!, 'promotion', training.slice(12), '复核', { ...entry!.training! });
    }
    const contenders = [...promoted].filter(present);
    const byPromotion = objective('promotion');
    const finalists = new Set([original, ...protectedEntries, ...diverse([...contenders].sort(byPromotion), 8),
      ...diverse(contenders.sort(strength('promotion')), 6), ...initialByDefense.slice(0, 2)]);
    finalists.delete(null);
    await progress?.(tested, '复核');
    for (const entry of finalists) await simulate(entry!, 'validation', validation, '复核');
    const byValidation = objective('validation');
    const ranked = [...finalists].filter(present).sort(byValidation);
    let winner = ranked[0];

    async function validateVariant(candidate: EvaluationBoard, label: string) {
      const entry = register(candidate);
      if (!entry) return;
      if (!entry.training) await screen(entry, label);
      if (!entry.validation) await simulate(entry, 'validation', validation, label);
      if (byValidation(entry, winner) < 0) winner = entry;
    }

    for (const base of new Set([winner, original && original.cost <= winner.cost ? original : null])) {
      if (!base) continue;
      const quick = inspect(base);
      for (const candidate of neighborhoods.gemPolish(Object.assign(base,{quick}), caps)) await validateVariant(candidate, '试配宝石');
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

    if (defenseObjective(modes(winner, 'validation'), target).worst) {
      const variants: FixedEntry[] = [];
      const quick = inspect(winner);
      for (const candidate of neighborhoods.wallReassignments(Object.assign(winner,{quick}), evaluation)) {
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
      await simulate(entry, 'confirmation', confirmation, '复核', { ...entry.validation! });
      if (bossConfirmation.length) await simulate(entry, 'confirmationBoss', bossConfirmation, '复核');
      if (randomBossConfirmation.length) await simulate(entry, 'confirmationMixed', randomBossConfirmation, '复核');
    }
    const rankedFinal = [...lastRound].sort(objective('confirmation'));
    const [result] = rankedFinal;
    const challengers = rankedFinal.filter((entry) => entry !== result && !protectedEntries.has(entry));
    const strongest = [...challengers].sort(strength('confirmation'))[0];
    const alternatives = [...new Set([challengers[0], strongest, resizedReference])].filter(present).map((entry) => entry.board);
    return { board: result.board, tested, alternatives, searchStats };
  }

  async function evolve(board: EvaluationBoard, inputCaps: SearchCaps, rules: EvolveRules, checkpoint: Checkpoint, review: Verify, counters: Counters): Promise<void> {
    const { canUseRoutes, validateCandidate, compareCandidates, defenseObjective, target, layoutKey, prepareEvaluator, random, waveBatches, references, referenceSeed } = rules;
    const caps = { ...inputCaps, gems: inputCaps.gems ?? {} };
    const map = maps[board.scenario.map];
    const adaptive = caps.alnsStrategy !== 'legacy';
    const evaluation = SolverEvaluation.create(board, map, adaptive ? caps : undefined);
    const positions = buildablePositions(board);
    const allowed = new Set(positions.map(([key]) => key));
    const searchSeed = caps.searchSeed ?? Math.floor(Math.random() * 2 ** 32);
    const next = random(searchSeed);
    const profile = rules.profile;
    const sourceStats = (name: string) => rules.profileSource?.(name);
    if (profile) profile.searchSeed = searchSeed;
    const context: SeedContext & NeighborhoodContext & { refining?: false; adaptive: boolean } = { caps, next, checkpoint, positions, evaluation, canUseRoutes, topologySeeds: [], adaptive };
    const operators = SolverNeighborhoods.create(context);
    const rotateBudget = createBudgetRotation(layoutKey);
    if (!rules.economy || adaptive) operators.push({
      name: '剩余预算精调',
      propose: entry => adaptive ? rotateBudget(entry, caps) : SolverNeighborhoods.budgetVariants(entry, caps),
    });
    let focusAction: number | undefined;
    if (rules.focusCandidate) {
      focusAction = operators.length;
      const focused = SolverNeighborhoods.create({ ...context, refining: true })[0];
      const focusCandidate = rules.focusCandidate;
      operators.push({ name: '失败路线定向补强', propose: async (entry: NeighborhoodEntry, round: number) => {
        // Refresh on each focused proposal: a previously explored parent may now be the verified incumbent.
        const focus = await focusCandidate(entry);
        return focused.propose({ ...entry, focus }, round);
      } });
    }
    let pool: TimedEntry[] = [];
    const routeArchive = new Map<string, TimedEntry>();
    const routeKey = (entry: TimedEntry) => entry.routeKey ??= JSON.stringify([entry.routes.ground, entry.routes.air]);
    let controller: Controller | null = null;
    let champion: TimedEntry | null = null;
    let verifiedTarget = false;
    const training = (entry: TimedEntry) => trainingState(entry, target, caps.silver, defenseObjective, rules.economy, verifiedTarget);
    let compressionKey: string | undefined, compression: Generator<EvaluationBoard> | undefined;
    let bulk = false;
    const waiting: TimedEntry[] = [];
    const seen = new Set<string>();
    const rank = (a: TimedEntry, b: TimedEntry) => (adaptive ? compareTrainingStates(training(a), training(b))
      : compareCandidates({ cost: a.cost, modes: modes(a, 'training') }, { cost: b.cost, modes: modes(b, 'training') }, target)) || b.quick.score - a.quick.score;
    const evaluationStats = { stage: rules.economy ? 'feasibility' : 'defense', validationCalls: 0, validationWaves: 0,
      validationMs: 0, validationRejected: 0, validationBypass: 0, verifiedAnchors: 0, stageChanges: 0 };
    if (adaptive && profile) profile.evaluation = evaluationStats;
    function syncStage() {
      const met = Boolean(rules.economy && rules.verifiedStatus?.().metTarget);
      if (!adaptive || met === verifiedTarget) return;
      verifiedTarget = met;
      evaluationStats.stage = met ? 'economy' : 'feasibility';
      evaluationStats.stageChanges++;
      pool.sort(rank); waiting.sort(rank);
      // The objective has changed. Rebase search statistics, not formal best.
      if (controller) controller.rebase(training([champion, ...pool].filter(present).sort(rank)[0]));
    }

    function proposal(candidate: EvaluationBoard, origin = '初始种子'): TimedEntry | null {
      const started = profile ? performance.now() : 0;
      try {
        return prepareProposal(candidate, origin);
      } finally {
        if (profile) profile.stages.candidatePrepMs += performance.now() - started;
      }
    }

    function prepareProposal(candidate: EvaluationBoard, origin: string): TimedEntry | null {
      const signature = layoutKey(candidate.cells);
      if (seen.has(signature) || Object.keys(candidate.cells).some((key) => !allowed.has(key))) return null;
      const valid = validateCandidate(candidate, caps, canUseRoutes);
      if (!valid) return null;
      const { budget, routes } = valid;
      return { board: candidate, cost: budget.total, routes, signature, origin, quick: evaluation.inspect(candidate, routes) };
    }

    function train(entry: TimedEntry) {
      if (!profile) return trainEntry(entry);
      return measureTraining(entry);
    }

    async function measureTraining(entry: TimedEntry) {
      const source = sourceStats(entry.origin);
      const started = performance.now();
      const waves = counters.trainingWaves;
      const tested = counters.tested;
      try {
        return await trainEntry(entry);
      } finally {
        const elapsed = performance.now() - started;
        profile!.stages.trainingMs += elapsed;
        source!.trainingMs += elapsed;
        source!.trainingWaves += counters.trainingWaves - waves;
        source!.trained += counters.tested - tested;
      }
    }

    async function trainEntry(entry: TimedEntry) {
      const run = prepareEvaluator(entry.board, entry.routes);
      const ordinary = waveBatches.filter((wave) => !wave.bossWave && wave.randomBossIndex === undefined);
      const mixed = waveBatches.filter((wave) => wave.randomBossIndex !== undefined);
      const boss = waveBatches.filter((wave) => wave.bossWave);
      const trainingCheckpoint = () => {
        counters.trainingWaves = (counters.trainingWaves ?? 0) + 1;
        return checkpoint();
      };
      entry.training = await run(ordinary, trainingCheckpoint);
      if (mixed.length) entry.trainingMixed = await run(mixed, trainingCheckpoint);
      if (boss.length) entry.trainingBoss = await run(boss, trainingCheckpoint);
      seen.add(entry.signature);
      if (seen.size > 6000) seen.delete(seen.values().next().value!);
      counters.tested++;
      pool.push(entry);
      pool.sort(rank);
      pool = diverse(pool, 8);
      if (adaptive) {
        const key = routeKey(entry);
        const prior = routeArchive.get(key);
        if (!prior || rank(entry, prior) < 0) {
          routeArchive.delete(key);
          routeArchive.set(key, entry);
        }
        if (routeArchive.size > 8) routeArchive.delete(routeArchive.keys().next().value!);
      }
      waiting.push(entry);
      waiting.sort(rank);
      if (waiting.length > 12) waiting.pop();
    }

    async function reviewTrained(entry: TimedEntry) {
      if (survivesPriceCut && verifiedTarget && champion && entry.cost < champion.cost && !await survivesPriceCut(entry)) return;
      if (await review(entry.board, adaptive && entry.origin === '参考阵', entry.origin)) champion = entry;
    }

    async function validateExpanded(entry: TimedEntry): Promise<CandidateScore> {
      if (entry.expanded) return entry.expanded;
      const started = performance.now();
      const run = prepareEvaluator(entry.board, entry.routes);
      const groups = rules.validationBatches ?? [];
      const count = () => { evaluationStats.validationWaves++; return checkpoint(); };
      evaluationStats.validationCalls++;
      try {
        const [ordinary, mixed, boss] = groups;
        const result = { cost: entry.cost, modes: [
          ordinary?.length ? await run(ordinary, count) : null,
          mixed?.length ? await run(mixed, count) : null,
          boss?.length ? await run(boss, count) : null,
        ] };
        entry.expanded = result;
        return result;
      } finally { evaluationStats.validationMs += performance.now() - started; }
    }

    let reviewAttempts = 0;
    async function reviewCandidate() {
      const entry = waiting.shift();
      if (!entry) return;
      const before = rules.verifiedStatus?.();
      if (adaptive && before?.key === entry.signature) {
        champion = entry;
        syncStage();
        return;
      }
      // Independent fixed L2 samples, cached per layout. Only screen clear
      // regressions in BOTH training and validation; periodic bypass avoids
      // permanently excluding a promising but noisy candidate.
      const started = performance.now(), beforeWaves = counters.reviewWaves;
      const beforeValidation = evaluationStats.validationWaves;
      const attempt = ++reviewAttempts;
      if (adaptive && champion && rules.validationBatches?.length && rank(entry, champion) >= 0 && attempt % 4 !== 0) {
        const trial = await validateExpanded(entry), base = await validateExpanded(champion);
        const left = defenseObjective(trial.modes, target), right = defenseObjective(base.modes, target);
        if (left.worst > right.worst + .15 && left.total > right.total + .15) {
          evaluationStats.validationRejected++;
          controller?.reviewOutcome(entry.action, entry.phase, false, performance.now() - started,
            evaluationStats.validationWaves - beforeValidation);
          return;
        }
      } else if (adaptive && attempt % 4 === 0) evaluationStats.validationBypass++;
      await reviewTrained(entry);
      const after = rules.verifiedStatus?.();
      const improved = Boolean(after?.key && after.key !== before?.key);
      if (adaptive) {
        const waves = counters.reviewWaves - beforeWaves + evaluationStats.validationWaves - beforeValidation;
        if (improved || waves > 0) controller?.reviewOutcome(entry.action, entry.phase, improved, performance.now() - started, waves);
        syncStage();
      }
    }

    async function compressChampion() {
      if (!rules.economy || !champion || (adaptive && !rules.verifiedStatus?.().metTarget)) return false;
      // Re-check between attempts, including after a failed cut on the
      // same champion. All cheaper challengers still face the same probes.
      const aggressive = Boolean(survivesPriceCut && roomToRetry());
      if (compressionKey !== champion.signature || bulk !== aggressive) {
        compressionKey = champion.signature;
        bulk = aggressive;
        compression = bulk ? compressionMoves(champion, caps) : SolverNeighborhoods.economyVariants(champion, caps);
      }
      // Limit each pass so that compression cannot starve other neighborhoods.
      for (let attempts = 0; attempts < 12; attempts++) {
        await checkpoint();
        const step = compression!.next();
        if (step.done) return false;
        const entry = proposal(step.value, '省钱压缩');
        if (!entry) continue;
        await train(entry);
        // Full review is the only authority for accepting a cheaper result.
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        await reviewTrained(entry);
        syncStage();
        return true;
      }
      return false;
    }

    for (const { cells } of references) {
      const entry = proposal({ ...board, cells }, '参考阵');
      if (!entry) continue;
      await train(entry);
      // Unreviewed secondary references compete with proposals for the
      // remaining time. Do not let a verified parent occupy a queue slot.
      if (adaptive && rules.reviewed) {
        if (!rules.reviewed.has(entry.signature)) continue;
        if (rules.verifiedStatus?.().key === entry.signature) champion = entry;
      } else if (await review(entry.board, false, entry.origin)) champion = entry;
      if (adaptive) {
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
      }
      syncStage();
    }
    // Extra probes can exhaust the search window on modest investments.
    // Reserve bulk cuts for a start dominated by fully upgraded towers.
    // Keep fine-grained moves when a verified reference already saves money.
    const alreadyCheaper = verifiedTarget && champion && champion.cost < B.budget(board.cells).total;
    // Reserve another full review for a retry after a failed bulk cut.
    const roomToRetry = () => !rules.reviewDue?.(priceCutReviews(caps) + 1);
    const survivesPriceCut = adaptive && rules.economy && !alreadyCheaper && champion
      && upgradeInvestment(champion.board).saturated && roomToRetry()
      ? priceCutScreen(map, caps, rules, evaluationStats, checkpoint) : null;
    for (const cells of [board.cells, board.baseline, referenceSeed].filter(present)) {
      if (!Object.keys(cells).length) continue;
      const entry = proposal({ ...board, cells: reuse(cells, caps) });
      if (entry) await train(entry);
    }
    if (rules.economy && !adaptive) for (let i = 0; i < 8 && await compressChampion(); i++) await checkpoint();
    // Leave time for the search chain when a legal trained seed already exists.
    const seedDeadline = rules.started + (rules.deadline - rules.started) * .35;
    let seedCount = 0;
    const seedRoom = () => !adaptive || !pool.length ||
      (seedCount < 6 && performance.now() < seedDeadline && !(waiting.length && rules.reviewDue?.()));
    // Use at most four of the existing six adaptive seed slots. A verified
    // incumbent is the only source of real leaks. Keep the remaining slots
    // for construction, and never borrow time reserved for formal review.
    const weakest = adaptive && rules.verifiedStatus?.().weakest;
    if (champion && weakest && rules.focusCandidate && seedRoom()) {
      const origin = '漏狼定向补强';
      const source = sourceStats(origin);
      const started = performance.now();
      const options: TimedEntry[] = [];
      if (source) source.calls++;
      try {
        const focus = await rules.focusCandidate(champion);
        const proposals = await targetedReinforcements({ ...champion, focus }, evaluation, weakest, checkpoint);
        for (const candidate of proposals) {
          if (!seedRoom()) break;
          if (source) source.generated++;
          const entry = proposal(candidate, origin);
          if (entry) {
            options.push(entry);
            if (source) source.legal++;
          }
          await checkpoint();
        }
      } finally {
        if (source) {
          const ms = performance.now() - started;
          source.operatorMs += ms; profile!.stages.operatorMs += ms;
        }
      }
      for (const entry of reinforcementSeeds(options, weakest, champion)) {
        if (!seedRoom()) break;
        await train(entry);
        seedCount++;
      }
    }
    if (positions.length && caps.silver >= B.towers.shaota.price && seedRoom()) {
      const empty = { ...board, cells: {} };
      const wallLimit = Math.min(10, Math.floor(caps.silver * .17 / B.wallCost));
      async function supplyCuts() {
        const cuts = await SolverTopology.cuts(empty, wallLimit, next, canUseRoutes, checkpoint, adaptive ? 6 : undefined);
        return cuts.slice(0, 4).map((cut) => {
          const cells = Object.fromEntries(cut.map((key): [GridKey, Building] => [key, { type: 'wall' }]));
          return { cells, routes: B.findRoutes({ ...board, cells }) };
        });
      }
      if (adaptive && wallLimit) context.loadTopologySeeds = supplyCuts;
      for await (const candidate of SolverSeeds.generate(board, caps, context)) {
        const entry = proposal(candidate);
        if (entry) { await train(entry); seedCount++; }
        if (!counters.reviewed && waiting.length >= 3) await reviewCandidate();
        await checkpoint();
        if (!seedRoom()) break;
      }
      if (!adaptive && wallLimit) {
        context.topologySeeds = await supplyCuts();
        if (context.topologySeeds.length) {
          for await (const candidate of SolverSeeds.generate(board, caps, context)) {
            const entry = proposal(candidate);
            if (entry) { await train(entry); seedCount++; }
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
    if (survivesPriceCut && verifiedTarget && champion) {
      // Several affordable starts can already be in the training queue.
      for (let i = 0; i < 3 && !rules.reviewDue?.(); i++) {
        const first = waiting[0];
        if (!first || first.cost >= champion.cost * .8 || defenseObjective(modes(first, 'training'), target).worst) break;
        await reviewCandidate();
      }
      // Spend the first part of a feasible economy run on known legal cuts.
      // Each proposal still observes the shared deadline and full review.
      const until = rules.started + (rules.deadline - rules.started) * .6;
      for (let i = 0; i < 6 && performance.now() < until && !rules.reviewDue?.(); i++) {
        if (!await compressChampion()) break;
        counters.rounds++;
      }
    }
    if (!adaptive || !champion || rules.reviewDue?.()) await reviewCandidate();
    if (!positions.length || caps.silver < B.towers.shaota.price) return;

    // Short ALNS runs alternate the verified champion and diverse restarts.
    // Keep deadline checks and full-review acceptance outside the annealing objective.
    let restart = 0;
    const operatorWeights = operators.map(() => 1);
    const value = (entry: TimedEntry) => {
      if (rules.economy) {
        const { worst, total } = defenseObjective(modes(entry, 'training'), target);
        if (!worst) return entry.cost / Math.max(1, caps.silver);
        return 2 + 2 * worst + total;
      }
      return objectiveValue(entry, target, caps.silver, defenseObjective, true);
    };
    if (adaptive) {
      const names = operators.map(({ name }) => name);
      controller = createController(names, { deterministic: caps.alnsCost === 'work', ...caps.alnsAblation, compare: compareTrainingStates });
      if (profile) profile.alns = controller.stats;
      let current = champion ?? pool[0];
      controller.observeBest(training([current, ...pool].sort(rank)[0]));
      const recentRoutes = new Set([routeKey(current)]);
      let iteration = 0, lastReviewRound = 0;
      for (;;) {
        await checkpoint();
        if (rules.economy && iteration % 4 === 0 && await compressChampion()) {
          counters.rounds++;
          lastReviewRound = iteration;
          controller.observeBest(training(champion!));
        }
        if (champion && iteration > 0 && iteration % 12 === 0 && controller.stats.phase !== 'escape' && current !== champion) {
          current = champion;
          evaluationStats.verifiedAnchors++;
        }
        if (controller.shouldRestart(training(current).value)) {
          const different = [...routeArchive.values()].filter(e => routeKey(e) !== routeKey(current)).sort(rank);
          current = different.length ? different[Math.floor(next() * Math.min(3, different.length))] : champion ?? pool[0];
          controller.restart();
        }
        const policy = controller.settings();
        const eligible = operators.map((op, index) => ({ op, index }))
          .filter(({ op }) => !op.eligible || op.eligible(current)).map(({ index }) => index);
        // Reserve alternate escape rounds for structural destroy/repair rather
        // than spending every escape round on incremental composite actions.
        const structural = eligible.filter(i => operators[i].joint && !operators[i].name.startsWith('资源释放'));
        const available = controller.stats.phase === 'escape' && iteration % 2 === 0 && structural.length
          ? structural : eligible;
        // A long reference review can consume the entire seed window.
        // In that case use one existing ALNS round for the verified leaks.
        const firstFocus = !iteration && !seedCount && weakest && current === champion;
        const action = controller.select(firstFocus && focusAction !== undefined ? [focusAction] : available, next);
        const op = operators[action], origin = op.name, source = sourceStats(origin);
        const phase = controller.stats.phase;
        const began = performance.now(), wavesBefore = counters.trainingWaves;
        // A bounded proposal stage; global checkpoint remains authoritative.
        const proposalEnd = began + Math.max(20, Math.min(500, (rules.deadline - began) * .08));
        let generated = 0, duplicates = 0, removedWalls = 0, removedTowers = 0;
        const options: TimedEntry[] = [], signatures = new Set<string>();
        if (source) source.calls++;
        try {
          ++iteration;
          let candidates: Iterable<EvaluationBoard>;
          if (op.joint) {
            const output = await op.propose(current, iteration, policy);
            candidates = output.candidates;
            removedWalls = output.removedWalls ?? 0; removedTowers = output.removedTowers ?? 0;
          } else candidates = await op.propose(current, iteration);
          for (const candidate of candidates) {
            generated++; if (source) source.generated++;
            const signature = layoutKey(candidate.cells);
            if (seen.has(signature) || signatures.has(signature)) duplicates++;
            else {
              signatures.add(signature);
              const entry = proposal(candidate, origin);
              if (entry) {
                entry.action = action; entry.phase = phase;
                options.push(entry); if (source) source.legal++;
              }
            }
            await checkpoint();
            // Duplicates do not consume a unique slot. Bound raw iteration too,
            // since some repair operators can repeatedly yield the same layout.
            if (signatures.size >= policy.candidates || generated >= 3 * policy.candidates || performance.now() >= proposalEnd) break;
          }
        } finally {
          if (source) {
            const elapsed = performance.now() - began;
            source.operatorMs += elapsed; profile!.stages.operatorMs += elapsed;
          }
        }
        const [anchor, second] = trainingPair(options, rules.verifiedStatus?.().weakest, rules.economy && verifiedTarget);
        const remaining = options.filter(e => e !== anchor && e !== second);
        const choices = new Set([anchor, second]);
        if (policy.train > 2 && remaining.length) {
          const alternate = remaining.filter(e => routeKey(e) !== routeKey(anchor) && (!second || routeKey(e) !== routeKey(second)));
          const explore = alternate.length ? alternate : remaining;
          choices.add(explore[Math.floor(next() * explore.length)]);
        }
        const trained: TimedEntry[] = [];
        for (const entry of choices) {
          if (!entry || seen.has(entry.signature)) continue;
          await train(entry);
          trained.push(entry);
        }
        const candidate = trained.sort(rank)[0];
        const from = training(current);
        const to = candidate && training(candidate);
        const accepted = controller.accept(from, to, next);
        const novel = candidate && !recentRoutes.has(routeKey(candidate));
        const topologyRevisit = Boolean(accepted && routeKey(candidate!) !== routeKey(current) && !novel);
        const elapsedMs = performance.now() - began;
        controller.observe(action, from, to, accepted, { elapsedMs,
          work: 1 + generated / 16 + (counters.trainingWaves - wavesBefore),
          generated, legal: options.length, trained: trained.length, duplicates, novel, topologyRevisit, removedWalls, removedTowers });
        if (accepted) {
          current = candidate!;
          const key = routeKey(current);
          recentRoutes.delete(key); recentRoutes.add(key);
          if (recentRoutes.size > 16) recentRoutes.delete(recentRoutes.values().next().value!);
        }
        counters.rounds++;
        // A full queue alone must not trigger a review every round. When the
        // best queued candidate is genuinely better in L1, expedite after two
        // rounds; otherwise allow four rounds between reviews.
        const sinceReview = iteration - lastReviewRound;
        if (!champion || sinceReview >= 4 || (waiting.length && rules.reviewDue?.()) ||
            (sinceReview >= 2 && waiting.length >= 8 && rank(waiting[0], champion) < 0)) {
          lastReviewRound = iteration;
          await reviewCandidate();
        }
      }
    }
    // Legacy timed comparator retained for A/B benchmarks and regression.
    for (;;) {
      await checkpoint();
      if (rules.economy && await compressChampion()) counters.rounds++;
      const parent = restart++ % 2 === 0 ? (champion ?? pool[0]) : pool[Math.floor(next() * pool.length)];
      const entries = [parent];
      const state = (entry: TimedEntry): AlnsLayout => {
        let id = entries.indexOf(entry);
        if (id < 0) id = entries.push(entry) - 1;
        return { id, value: value(entry) };
      };
      await runAlns({
        operators: operators.map(({ name }) => name),
        runs: [{ ...state(parent), iterations: 12 }],
        seed: Math.floor(next() * 2 ** 32), operatorWeights,
      }, async ({ operator, id }) => {
        const current = entries[id];
        const round = counters.rounds + 1;
        const options: TimedEntry[] = [];
        const origin = operators[operator].name;
        const source = sourceStats(origin);
        const started = profile ? performance.now() : 0;
        if (source) source.calls++;
        try {
          const selected = operators[operator];
          if (selected.joint) throw Error('Joint operator selected in legacy search');
          for (const candidate of await selected.propose(current, round)) {
            if (source) source.generated++;
            const entry = proposal(candidate, origin);
            if (entry) {
              options.push(entry);
              if (source) source.legal++;
            }
            await checkpoint();
          }
          options.sort((a, b) => b.quick.score - a.quick.score);
        } finally {
          if (source) {
            const elapsed = performance.now() - started;
            source.operatorMs += elapsed;
            profile!.stages.operatorMs += elapsed;
          }
        }
        const cheap = rules.economy ? [...options].sort((a, b) => a.cost - b.cost)[0] : options[1];
        const trained: TimedEntry[] = [];
        for (const entry of [options[0], cheap, options[Math.floor(next() * options.length)]]) {
          if (!entry || seen.has(entry.signature)) continue;
          await train(entry);
          trained.push(entry);
        }
        counters.rounds = round;
        if (rules.economy || round % 4 === 0 || waiting.length >= 8) await reviewCandidate();
        return state(trained.sort(rank)[0] ?? current);
      }, async () => { await checkpoint?.(); });
      await reviewCandidate();
    }
  }

  const api = { search, evolve, trainingState, compareTrainingStates, defenseKey, compareKeys, residualThreat, residualRates };
  return api;
})();
export { api as default, api as LayoutSolver, api as 'module.exports' };
