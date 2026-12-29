import { maps } from './board-constraints.ts';
import type { EvaluationBoard } from './board-constraints.ts';
import { reviewModes } from './defense-objective.ts';
import { prepareEvaluator, sampleDefaults } from './formal-review.ts';
import type { Checkpoint, ReviewReport } from './formal-review.ts';
import { sampleRandomBossWaves } from './wave-sampling.ts';

const batchSize = sampleDefaults.randomBossSamples;
const marginCap = 10;
const firstSeed = 0xa968fa00; // Separate from training, validation and formal review.
type Reviewed = { board: EvaluationBoard; review: ReviewReport; cost: number };
export type Finalist<T> = { entry: T; batchMs: number };
type Score = { cost: number; perfect: number; wins: number; pending: number; tailMargin: number };
export type TieBreak = {
  candidates: number; batches: number; batchSize: number; simulatedWaves: number;
  changed: boolean; original: Score; selected: Score;
};

// Called once per distinct, fully reviewed layout. Keep the current formal
// winner even if it would fall outside the shortlist by minimum kill margin.
export function nominate<T extends Reviewed>(pool: Finalist<T>[], entry: T, best: T, mixedMs: number) {
  if (!reviewModes(entry.review).every(s => s && s.waves > 0 && s.wins === s.waves)) return;
  pool.push({ entry, batchMs: mixedMs * batchSize / entry.review.randomBoss.stats!.waves });
  pool.sort((a, b) => Number(b.entry === best) - Number(a.entry === best)
    || b.entry.review.randomBoss.stats!.margin - a.entry.review.randomBoss.stats!.margin
    || a.entry.cost - b.entry.cost);
  if (pool.length > 4) pool.length = 4;
}

// A formal winner already at the margin cap has less to gain from extra
// batches. Keep searching for a cheaper winner until one batch plus slack.
export function decisionTime<T extends Reviewed>(pool: Finalist<T>[], started: number, deadline: number): number {
  if (pool.length < 2) return Infinity;
  const earliest = started + (deadline - started) * .75;
  if (pool[0].entry.review.randomBoss.stats!.margin < marginCap) return earliest;
  const batchMs = pool.reduce((sum, finalist) => sum + finalist.batchMs, 0);
  return batchMs ? Math.max(earliest, deadline - batchMs * 1.15) : earliest;
}

// Estimate a common batch from observed mixed review time. When time is
// scarce keep fewer opponents, or leave the remainder to ordinary search.
export function fitFinalists<T>(pool: Finalist<T>[], remainingMs: number): T[] {
  const entries: T[] = [];
  for (const { entry, batchMs } of pool) {
    if (batchMs > remainingMs) {
      if (!entries.length) break;
      continue;
    }
    entries.push(entry);
    remainingMs -= batchMs;
  }
  return entries;
}

function compare(a: Score, b: Score, batches: number) {
  // Never pay more for a margin difference alone when both won every wave.
  if (a.perfect === batches && b.perfect === batches) return a.cost - b.cost || b.tailMargin - a.tailMargin;
  return b.perfect - a.perfect || b.wins - a.wins || b.tailMargin - a.tailMargin || a.cost - b.cost;
}

export async function breakTie<T extends Reviewed>(entries: T[], check: Checkpoint, expired: symbol) {
  const map = maps[entries[0].board.scenario.map];
  const trials = entries.map(entry => ({
    entry, run: prepareEvaluator(entry.board), margins: [] as number[],
    score: { cost: entry.cost, perfect: 0, wins: 0, pending: 0, tailMargin: 0 },
  }));
  let batches = 0, simulatedWaves = 0;
  const tick = () => { simulatedWaves++; return check(); };
  try {
    for (;;) {
      await check();
      const waves = sampleRandomBossWaves(map, batchSize, firstSeed + batches);
      const completed = [];
      for (const trial of trials) {
        const margins: number[] = [];
        const stats = await trial.run(waves, tick, undefined, undefined, (_, test) => {
          margins.push(test.pending || test.leaks ? 0 : Math.max(0, Math.min(marginCap, test.minMargin)));
        });
        completed.push({ trial, stats, margins });
      }
      // A deadline during any finalist discards this entire batch for all.
      await check();
      for (const { trial, stats, margins } of completed) {
        trial.score.perfect += Number(stats.wins === batchSize);
        trial.score.wins += stats.wins;
        trial.score.pending += stats.pending;
        trial.margins.push(...margins);
      }
      batches++;
    }
  } catch (error) {
    if (error !== expired) throw error;
  }

  let winner = trials[0];
  if (batches) {
    const count = Math.ceil(batches * batchSize * .05);
    for (const trial of trials) {
      const tail = trial.margins.sort((a, b) => a - b).slice(0, count);
      trial.score.tailMargin = tail.reduce((sum, value) => sum + value, 0) / count;
      if (compare(trial.score, winner.score, batches) < 0) winner = trial;
    }
  }
  const summary: TieBreak = { candidates: entries.length, batches, batchSize, simulatedWaves,
    changed: winner !== trials[0], original: trials[0].score, selected: winner.score };
  return { winner: winner.entry, summary };
}
