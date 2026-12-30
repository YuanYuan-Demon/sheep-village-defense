import B from '../simulation/battle.ts';
import { sampleDefaults, maxSamples } from './limits.ts';
export { sampleDefaults, maxSamples } from './limits.ts';
import type { BattleConfig, BattleResult, TerminationPolicy } from '../simulation/battle-contracts.ts';
import type { Routes } from '../simulation/route-graph.ts';
import { sampleWaves, sampleBossWaves, sampleRandomBossWaves, describeBossWave, waveConfig, replayConfig } from './wave-sampling.ts';
import type { WaveSample, RandomBossWave, BossDescription } from './wave-sampling.ts';
import { maps, canEvaluate } from './board-constraints.ts';
import type { EvaluationBoard, EvaluationMap, SampleLimits } from './board-constraints.ts';
import { stats, addResult } from './evaluation-stats.ts';
import type { EvaluationStats, WinCount } from './evaluation-stats.ts';

export const reviewSeeds = { ordinary: 0x0cb715e1, randomBoss: 0x7efb2dac, boss: 0x9f418f35 };
const sampleKeys = ['samples', 'randomBossSamples', 'bossSamples'] as const;
const goal = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
export type ReviewMode = keyof typeof reviewSeeds;
export type SimulationOptions = { terminationPolicy?: TerminationPolicy };
export type Checkpoint = () => unknown;
export type WaveFailure = (wave: WaveSample, config: BattleConfig) => void;
export type WaveResult = (wave: WaveSample, test: BattleResult) => void;
export type ReviewFailure = (label: string, wave: WaveSample, config: BattleConfig, recentOnly?: boolean) => void;
export type WaveBatchCallback = (label: string, count: number) => Checkpoint | undefined;
export type Evaluator = (waves: readonly WaveSample[], checkpoint?: Checkpoint, result?: EvaluationStats,
  onFailure?: WaveFailure, onResult?: WaveResult, replay?: ReadonlyMap<WaveSample, BattleResult>) => Promise<EvaluationStats>;
export type ReviewReport = { seed: string; stats: EvaluationStats | null;
  randomBoss: { score: number; seed: number; bosses: string[]; stats: EvaluationStats | null };
  boss: BossDescription & { seed: number; stats: EvaluationStats | null } };
// Only canonical prefixes are resumable. Probe-only results are deliberately
// dropped on interruption so a wave cannot contribute twice to the next run.
export type ReviewPrefix = {
  partial?: (EvaluationStats | null)[];
  failed: number[][];
  elapsed: number[];
};
export type ReviewBatch = (board: EvaluationBoard, waves: readonly WaveSample[]) => Promise<BattleResult[]>;
export type ProgressiveOptions = {
  prefix?: ReviewPrefix;
  batch?: ReviewBatch;
  onBatch?: (count: number) => unknown; remainingMs?: () => number;
  onWave?: (partial: (WinCount | null)[], totals: number[]) => void;
  onStage?: (partial: (EvaluationStats | null)[], totals: number[]) => void;
  priorityWaves?: readonly WaveSample[]; onPriority?: () => void;
  orderStage?: (partial: (WinCount | null)[], totals: number[]) => readonly number[];
};
export type Review = {
  (candidate: EvaluationBoard, onWave?: WaveBatchCallback, onFailure?: ReviewFailure): Promise<ReviewReport>;
  progressive: (candidate: EvaluationBoard, order: readonly number[], checkpoint?: Checkpoint,
    onFailure?: ReviewFailure, options?: ProgressiveOptions) => Promise<ReviewReport>;
};

// Diagnostic slots are independent of the eight most recent priority probes.
// A new random boss can displace a duplicate, never the last example of
// another species. Break ties by lane, difficulty and spawn phase, in order.
export function failureSlot(pool: readonly WaveSample[], wave: WaveSample, rule: number, entrances: number): number {
  if (pool.includes(wave)) return -1;
  if (pool.length < 8) return pool.length;
  if (wave.randomBossIndex === undefined) return -1;
  const keys = [...pool, wave].map(w => {
    const i = w.randomBossIndex!;
    const lane = rule !== 0 && w.soloEntrance !== undefined ? w.soloEntrance
      : rule < 0 ? Math.floor((w.entranceRolls[i] ?? 0) * entrances)
      : Math.floor(i / (rule || 1)) % entrances;
    const species = w.order[i], route = species + '/' + lane, level = route + '/' + w.difficulty;
    return [species, route, level, level + '/' + Math.floor(3 * i / w.order.length)];
  });
  // Remove the most redundant of the nine. Counts in base 10 encode
  // lexicographic order. On an exact tie discard the newest wave.
  const counts = new Map<string, number>();
  for (const row of keys) for (const k of row) counts.set(k, (counts.get(k) ?? 0) + 1);
  const redundancy = keys.map(row => row.reduce((n, k) => n * 10 + counts.get(k)!, 0));
  const index = redundancy.lastIndexOf(Math.max(...redundancy));
  return index === pool.length ? -1 : index;
}

// Use the very same sampler, route validation and wave configuration as formal review.
export function prepareTraceReview(board: EvaluationBoard, mode: ReviewMode, count: number, { terminationPolicy = 'adaptive' }: SimulationOptions = {}) {
  const samplers = { ordinary: sampleWaves, randomBoss: sampleRandomBossWaves, boss: sampleBossWaves };
  if (!Object.hasOwn(samplers, mode)) throw new Error('无效的追踪波型');
  if (!Number.isInteger(count) || count < 1 || count > maxSamples) throw new Error('无效的追踪样本数');
  const map = maps[board.scenario.map];
  const plan = B.prepare(board, canEvaluate(board));
  const config = { ...waveConfig(board, map), terminationPolicy };
  const seed = reviewSeeds[mode];
  const waves = samplers[mode](map, count, seed);
  let unavailableReason: 'missing-boss-data' | 'no-boss-wave' | 'no-random-boss' | null = null;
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

export function prepareEvaluator(board: EvaluationBoard, routes?: Routes, { terminationPolicy = 'adaptive' }: SimulationOptions = {}): Evaluator {
  const map = maps[board.scenario.map];
  const plan = B.prepare(board, routes);
  const config = { ...waveConfig(board, map), terminationPolicy };
  return async (waves, checkpoint, result = stats(), onFailure, onResult, replay) => {
    for (const wave of waves) {
      // Earlier priority probes are incorporated in canonical order without
      // rerunning the battle or counting another completed simulation.
      if (replay?.has(wave)) {
        const cached = replay.get(wave)!;
        addResult(result, cached);
        if (onFailure && (cached.leaks || cached.pending)) onFailure(wave, replayConfig(config, map, wave));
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

export async function evaluate(board: EvaluationBoard, waves: readonly WaveSample[], checkpoint?: Checkpoint) {
  return prepareEvaluator(board, canEvaluate(board))(waves, checkpoint);
}

export async function evaluateBoss(board: EvaluationBoard, checkpoint?: Checkpoint, count = sampleDefaults.bossSamples) {
  const map = maps[board.scenario.map];
  const seed = reviewSeeds.boss;
  const waves = sampleBossWaves(map, count, seed);
  return { ...describeBossWave(map), seed, stats: waves.length ? await evaluate(board, waves, checkpoint) : null };
}

export function prepareBossBattle(board: EvaluationBoard) {
  const map = maps[board.scenario.map];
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

export function describeRandomBoss(board: EvaluationBoard, map: EvaluationMap, waves: readonly RandomBossWave[]) {
  return {
    score: Math.min(board.scenario.score, map.scoreMax - 1),
    seed: reviewSeeds.randomBoss,
    bosses: [...new Set(waves.map(({ order, randomBossIndex }) => order[randomBossIndex]))],
  };
}

export async function evaluateRandomBoss(board: EvaluationBoard, checkpoint?: Checkpoint, count = sampleDefaults.randomBossSamples) {
  const map = maps[board.scenario.map];
  const waves = sampleRandomBossWaves(map, count, reviewSeeds.randomBoss);
  return { ...describeRandomBoss(board, map, waves), stats: waves.length ? await evaluate(board, waves, checkpoint) : null };
}

export function prepareReview(board: EvaluationBoard, limits?: SampleLimits, simulationOptions?: SimulationOptions): Review {
  const counts = { ...sampleDefaults, ...limits };
  for (const key of sampleKeys) {
    if (!Number.isInteger(counts[key]) || counts[key] < (key === 'samples' ? 1 : 0) || counts[key] > maxSamples) {
      throw new Error('波次样本数无效。');
    }
  }
  const map = maps[board.scenario.map];
  const ordinary = sampleWaves(map, counts.samples, reviewSeeds.ordinary);
  const mixed = sampleRandomBossWaves(map, counts.randomBossSamples, reviewSeeds.randomBoss);
  const final = sampleBossWaves(map, counts.bossSamples, reviewSeeds.boss);
  const review = async (candidate: EvaluationBoard, onWave?: WaveBatchCallback, onFailure?: ReviewFailure): Promise<ReviewReport> => {
    const routes = canEvaluate(candidate);
    const run = prepareEvaluator(candidate, routes, simulationOptions);
    const batch = (label: string, waves: readonly WaveSample[]) => waves.length ? run(waves, onWave?.(label, waves.length), undefined,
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
  let reviewPositions: Map<WaveSample, number>[] | undefined;
  review.progressive = async (candidate: EvaluationBoard, order: readonly number[], checkpoint?: Checkpoint, onFailure?: ReviewFailure, {
    onWave, onStage, priorityWaves = [], onPriority, orderStage, prefix, batch, onBatch, remainingMs,
  }: ProgressiveOptions = {}): Promise<ReviewReport> => {
    const routes = canEvaluate(candidate);
    const run = prepareEvaluator(candidate, routes, simulationOptions);
    const groups: readonly WaveSample[][] = [ordinary, mixed, final];
    const labels = ['普通波', '随机 BOSS 混合波', '关底 BOSS'];
    const totals = groups.map((waves) => waves.length);
    const partial = prefix?.partial ?? groups.map((waves) => waves.length ? stats() : null);
    const actual = partial.map(value => value && { waves: value.waves, wins: value.wins });
    let remaining = goal(totals) - goal(actual.map(value => value?.waves ?? 0));
    const replay = groups.map(() => new Map<WaveSample, BattleResult>());
    const config = { ...waveConfig(candidate, map), terminationPolicy: simulationOptions?.terminationPolicy ?? 'adaptive' as const };
    const simulationFor = (wave: WaveSample) => replayConfig(config, map, wave);
    if (prefix) {
      prefix.partial = partial;
      reviewPositions ??= groups.map(waves => new Map(waves.map((wave, index) => [wave, index])));
      for (const [index, group] of groups.entries()) {
        // Rebind failures to this review's WaveSample identities. Preserve the
        // selected eight for diagnosis and the latest eight for priority probes.
        const count = partial[index]?.waves ?? 0;
        prefix.failed[index] = prefix.failed[index].filter(i => i < count);
        for (const [slot, i] of prefix.failed[index].entries()) {
          onFailure?.(labels[index], group[i], simulationFor(group[i]), slot >= 8);
        }
      }
    }
    const remember = (index: number): WaveFailure => (wave, simulation) => {
      if (prefix) {
        const ids = prefix.failed[index];
        const id = reviewPositions![index].get(wave)!;
        if (index === 1 && ids.length >= 8) {
          if (ids.length === 8) ids.push(...ids);
          const slot = failureSlot(ids.slice(0, 8).map(i => mixed[i]), wave, map.entranceRule, routes.ground.length);
          if (slot >= 0) ids[slot] = id;
        }
        ids.push(id);
        if (ids.length > 16) ids.splice(8, 1);
      }
      onFailure?.(labels[index], wave, simulation);
    };
    function observed(index: number, priority = false): WaveResult {
      return (wave, test) => {
        if (priority) {
          replay[index].set(wave, test);
          onPriority?.();
        }
        const current = actual[index]!;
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
        const began = prefix ? performance.now() : 0;
        try {
          await extend(index, limit, current);
        } finally {
          if (prefix) prefix.elapsed[index] += performance.now() - began;
        }
        if (remaining) onStage?.(partial, totals);
      }
    }

    async function extend(index: number, limit: number, current: EvaluationStats) {
      // A tight family must not wait behind probes from a looser family.
      // Probe each family just before its first canonical prefix.
      if (limit === 16 && requested.length) {
        const positions = reviewPositions![index];
        const probes = requested.filter(wave => (positions.get(wave) ?? -1) >= current.waves)
          .sort((a, b) => positions.get(a)! - positions.get(b)!);
        // Record diagnostics when the probe enters the canonical prefix.
        // A timeout must not evict a committed failure with a future probe.
        if (probes.length) await run(probes, checkpoint, stats(), undefined, observed(index, true));
      }
      const waves = groups[index].slice(current.waves, limit);
      if (!batch || !onBatch || requested.length || onWave || onStage || simulationOptions?.terminationPolicy === 'legacy') {
        await run(waves, checkpoint, current, remember(index), observed(index), replay[index]);
        return;
      }
      // Only an unscreened first review can run ahead. A batch is committed
      // atomically in sample order, then time and cancellation are checked.
      const failed = remember(index), record = observed(index);
      let elapsed = prefix?.elapsed[index] ?? 0;
      for (let offset = 0; offset < waves.length;) {
        const began = performance.now();
        const perWave = current.waves && elapsed / current.waves;
        const size = perWave && remainingMs ? Math.max(1, Math.min(8, Math.floor(remainingMs() / perWave))) : 8;
        const chunk = waves.slice(offset, offset + size);
        const results = await batch(candidate, chunk);
        if (results.length !== chunk.length) throw new Error('并行复测返回的波次数不完整。');
        for (const [i, wave] of chunk.entries()) {
          const test = results[i];
          addResult(current, test);
          if (test.leaks || test.pending) failed(wave, simulationFor(wave));
          record(wave, test);
        }
        elapsed += performance.now() - began;
        offset += chunk.length;
        await onBatch(chunk.length);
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

export function evaluateLayout(board: EvaluationBoard, onWave?: WaveBatchCallback, simulationOptions?: SimulationOptions) {
  return prepareReview(board, board.limits, simulationOptions)(board, onWave);
}
