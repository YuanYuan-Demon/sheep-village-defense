import { sampleDefaults } from '../evaluation/limits.ts';
import type { EvaluationMap } from '../evaluation/board-constraints.ts';
import type { Checkpoint } from '../evaluation/formal-review.ts';
import type { SearchCaps, SearchRules } from '../evaluation/search-orchestration.ts';
import type { RandomBossWave, WaveSample } from '../evaluation/wave-sampling.ts';
import type { NeighborhoodEntry } from './solver-neighborhoods.ts';

type Validation = { validationCalls: number; validationWaves: number; validationMs: number; validationRejected: number };

// Use the configured sample counts even if the early rejection order may
// rule a layout out sooner. A successful cut still needs a full review.
function probeSizes(caps: SearchCaps) {
  const ordinary = caps.samples ?? sampleDefaults.samples;
  const mixed = caps.randomBossSamples ?? sampleDefaults.randomBossSamples;
  const boss = caps.bossSamples ?? sampleDefaults.bossSamples;
  return {
    commonCount: Math.min(192, Math.ceil(ordinary / 2)),
    mixedCount: Math.min(512, 4 * mixed),
    bossCount: Math.min(256, 4 * boss),
    total: ordinary + mixed + boss,
  };
}

export function priceCutReviews(caps: SearchCaps) {
  const { commonCount, mixedCount, bossCount, total } = probeSizes(caps);
  return 1 + (commonCount + mixedCount + bossCount) / Math.max(1, total);
}

// A wave can be among the hardest for multiple groups. Only count it once.
function roundRobin<T>(groups: T[][], count: number, prefix: T[] = []): T[] {
  const selected = new Set(prefix);
  for (let round = 0; selected.size < count; round++) {
    let found = false;
    for (const group of groups) {
      if (round >= group.length) continue;
      found = true;
      selected.add(group[round]);
      if (selected.size === count) break;
    }
    if (!found) break;
  }
  return [...selected];
}

// Keep an unbiased half sample. For the remaining places, cycle through
// the wolf types to challenge each layout with concentrated packs. Select
// whole generated waves, keeping their original ordering and entrances.
function ordinaryProbes(map: EvaluationMap, caps: SearchCaps, rules: SearchRules) {
  const { commonCount: count } = probeSizes(caps);
  const pool = rules.sampleWaves(map, count * 6, 0x4a8c3d19);
  const groups = new Map<string, { amount: number; wave: WaveSample }[]>();
  for (const wave of pool) {
    const frequency = new Map<string, number>();
    for (const id of wave.order) frequency.set(id, (frequency.get(id) ?? 0) + 1);
    for (const [id, amount] of frequency) {
      const group = groups.get(id);
      if (group) group.push({ amount, wave });
      else groups.set(id, [{ amount, wave }]);
    }
  }
  const sorted = Array.from(groups.values(), group =>
    group.sort((a, b) => b.amount - a.amount).map(item => item.wave));
  return roundRobin(sorted, count, pool.slice(0, Math.floor(count / 2)));
}

// The extra probes challenge cheaper layouts with rare BOSS draws. Preserve
// the full wave (including placement, entrances and combat seed). Neither
// these draws nor the resulting biased success rates enter the formal report.
function mixedProbes(sample: readonly RandomBossWave[], count: number): RandomBossWave[] {
  const groups = new Map<string, RandomBossWave[]>();
  for (const wave of sample) {
    const key = wave.order[wave.randomBossIndex] + '/' + wave.difficulty;
    const bucket = groups.get(key);
    if (bucket) bucket.push(wave);
    else groups.set(key, [wave]);
  }
  return roundRobin([...groups.values()], count);
}

function bossProbes(map: EvaluationMap, caps: SearchCaps, rules: SearchRules) {
  const { mixedCount, bossCount } = probeSizes(caps);
  const draws = map.randomBoss.length > 1 ? 8 * mixedCount : mixedCount;
  const mixed = mixedProbes(rules.sampleRandomBossWaves(map, draws, 0x5e4a12d7), mixedCount);
  const boss = rules.sampleBossWaves(map, bossCount, 0x8b73c3aa);
  const waves: WaveSample[] = [];
  for (let i = 0; i < boss.length || i * 2 < mixed.length; i++) {
    waves.push(...mixed.slice(2 * i, 2 * (i + 1)));
    if (boss[i]) waves.push(boss[i]);
  }
  return waves;
}

function interleavedProbes(map: EvaluationMap, caps: SearchCaps, rules: SearchRules) {
  const bosses = bossProbes(map, caps, rules);
  const ordinary = ordinaryProbes(map, caps, rules);
  const trials: WaveSample[] = [];
  // At the default sample sizes this puts the two kinds of failures
  // within reach early, without changing either set of challenges.
  for (let i = 0; 4 * i < bosses.length || i < ordinary.length; i++) {
    trials.push(...bosses.slice(4 * i, 4 * (i + 1)));
    if (ordinary[i]) trials.push(ordinary[i]);
  }
  return { trials, commonCount: ordinary.length };
}

export function priceCutScreen(map: EvaluationMap, caps: SearchCaps, rules: SearchRules, stats: Validation, checkpoint: Checkpoint) {
  let probes: ReturnType<typeof interleavedProbes> | undefined;
  const failed = Symbol('压价试打失守');
  return async (entry: NeighborhoodEntry) => {
    const started = performance.now();
    const { trials, commonCount } = probes ??= interleavedProbes(map, caps, rules);
    const count = () => { stats.validationWaves++; return checkpoint(); };
    stats.validationCalls++;
    try {
      const run = rules.prepareEvaluator(entry.board, entry.routes);
      const losses: WaveSample[] = [];
      await run(trials, count, undefined, undefined, (wave, test) => {
        if (!test.leaks && !test.pending) return;
        if (wave.bossWave || wave.randomBossIndex !== undefined) {
          // One BOSS loss is sufficient, regardless of prior ordinary losses.
          losses.length = 0;
          losses.push(wave);
        } else {
          losses.push(wave);
          if ((commonCount - losses.length) / commonCount >= rules.target) return;
        }
        // Move the whole rejecting set to the front for the next candidate.
        // Retain order, identity and multiplicity of all other waves.
        for (let i = 0; i < losses.length; i++) {
          const index = trials.indexOf(losses[i], i);
          if (index > i) trials.splice(i, 0, ...trials.splice(index, 1));
        }
        throw failed;
      });
      return true;
    } catch (error) {
      if (error !== failed) throw error;
      stats.validationRejected++;
      return false;
    } finally { stats.validationMs += performance.now() - started; }
  };
}
