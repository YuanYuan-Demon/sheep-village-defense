import B from '../simulation/battle.ts';
import { defaultSearchSeconds, maxSearchSeconds } from './limits.ts';
export { defaultSearchSeconds, maxSearchSeconds } from './limits.ts';
import BattleData from '../data/data.js';
import TerrainData from '../data/terrain-data.js';
import LayoutSolver from '../optimizer/solver.ts';
import SolverEvaluation from '../optimizer/solver-evaluation.ts';
import SolverNeighborhoods from '../optimizer/solver-neighborhoods.ts';
import { budgetVariants } from '../optimizer/resource-neighborhoods.ts';
import { exitObserver, focusWeight } from '../optimizer/solver-threats.ts';
import type { Focus } from '../optimizer/solver-threats.ts';
import type { BattleConfig, BattleResult } from '../simulation/battle-contracts.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Buildings, Building, TowerType } from '../simulation/tower-attributes.ts';
import { random, sampleWaves, sampleBossWaves, sampleRandomBossWaves } from './wave-sampling.ts';
import type { WaveSample } from './wave-sampling.ts';
import { maps, routeRequirements, hasRoutes, canEvaluate, withinBudget, validateCandidate } from './board-constraints.ts';
import type { EvaluationBoard, BudgetCaps, SampleLimits, RouteRequirements } from './board-constraints.ts';
import { sampleDefaults, prepareEvaluator, prepareReview, reviewSeeds } from './formal-review.ts';
import type { Review, ReviewReport, ReviewMode, Checkpoint, ReviewPrefix, ReviewBatch } from './formal-review.ts';
import type { EvaluationStats, WinCount } from './evaluation-stats.ts';
import { compareTrial, trialScreen, formalProbes } from './refinement-screening.ts';
import { nominate, decisionTime, fitFinalists, breakTie } from './defense-tiebreak.ts';
import type { Finalist, TieBreak } from './defense-tiebreak.ts';
import { defenseObjective, weakestMode, compareCandidates, compareEconomy, reviewModes, compareReviewed, noWinRegression,
  improvesReviewed, improvesRefinement, canImproveRefinement, optimisticModes, screeningModes, cannotImprove,
  reviewOrder, residualRates } from './defense-objective.ts';

export type SearchBoard = EvaluationBoard & { searchReference?: Buildings | null; searchMode?: string };
export type SearchCaps = BudgetCaps & SampleLimits & {
  searchSeconds?: number; searchSeed?: number; alnsStrategy?: 'legacy' | 'adaptive';
  alnsCost?: 'time' | 'work'; alnsAblation?: Partial<Record<'ucb'|'timeReward'|'dynamicDestroy'|'escape', boolean>>;
  profile?: boolean;
};
type CanUseRoutes = (routes: Routes) => unknown;
type Reference = { source?: string; cells: Buildings };
type Failure = { wave: WaveSample; simulation: BattleConfig };
type Failures = Map<string, Failure[]>;
type QuickInspection = ReturnType<ReturnType<typeof SolverEvaluation.create>['inspect']>;
type FocusInput = { board: EvaluationBoard; routes?: Routes; quick: QuickInspection; failures: readonly Failure[] };
type SearchEvaluation = ReturnType<typeof SolverEvaluation.create>;
type LegalEntry = { board: EvaluationBoard; routes: Routes; cost: number; quick?: number };
type ScreenedEntry = LegalEntry & { trial: EvaluationStats };
type ReviewedEntry = { board: EvaluationBoard; routes?: Routes; cost: number; review: ReviewReport; failures: Failure[];
  source?: string; quick?: QuickInspection | number; focus?: Focus; trial?: EvaluationStats };
type VerifiedEntry = ReviewedEntry & { key: string; saved?: SavedReview };
type RefinementOperator = { propose: (entry: ReviewedEntry & {routes: Routes; quick: QuickInspection; focus: Focus}, round: number) => Iterable<EvaluationBoard> | Promise<Iterable<EvaluationBoard>> };
type ReviewOutcome = 'complete' | 'screened' | 'duplicate' | 'invalid' | 'interrupted';
type ReviewTrace = { outcome: ReviewOutcome };
type SavedReview = { cells: Buildings; key: string; prefix: ReviewPrefix };
// Private structured-clone state owned by a server or a tab. Never read this
// from a plan, HTTP body, SearchCaps or a client-provided evaluation report.
export type ReviewSession = { scope?: string; inputs?: string; settings?: string; best?: SavedReview; pending?: SavedReview };
const prefixSize = (p?: ReviewPrefix) => p?.partial?.reduce((sum, m) => sum + (m?.waves ?? 0), 0) ?? 0;
async function reviewScope(board: EvaluationBoard, caps: SearchCaps) {
  // Bump the engine revision on simulation, sampling or policy changes. The
  // generated catalog and terrain are compared exactly, including custom maps.
  const data = JSON.stringify(['engine-4', 'automatic', 'static', 'adaptive', BattleData,
    board.width, board.height, board.terrain, board.entry, board.exit, board.barrierCells,
    board.scenario.map, board.scenario.score, reviewSeeds, caps.samples ?? sampleDefaults.samples,
    caps.randomBossSamples ?? sampleDefaults.randomBossSamples, caps.bossSamples ?? sampleDefaults.bossSamples]);
  // Send a compact version stamp across workers. On non-secure static sites
  // Web Crypto can be absent, in which case the exact key is still valid.
  if (!globalThis.crypto?.subtle) return data;
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
export type ProfileSource = { calls: number; generated: number; legal: number; trained: number; trainingWaves: number; trainingMs: number;
  operatorMs: number; reviewCalls: number; completedReviews: number; reviewWaves: number; reviewMs: number; improvements: number };
export type SearchProfile = { searchSeed: number | null;
  stages: { trainingMs: number; reviewMs: number; candidatePrepMs: number; operatorMs: number };
  reviews: Record<ReviewOutcome | 'calls' | 'improved', number>;
  reviewScheduling: { priorityWaves: number; mathematicalRejected: number; statisticalRejected: number; costRejected: number };
  sources: Record<string, ProfileSource>; convergence: { elapsedMs: number; rounds: number; cost: number; metTarget: boolean;
    worst: number; total: number; modes: (WinCount | null)[]; residualRates: number[] }[];
  evaluation?: unknown; alns?: unknown;
};
export type Counters = { rounds: number; tested: number; reviewed: number; screened: number; heuristicRejected: number; reviewWaves: number; trainingWaves: number };
export type SearchProgress = (count: number, stage: string, detail?: Counters & { remaining: number }) => unknown;
export type SearchStats = { initialLayouts: number; startingRoutes: number; iterations: number };
export type SearchResult = { board: EvaluationBoard | null; review: ReviewReport | null; tested: number; improved?: number;
  searchStats?: SearchStats; retainedReference?: string | null;
  timed?: Counters & { seconds: number; timedOut: boolean; reusedWaves?: number; resumableWaves?: number;
    profile?: SearchProfile; economy?: boolean; metTarget?: boolean; tieBreak?: TieBreak } };
type FixedSearchResult = { board: EvaluationBoard | null; alternatives?: EvaluationBoard[]; tested: number; searchStats?: SearchStats };
export type RemoteSearch = { search: (board: SearchBoard, caps: SearchCaps, target: number, checkpoint?: Checkpoint,
  progress?: SearchProgress, signal?: AbortSignal) => Promise<SearchResult> };
export type SearchRules = { canUseRoutes: CanUseRoutes; withinBudget: typeof withinBudget; validateCandidate: typeof validateCandidate;
  compareCandidates: typeof compareCandidates; defenseObjective: typeof defenseObjective; target: number;
  sampleWaves: typeof sampleWaves; sampleBossWaves: typeof sampleBossWaves; sampleRandomBossWaves: typeof sampleRandomBossWaves;
  prepareEvaluator: typeof prepareEvaluator; random: typeof random; layoutKey: typeof layoutKey;
  references: Reference[]; referenceSeed: Buildings | null; economy?: boolean };
const terrainData: Readonly<Record<string, number[][] | undefined>> = TerrainData;

// The 23,738-silver Kaxi layout also ships as a portable plan in layouts/.
const kaxiReference: Buildings = Object.fromEntries([
  ...'F1 J1 D2 D3 G4 E5 J5 H6 F7 E6 I4 J7'.split(' ').map((key): [string, Building] => [key, { type: 'wall' }]),
  ...([
    ['F2', 'sandanta', 15, 'hong2'], ['H2', 'shaota', 37, 'lan2'], ['F3', 'sandanta', 43, 'lv2'],
    ['D4', 'paota', 1, ''], ['G5', 'sandanta', 6, 'hong2'], ['E7', 'paota', 6, ''],
    ['I3', 'shaota', 77, 'lv2'], ['D5', 'sandanta', 14, 'lan2'],
  ] satisfies [string, TowerType, number, string][]).map(([key, type, level, gem]): [string, Building] => [key, { type, level, gem }]),
]);

function layoutKey(cells: Buildings): string {
  return JSON.stringify(Object.keys(cells).sort().map((key) => {
    const cell = cells[key];
    return [key, cell.type, 'level' in cell ? cell.level ?? 0 : 0, 'gem' in cell ? cell.gem || '' : ''];
  }));
}

function knownReference(board: SearchBoard): Buildings | null {
  return board.scenario.map === 'm2A' && JSON.stringify(board.terrain) === JSON.stringify(terrainData.m2A)
    ? kaxiReference : null;
}

function budgetReferences(board: SearchBoard, caps: SearchCaps, required: RouteRequirements, known: Buildings | null): Map<string, Reference> {
  const references = new Map<string, Reference>();
  const inputs: [string, Buildings | null | undefined][] = [['上次搜索阵', board.searchReference], ['当前阵容', board.cells],
    ['卡西村挂机阵', known], ['底阵', board.baseline]];
  for (const [source, cells] of inputs) {
    if (!cells || !Object.keys(cells).length || !validateCandidate({ ...board, cells }, caps, (routes) => hasRoutes(routes, required))) continue;
    const key = layoutKey(cells);
    if (references.has(key)) continue;
    references.set(key, { source, cells: structuredClone(cells) });
  }
  return references;
}

function failureMode({ wave }: Failure): ReviewMode {
  return wave.bossWave ? 'boss' : wave.randomBossIndex !== undefined ? 'randomBoss' : 'ordinary';
}

async function focusRoutes(entry: FocusInput, checkpoint?: Checkpoint, preferred?: ReviewMode): Promise<Focus> {
  const focus: Focus = new Map();
  if (entry.failures.length) {
    const plan = B.prepare(entry.board, entry.routes);
    async function replay(failures: readonly Failure[]) {
      for (const failure of failures) {
        const { wave, simulation } = failure;
        B.simulate(plan, wave.order, { ...simulation, onEvent: exitObserver(failureMode(failure), focus) });
        await checkpoint?.();
      }
    }
    // A focused proposal uses the largest deficit first. Avoid consuming
    // its time window simulating other families only to discard them.
    if (preferred) await replay(entry.failures.filter(f => failureMode(f) === preferred));
    if (!focus.size) await replay(entry.failures.filter(f => failureMode(f) !== preferred));
  }
  if (!focus.size) {
    const index = entry.quick.power.indexOf(Math.min(...entry.quick.power));
    const path = entry.quick.paths[index];
    if (path) {
      const { mode, air, boss } = path.group;
      focus.set('estimate', { mode, air, boss, entrance: path.entrance, weight: 1 });
    }
  }
  return focus;
}

function rememberFailure(failures: Failures, label: string, wave: WaveSample, simulation: BattleConfig): void {
  if (!failures.has(label)) failures.set(label, []);
  const pool = failures.get(label)!;
  if (pool.length < 8) pool.push({ wave, simulation });
}

// Complete the unplayed suffix with wins and zero additional threats. A new
// tie at the cutoff cannot outrank an earlier entry in a stable sort.
// Bounded local beam: single edits, then a second upgrade on promising edits.
// Screening mixes known failures with separate seeded controls; only complete
// three-family review may accept a result. Review samples used for diagnosis
// are no longer independent evidence of generalization.
async function polishBudget(initial: ReviewedEntry, caps: SearchCaps, target: number, canUseRoutes: CanUseRoutes,
  review: Review, history: ReturnType<typeof formalProbes>, checkpoint?: Checkpoint, progress?: SearchProgress
): Promise<{ best: ReviewedEntry; anchor: ReviewedEntry; tested: number }> {
  let best = initial, anchor = initial;
  let tested = 0;
  if (!initial.failures.length || initial.cost >= caps.silver
      || !Object.values(initial.board.cells).some(cell => Object.hasOwn(B.towers, cell.type))) {
    return { best, anchor, tested };
  }
  const map = maps[initial.board.scenario.map];
  const evaluation: SearchEvaluation = SolverEvaluation.create(initial.board, map);
  const variants = budgetVariants;
  const control = [
    ...initial.failures.map(({ wave }) => wave),
    ...sampleWaves(map, 16, 0xa644b6c1),
    ...(initial.review.randomBoss.stats ? sampleRandomBossWaves(map, 12, 0xe7dce5c2) : []),
    ...(initial.review.boss.stats ? sampleBossWaves(map, 4, 0xdaded802) : []),
  ];
  const seen = new Set([layoutKey(initial.board.cells)]);
  const screened: ScreenedEntry[] = [];

  const screenTrial = trialScreen();
  // A split-budget combination can recreate one of the first 176 layouts.
  // All edits retain the same map and wave objects. Keep the original cell order.
  const trials = new Map<string, Map<WaveSample, BattleResult>>();
  const beamSize = 12;
  const rank = (a: ScreenedEntry, b: ScreenedEntry) => compareTrial(a.trial, b.trial) || a.cost - b.cost;
  async function gather(candidates: Iterable<EvaluationBoard>, limit: number, waves: readonly WaveSample[] = control, output: ScreenedEntry[] = screened, visited = seen): Promise<void> {
    const legal: LegalEntry[] = [];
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
      legal.sort((a, b) => b.quick! - a.quick! || a.cost - b.cost);
    }
    for (const entry of legal.slice(0, limit)) {
      const last = output[beamSize - 1];
      const key = JSON.stringify(entry.board.cells);
      const reuse = visited === seen ? new Map<WaveSample, BattleResult>() : trials.get(key);
      if (reuse && visited === seen) trials.set(key, reuse);
      const trial = await screenTrial(entry.board, entry.routes, waves, checkpoint, (result, left) =>
        !last || (compareTrial(result, last.trial, left) || entry.cost - last.cost) < 0, { reuse });
      if (trial) {
        output.push({ ...entry, trial });
        output.sort(rank);
        if (output.length > beamSize) output.pop();
      }
      tested++;
      await progress?.(tested, '剩余预算精调');
    }
  }
  await gather(variants(initial, caps), 128);
  const beam = screened.slice();
  function* combinations() {
    for (const entry of beam) yield* variants(entry, caps, true);
  }
  await gather(combinations(), 48);

  const impossible = Symbol('精调候选无法改善');
  // Both budget beams can propose the same layout. A completed review or
  // an exact rejection against a weaker incumbent never needs a second pass.
  const reviewed = new Set<string>();
  async function reviewCandidates(entries: readonly ScreenedEntry[]) {
    for (const entry of entries) {
      const key = JSON.stringify(entry.board.cells);
      if (reviewed.has(key)) continue;
      reviewed.add(key);
      const incumbent = reviewModes(best.review);
      const failures: Failures = new Map();
      let report;
      try {
        report = await review.progressive(entry.board, [1, 2, 0], checkpoint,
          (label, wave, simulation) => {
            history.observe(wave);
            rememberFailure(failures, label, wave, simulation);
          },
          {
            priorityWaves: history.probes(best.failures),
            onWave: (partial, totals) => {
              if (cannotImprove(screeningModes(partial, totals), incumbent, target, false)) throw impossible;
            },
            onStage: (partial, totals) => {
              // A tie on wins can still improve residual threats or cost.
              const upper = { cost: entry.cost, modes: optimisticModes(partial, totals) };
              if (compareCandidates(upper, { cost: best.cost, modes: incumbent }, target) >= 0) throw impossible;
            },
          });
      } catch (error) {
        if (error !== impossible) throw error;
        continue;
      }
      const candidate: ReviewedEntry = { ...entry, review: report, failures: [...failures.values()].flat() };
      if (improvesReviewed(candidate, best, target)) {
        const modes = reviewModes(report);
        const gainedWin = incumbent.some((before, i) => before && modes[i]!.wins > before.wins);
        if (gainedWin || !candidate.failures.length) anchor = candidate;
        best = candidate;
      }
    }
  }
  await reviewCandidates(screened);

  // A maximum-level first edit often spends nearly all remaining silver,
  // starving the second beam expansion. Reserve a separate half-budget
  // beam, even when its partial edits rank below the fully funded singles.
  // Probe only the incumbent's known failures for this bounded proposal
  // stage; shortlist combinations on the original independent controls.
  // Acceptance still requires complete review of all configured families.
  if (best.failures.length) {
    const splitCaps = { ...caps, silver: initial.cost + Math.floor((caps.silver - initial.cost) / 2) };
    const probes = initial.failures.map(({ wave }) => wave);
    const partial: ScreenedEntry[] = [], combined: ScreenedEntry[] = [];
    const splitSeen = new Set([layoutKey(initial.board.cells)]);
    await gather(variants(initial, splitCaps), 64, probes, partial, splitSeen);
    function* splitCombinations() {
      for (const entry of partial) yield* variants(entry, caps, true);
    }
    await gather(splitCombinations(), 96, probes, combined, splitSeen);
    // Probes are the exact prefix of control, with the same board and order.
    const rest = control.slice(probes.length);
    for (const entry of combined) {
      await prepareEvaluator(entry.board, entry.routes)(rest, checkpoint, entry.trial, undefined, undefined,
        trials.get(JSON.stringify(entry.board.cells)));
    }
    await reviewCandidates(combined.sort(rank));
  }
  return { best, anchor, tested };
}

async function refine(board: EvaluationBoard, caps: SearchCaps, canUseRoutes: CanUseRoutes, review: Review, checkpoint?: Checkpoint, progress?: SearchProgress): Promise<SearchResult> {
  if (!Object.values(board.cells).some((cell) => Object.hasOwn(B.towers, cell.type))) {
    throw new Error('请先建造或载入一个阵容，再迭代补强。');
  }
  const valid = validateCandidate(board, caps, canUseRoutes);
  if (!valid) throw new Error('当前阵容不满足预算、建造或路线约束，请调整后再补强。');
  const { budget } = valid;
  const map = maps[board.scenario.map];
  const evaluation: SearchEvaluation = SolverEvaluation.create(board, map, caps);
  const positions: [string, number, number][] = [];
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
    }
  }
  const operators: RefinementOperator[] = SolverNeighborhoods.create({
    caps: { ...caps, gems: caps.gems ?? {} }, positions, evaluation, canUseRoutes, checkpoint, next: random(0x78a2eef1), refining: true,
  });
  const history = formalProbes();
  const impossible = Symbol('补强候选无法入围');
  async function assess(candidate: EvaluationBoard, routes: Routes, incumbent?: ReviewedEntry) {
    // Retain the first eight failures per family in the original order
    // even if the formal review visits a different family first.
    const failed: Record<ReviewMode, Failure[]> = { ordinary: [], randomBoss: [], boss: [] };
    const remember = (_: string, wave: WaveSample, simulation: BattleConfig) => {
      history.observe(wave);
      const failure = { wave, simulation };
      const pool = failed[failureMode(failure)];
      if (pool.length < 8) pool.push(failure);
    };
    let result;
    if (incumbent) {
      const modes = reviewModes(incumbent.review);
      result = await review.progressive(candidate, [1, 2, 0], checkpoint, remember, {
        priorityWaves: history.probes(incumbent.failures),
        onWave: (partial, totals) => {
          if (cannotImprove(screeningModes(partial, totals), modes, 1, false)) throw impossible;
        },
        onStage: partial => {
          if (!canImproveRefinement(partial, incumbent.review)) throw impossible;
        },
      });
    } else result = await review(candidate, () => checkpoint, remember);
    return { board: candidate, routes, review: result, failures: [...failed.ordinary, ...failed.randomBoss, ...failed.boss] };
  }
  await progress?.(0, '诊断当前阵');
  let best: ReviewedEntry = { ...await assess(board, canEvaluate(board)), cost: budget.total };
  const control = [
    ...sampleWaves(map, 12, 0xa644b6c1),
    ...(best.review.randomBoss.stats ? sampleRandomBossWaves(map, 6, 0xe7dce5c2) : []),
    ...(best.review.boss.stats ? sampleBossWaves(map, 4, 0xdaded802) : []),
  ];
  const initial = best;
  const polished = await polishBudget(initial, caps, 1, canUseRoutes, review, history, checkpoint, progress);
  // Keep win-neutral improvements as a verified fallback. They need not
  // displace the latest win-improving layout as the repair starting point.
  best = polished.anchor;
  let tested = polished.tested;
  let improved = best !== initial ? 1 : 0;

  const compare = (a: EvaluationStats, b: EvaluationStats, remaining = 0) =>
    compareTrial(a, b, remaining)
    || (a.margin === b.margin ? 0 : b.margin > a.margin ? 1 : -1);
  for (let round = 1; round <= 3; round++) {
    await progress?.(round, '迭代补强');
    const quick = evaluation.inspect(best.board, best.routes!);
    best.quick = quick;
    const focus = await focusRoutes({ ...best, quick }, checkpoint);
    const focused = Object.assign(best, { quick, focus, routes: best.routes! });
    const seen = new Set([layoutKey(best.board.cells)]);
    const screenTrial = trialScreen();
    const cases = [...best.failures.map(({ wave }) => wave), ...control];
    const previous = await prepareEvaluator(best.board, best.routes)(cases, checkpoint);
    const screened: { candidate: EvaluationBoard; routes: Routes; priority: number; result: EvaluationStats }[] = [];
    for (const [index, operator] of operators.entries()) {
      const proposals: { candidate: EvaluationBoard; routes: Routes; priority: number }[] = [];
      for (const candidate of await operator.propose(focused, round)) {
        const key = layoutKey(candidate.cells);
        if (seen.has(key)) continue;
        const valid = validateCandidate(candidate, caps, canUseRoutes);
        if (!valid) continue;
        seen.add(key);
        const { routes } = valid;
        const quick = evaluation.inspect(candidate, routes);
        const priority = quick.paths.reduce((sum, path, lane) => sum
          + quick.power[lane] * focusWeight(focus, path), quick.score);
        proposals.push({ candidate, routes, priority });
        await checkpoint?.();
      }
      proposals.sort((a, b) => b.priority - a.priority);
      for (const item of proposals.slice(0, index === 0 ? 18 : 5)) {
        // A perfect suffix cannot undo threats or raise the minimum margin.
        // Use the same priority tie-break as the final stable sort.
        const fourth = screened[3];
        const result = await screenTrial(item.candidate, item.routes, cases, checkpoint, (partial, left) =>
          compare(partial, previous, left) <= 0 && (!fourth ||
            (compare(partial, fourth.result, left) || fourth.priority - item.priority) < 0),
          { requiredMargin: previous.wins === previous.waves ? previous.margin : undefined });
        tested++;
        if (!result) continue;
        screened.push({ ...item, result });
        screened.sort((a, b) => compare(a.result, b.result) || b.priority - a.priority);
        if (screened.length > 4) screened.pop();
      }
    }
    await progress?.(round, '复测补强阵');
    let accepted = false;
    for (const { candidate, routes } of screened) {
      let alternative;
      try {
        alternative = await assess(candidate, routes, best);
      } catch (error) {
        if (error !== impossible) throw error;
        continue;
      }
      if (!improvesRefinement(alternative.review, best.review)) continue;
      best = { ...alternative, cost: B.budget(candidate.cells).total };
      improved++;
      accepted = true;
      break;
    }
    if (!accepted) break;
  }
  if (polished.anchor !== polished.best && improvesReviewed(polished.best, best, 1)) {
    best = polished.best;
    improved = 1;
  }
  return { board: best.board, review: best.review, tested, improved };
}

async function searchTimed(board: EvaluationBoard, caps: SearchCaps, target: number, rules: SearchRules, checkpoint?: Checkpoint, progress?: SearchProgress, signal?: AbortSignal,
  session?: ReviewSession, batch?: ReviewBatch): Promise<SearchResult> {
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
  const profile: SearchProfile | null = caps.profile === true ? {
    searchSeed: null,
    stages: { trainingMs: 0, reviewMs: 0, candidatePrepMs: 0, operatorMs: 0 },
    reviews: { calls: 0, complete: 0, screened: 0, duplicate: 0, invalid: 0, interrupted: 0, improved: 0 },
    reviewScheduling: { priorityWaves: 0, mathematicalRejected: 0, statisticalRejected: 0, costRejected: 0 },
    sources: {}, convergence: [],
  } : null;
  function profileSource(name: string): ProfileSource | null {
    if (!profile) return null;
    return profile.sources[name] ??= { calls: 0, generated: 0, legal: 0, trained: 0,
      trainingWaves: 0, trainingMs: 0, operatorMs: 0,
      reviewCalls: 0, completedReviews: 0, reviewWaves: 0, reviewMs: 0, improvements: 0 };
  }
  const expired = Symbol('搜索时间到');
  const counters = { rounds: 0, tested: 0, reviewed: 0,
    screened: 0, heuristicRejected: 0, reviewWaves: 0, trainingWaves: 0 };
  const reviewed = new Set<string>();
  const economy = Boolean(rules.economy);
  const rejected = Symbol('候选不可能超越当前阵');
  const heuristicRejected = Symbol('候选未通过统计筛选');
  let challengers = 0;
  const meets = (entry?: VerifiedEntry) => Boolean(entry && !defenseObjective(reviewModes(entry.review), target).worst);
  let best: VerifiedEntry | undefined;
  let updateAt = started;
  const decide = Symbol('全胜阵换波决胜');
  const finalists: Finalist<VerifiedEntry>[] = [];
  let decideAt = Infinity;
  let contenders: VerifiedEntry[] = [];
  let tieBreak: TieBreak | undefined;

  function check() {
    signal?.throwIfAborted();
    const now = performance.now();
    if (now >= deadline) throw expired;
    if (now >= decideAt) {
      decideAt = Infinity;
      const entries = fitFinalists(finalists, deadline - now);
      if (entries.length >= 2) {
        contenders = entries;
        throw decide;
      }
    }
    const wait = checkpoint?.();
    if (now < updateAt || !progress) return wait;
    updateAt = now + 250;
    return Promise.resolve(wait).then(() => progress(counters.rounds, contenders.length ? '全胜阵换波决胜' : '持续搜索', {
      ...counters, remaining: Math.ceil((deadline - now) / 1000),
    }));
  }

  const review = prepareReview(board, caps);
  const adaptive = caps.alnsStrategy !== 'legacy';
  const scope = session && await reviewScope(board, caps);
  const cache = scope && session?.scope === scope ? session : undefined;
  const settings = session && JSON.stringify([caps.silver, Object.entries(caps.gems ?? {}).sort(), caps.supports !== false, economy, target]);
  const inputs = session && JSON.stringify([layoutKey(board.cells), rules.references.map(r => layoutKey(r.cells))]);
  const references = [...rules.references];
  // The UI applies the winner before the next request. Resume that case as
  // well as an identical request, without displacing a new saved reference.
  const applied = cache?.best && layoutKey(board.cells) === cache.best.key
    && (!references.length || layoutKey(references[0].cells) === cache.best.key);
  if (cache && cache.settings === settings && (cache.inputs === inputs || applied)) {
    const recovered = [cache.best, cache.pending].filter((item): item is SavedReview => Boolean(item
      && validateCandidate({ ...board, cells: item.cells }, caps, rules.canUseRoutes)));
    const keys = new Set(recovered.map(item => item.key));
    const others = references.filter(({ cells }) => !keys.has(layoutKey(cells)));
    references.splice(0, references.length, ...recovered.map(({ cells }) => ({ cells })), ...others);
  }
  let pending: SavedReview | undefined;
  let reusedWaves = 0, estimatedMs = 0;
  const reviewDue = () => estimatedMs > 0 && deadline - performance.now() <= estimatedMs * 1.15;
  // Per-search, bounded recency pool; only actual failures from this exact
  // seeded review set enter it. No training samples or other searches leak in.
  const recentFailures = new Map<string, Set<WaveSample>>();
  function trackFailure(label: string, wave: WaveSample) {
    if (!recentFailures.has(label)) recentFailures.set(label, new Set());
    const pool = recentFailures.get(label)!;
    pool.delete(wave);
    pool.add(wave);
    if (pool.size > 8) pool.delete(pool.values().next().value!);
  }
  function verify(candidate: EvaluationBoard | null | undefined, reference = false, origin = reference ? '参考阵' : '初始种子') {
    if (!profile) return verifyCandidate(candidate, reference);
    return measureReview(candidate, reference, origin);
  }

  async function measureReview(candidate: EvaluationBoard | null | undefined, reference: boolean, origin: string) {
    const started = performance.now();
    const waves = counters.reviewWaves;
    const previous = best;
    const source = profileSource(origin)!;
    const trace: ReviewTrace = { outcome: 'interrupted' };
    profile!.reviews.calls++;
    source.reviewCalls++;
    try {
      return await verifyCandidate(candidate, reference, trace);
    } finally {
      const elapsed = performance.now() - started;
      profile!.stages.reviewMs += elapsed;
      profile!.reviews[trace.outcome]++;
      source.reviewMs += elapsed;
      source.reviewWaves += counters.reviewWaves - waves;
      if (trace.outcome === 'complete') source.completedReviews++;
      if (best !== previous) {
        profile!.reviews.improved++;
        source.improvements++;
      }
    }
  }

  async function verifyCandidate(candidate: EvaluationBoard | null | undefined, reference: boolean, trace?: ReviewTrace): Promise<boolean> {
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
    if (economy && meets(best) && cost > best!.cost) {
      reviewed.add(key);
      counters.screened++;
      if (profile) profile.reviewScheduling.costRejected++;
      if (trace) trace.outcome = 'screened';
      return false;
    }
    const failures: Failures = new Map();
    const incumbent = best && reviewModes(best.review);
    // References keep canonical prefixes; challengers probe recent failure
    // cases before extending the same formal sample set.
    const previous = cache?.best?.key === key ? cache.best : cache?.pending?.key === key ? cache.pending : undefined;
    const prefix: ReviewPrefix | undefined = !adaptive ? undefined : previous
      ? structuredClone(previous.prefix) : { failed: [[], [], []], elapsed: [0, 0, 0] };
    reusedWaves += prefixSize(prefix);
    if (session && prefix) pending = { cells: candidate.cells, key, prefix };
    const priorityWaves = incumbent && !reference && !previous ? [...recentFailures.values()].flatMap(pool => [...pool]) : [];
    // Preserve first-seen repair examples and recency during this search.
    // Only a completed review can supply a new repair parent. The resumable
    // prefix is maintained independently in canonical order by prepareReview.
    const observeFailure = (label: string, wave: WaveSample, simulation: BattleConfig) => {
      rememberFailure(failures, label, wave, simulation);
      trackFailure(label, wave);
    };
    const useHeuristic = Boolean(incumbent && !reference && ++challengers % 8 !== 0);
    let report;
    try {
      report = await review.progressive(candidate, [1, 2, 0], () => {
        counters.reviewWaves++;
        return check();
      }, (label, wave, simulation) => {
        if (!priorityWaves.includes(wave)) observeFailure(label, wave, simulation);
      }, {
        onProbeFailure: observeFailure,
        priorityWaves, prefix, batch: incumbent ? undefined : batch, remainingMs: () => deadline - performance.now(),
        onBatch: count => { counters.reviewWaves += count; return check(); },
        onPriority: profile ? () => { profile.reviewScheduling.priorityWaves++; } : undefined,
        orderStage: (partial, totals) => reviewOrder(partial, totals, incumbent, target, economy),
        onWave: incumbent ? (partial, totals) => {
          if (cannotImprove(screeningModes(partial, totals), incumbent, target, economy)) throw rejected;
        } : undefined,
        onStage: incumbent && useHeuristic ? (partial, totals) => {
          if (cannotImprove(screeningModes(partial, totals, true), incumbent, target, economy)) throw heuristicRejected;
        } : undefined,
      });
    } catch (error) {
      if (error !== rejected && error !== heuristicRejected) throw error;
      pending = undefined;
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
    const complete = pending;
    pending = undefined;
    // Wall time includes per-family setup. Keep a reserve for a serial
    // challenger, whose exact early-rejection checks cannot run ahead.
    if (prefix) {
      const duration = prefix.elapsed.reduce((sum, ms) => sum + ms, 0);
      estimatedMs = !incumbent && batch ? duration * 2 : duration;
    }
    if (trace) trace.outcome = 'complete';
    const entry: VerifiedEntry = { board: candidate, review: report, cost, key, saved: complete, failures: [...failures.values()].flat() };
    if (!best || (economy ? compareEconomy({ cost, modes: reviewModes(report) }, { cost: best.cost, modes: reviewModes(best.review) }, target) < 0
      : improvesReviewed(entry, best, target))) {
      best = entry;
      recordBest(entry);
    }
    if (adaptive && !economy && prefix) {
      nominate(finalists, entry, best, prefix.elapsed[1]);
      decideAt = decisionTime(finalists, started, deadline);
    }
    return best === entry;
  }

  function recordBest(entry: VerifiedEntry) {
    if (!profile) return;
    const modes = reviewModes(entry.review);
    profile.convergence.push({ elapsedMs: performance.now() - started, rounds: counters.rounds,
      cost: entry.cost, metTarget: meets(entry), ...defenseObjective(modes, target),
      modes: modes.map(mode => mode && { wins: mode.wins, waves: mode.waves }),
      residualRates: residualRates(modes) });
  }

  // Replay failures only for the accepted incumbent; other parents use their weakest quick-score route.
  const focusCandidate = async (entry: Omit<FocusInput, 'failures'>) => {
    const incumbent = best;
    if (!incumbent || incumbent.key !== layoutKey(entry.board.cells)) return focusRoutes({ ...entry, failures: [] }, check);
    return incumbent.focus ??= await focusRoutes({ ...entry, failures: incumbent.failures }, check,
      weakestMode(reviewModes(incumbent.review), target));
  };
  const map = maps[board.scenario.map];
  // Freeze training sample counts for the entire run so all training scores
  // remain comparable. Allocate more independent cases to the weakest reference mode.
  const trainingBatches = () => {
    const modes = best && reviewModes(best.review);
    const extra = (i: number, base: number) => { const mode = modes?.[i]; return mode ? base + Math.ceil(8 * (1 - mode.wins / mode.waves)) : base; };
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
    for (const { cells } of references) {
      // Defer extra references to the training queue if only one review fits.
      if (adaptive && best && reviewDue() && layoutKey(cells) !== cache?.pending?.key) break;
      await verify({ ...board, cells }, true);
    }
    const validationBatches = caps.alnsStrategy === 'legacy' ? [] : [
      sampleWaves(map, 6, 0x962aee15),
      (caps.randomBossSamples ?? sampleDefaults.randomBossSamples) ? sampleRandomBossWaves(map, 4, 0x5a77c8a3) : [],
      (caps.bossSamples ?? sampleDefaults.bossSamples) ? sampleBossWaves(map, 2, 0xf4137d91) : [],
    ];
    const verifiedStatus = () => {
      const weakest = best && weakestMode(reviewModes(best.review), target);
      return { key: best?.key, metTarget: Boolean(best && !weakest), weakest };
    };
    await LayoutSolver.evolve(board, caps, { ...rules, references, reviewDue, reviewed,
      waveBatches: trainingBatches(), validationBatches,
      verifiedStatus, focusCandidate, profile, profileSource, started, deadline }, check, verify, counters);
  } catch (error) {
    if (error === decide) {
      updateAt = 0;
      const decision = await breakTie(contenders, check, expired);
      signal?.throwIfAborted();
      best = decision.winner;
      tieBreak = decision.summary;
      if (tieBreak.changed) recordBest(best);
    } else if (error !== expired) throw error;
    timedOut = true;
  }
  if (session) {
    if (!prefixSize(pending?.prefix)) pending = undefined;
    Object.assign(session, { scope, settings, inputs, best: structuredClone(best?.saved), pending: structuredClone(pending) });
  }
  return {
    // An unfinished search is not a verified success. Keep a legal input only;
    // otherwise return no result instead of claiming an over-budget layout.
    board: best?.board ?? (validateCandidate(board, caps, rules.canUseRoutes) ? board : null),
    review: best?.review ?? null, tested: counters.tested,
    timed: { ...counters, ...(session ? { reusedWaves, resumableWaves: prefixSize(pending?.prefix) } : {}),
      seconds: (performance.now() - started) / 1000, timedOut,
      ...(tieBreak ? { tieBreak } : {}),
      ...(profile ? { profile } : {}),
      ...(economy ? { economy: true, metTarget: meets(best) } : {}) },
  };
}

export async function search(board: SearchBoard, caps: SearchCaps, target: number, checkpoint?: Checkpoint, progress?: SearchProgress, signal?: AbortSignal, remoteSearch?: RemoteSearch,
  session?: ReviewSession, batch?: ReviewBatch): Promise<SearchResult> {
  if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
  if (remoteSearch) {
    return remoteSearch.search(board, caps, target, checkpoint, progress, signal);
  }
  caps = { ...caps, gems: caps.gems ?? {} };
  const map = maps[board.scenario.map];
  if (!Number.isFinite(target) || target < 0 || target > 1) throw new Error('目标稳定率须在 0% 至 100% 之间。');
  const required = routeRequirements(map);
  const canUseRoutes = (routes: Routes) => hasRoutes(routes, required);
  const { searchReference, searchMode, ...searchBoard } = board;
  if (searchMode === 'refine') {
    return refine(searchBoard, caps, canUseRoutes, prepareReview(searchBoard, caps), checkpoint, progress);
  }
  const known = knownReference(board);
  const references = budgetReferences(board, caps, required, known);
  const referenceSeed = known && !withinBudget(B.budget(known), caps) ? known : null;
  const rules: SearchRules = {
    canUseRoutes, withinBudget, validateCandidate, compareCandidates, defenseObjective, target, sampleWaves, sampleBossWaves,
    sampleRandomBossWaves, prepareEvaluator, random, layoutKey, references: [...references.values()], referenceSeed,
  };
  if (searchMode === 'timed' || searchMode === 'economy') {
    const economy = searchMode === 'economy';
    return searchTimed(searchBoard, caps, target, { ...rules, economy,
      compareCandidates: economy ? compareEconomy : compareCandidates }, checkpoint, progress, signal,
      caps.alnsStrategy === 'legacy' ? undefined : session, caps.alnsStrategy === 'legacy' ? undefined : batch);
  }
  const review = prepareReview(searchBoard, caps);
  const found: FixedSearchResult = await LayoutSolver.search(searchBoard, caps, target, rules, checkpoint, progress);
  const candidates = new Map(references);
  for (const candidate of [found.board, ...(found.alternatives ?? [])]) {
    if (!candidate || !validateCandidate({ ...searchBoard, cells: candidate.cells }, caps, canUseRoutes)) continue;
    const key = layoutKey(candidate.cells);
    if (!candidates.has(key)) candidates.set(key, { cells: candidate.cells });
  }
  let bestReference: ReviewedEntry | undefined;
  const history = formalProbes();
  const alternatives: ReviewedEntry[] = [];
  for (const { source, cells } of candidates.values()) {
    await progress?.(found.tested, source ? '复测保底阵' : '复测搜索阵');
    const candidate = { ...searchBoard, cells };
    if (!validateCandidate(candidate, caps, canUseRoutes)) continue;
    const failures: Failures = new Map();
    const report = await review(candidate, () => checkpoint,
      (label, wave, simulation) => {
        history.observe(wave);
        rememberFailure(failures, label, wave, simulation);
      });
    const result: ReviewedEntry = { board: candidate, review: report, failures: [...failures.values()].flat(),
      source, cost: B.budget(cells).total };
    if (source) {
      if (!bestReference || improvesReviewed(result, bestReference, target)) bestReference = result;
    } else alternatives.push(result);
  }
  const eligible = bestReference
    ? [bestReference, ...alternatives.filter((entry) => noWinRegression(entry, bestReference!))] : alternatives;
  const initial = eligible.sort((a, b) => compareReviewed(a, b, target))[0];
  if (!initial) throw new Error('预算内没有通过合法性检查的候选阵容。');
  // Keep the protected-reference retention contract in fixed search. Explicit
  // refinement or timed defense search can still improve a retained reference.
  const { best, tested } = initial.source ? { best: initial, tested: 0 }
    : await polishBudget(initial, caps, target, canUseRoutes, review, history, checkpoint,
      (count, stage) => progress?.(found.tested + count, stage));
  return { board: best.board, tested: found.tested + tested, review: best.review, searchStats: found.searchStats,
    retainedReference: best.source ?? null };
}
