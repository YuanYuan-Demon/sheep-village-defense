import type { WinCount, ResidualStats, ModeStats, EvaluationStats } from './evaluation-stats.ts';
import type { ReviewMode, ReviewReport } from './formal-review.ts';

export type Modes = readonly (ModeStats | null | undefined)[];
export type DefenseObjective = (modes: Modes, target: number) => { worst: number; total: number };
export type CandidateScore = { modes: Modes; cost: number };
export type ReviewedCandidate = { review: ReviewReport; cost: number };

export const passed = (stats: WinCount): number => stats.wins / stats.waves;
const margin = (stats: ModeStats) => stats.wins ? stats.margin! : 0;

// A leaked unit and an unresolved unit are both surviving threats.
// Legacy or mocked statistics lack pendingUnits; pending (unfinished wave
// count) is then only a conservative lower bound, never known HP.
export function residualThreat(stats: ResidualStats): [number, number, number] {
  return [
    (stats.bossLeaks ?? 0) + (stats.pendingBosses ?? 0),
    (stats.leaks ?? 0) + (stats.pendingUnits ?? stats.pending ?? 0),
    (stats.leakHP ?? 0) + (stats.pendingHP ?? 0),
  ];
}

export function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

export function residualRates(stats: Modes): number[] {
  const rates = [0, 0, 0];
  for (const wave of stats) if (wave?.waves) residualThreat(wave).forEach((v, i) => { rates[i] += v / wave.waves; });
  return rates;
}

export function defenseKey(stats: Modes, target: number, cost: number, defenseObjective: DefenseObjective, economy = false): number[] {
  const { worst, total } = defenseObjective(stats, target);
  const losses = stats.filter((w): w is ModeStats => Boolean(w?.waves)).reduce((sum, w) => sum + 1 - passed(w), 0);
  const detail = residualRates(stats);
  // Deficits precede all other objectives. Only a formally feasible
  // economy candidate may put cost ahead of residual defense.
  return [worst, total, ...(economy && !worst ? [cost, losses, ...detail] : [losses, ...detail, cost])];
}

export function compareDefense(a: ModeStats, b: ModeStats): number {
  return passed(b) - passed(a) || compareKeys(residualThreat(a), residualThreat(b))
    || (margin(a) < margin(b) ? 1 : margin(a) > margin(b) ? -1 : 0);
}

// The user target applies to ordinary waves. Enabled BOSS modes aim for zero leaks.
// Compare equal sample sets; absent modes are excluded, never counted as successes.
function modeDeficits(modes: Modes, target: number): number[] {
  return modes.map((stats, i) => stats?.waves ? Math.max(0, (i === 0 ? target : 1) - stats.wins / stats.waves) : 0);
}

export function weakestMode(modes: Modes, target: number): ReviewMode | undefined {
  const deficits = modeDeficits(modes, target);
  const worst = Math.max(0, ...deficits);
  return worst ? (['ordinary', 'randomBoss', 'boss'] as const)[deficits.indexOf(worst)] : undefined;
}

export function defenseObjective(modes: Modes, target: number): { worst: number; total: number } {
  const deficits = modeDeficits(modes, target);
  return { worst: Math.max(0, ...deficits), total: deficits.reduce((a, b) => a + b, 0) };
}

// Both exact training and formal acceptance use the same objective key.
// The defense mode still requires per-family win non-regression at its
// acceptance boundary; economy may trade modes under the shared deficits.
export function compareCandidates(a: CandidateScore, b: CandidateScore, target: number): number {
  return compareKeys(defenseKey(a.modes, target, a.cost, defenseObjective),
    defenseKey(b.modes, target, b.cost, defenseObjective));
}

export function compareEconomy(a: CandidateScore, b: CandidateScore, target: number): number {
  return compareKeys(defenseKey(a.modes, target, a.cost, defenseObjective, true),
    defenseKey(b.modes, target, b.cost, defenseObjective, true));
}

export const defenseModes = (review: ReviewReport): EvaluationStats[] => [review.stats, review.randomBoss.stats, review.boss.stats].filter((s): s is EvaluationStats => Boolean(s));

export const reviewModes = (review: ReviewReport) => [review.stats, review.randomBoss.stats, review.boss.stats];
export function compareReviewed(a: ReviewedCandidate, b: ReviewedCandidate, target: number): number {
  return compareCandidates({ cost: a.cost, modes: reviewModes(a.review) }, { cost: b.cost, modes: reviewModes(b.review) }, target);
}

export function noWinRegression(candidate: ReviewedCandidate, incumbent: ReviewedCandidate): boolean {
  return reviewModes(incumbent.review).every((before, index) => {
    const after = reviewModes(candidate.review)[index];
    return !before || Boolean(after && after.waves === before.waves && after.wins >= before.wins);
  });
}

export function improvesReviewed(candidate: ReviewedCandidate, incumbent: ReviewedCandidate, target: number): boolean {
  return noWinRegression(candidate, incumbent) && compareReviewed(candidate, incumbent, target) < 0;
}

export function improvesRefinement(candidate: ReviewReport, incumbent: ReviewReport): boolean {
  return improvesByMode(defenseModes(candidate), defenseModes(incumbent));
}

// Assume every remaining wave wins without adding threats or decreasing
// the minimum margin. Rejection only: never accept based on this bound.
export function optimisticModes(partial: (EvaluationStats | null)[], totals: number[]): (EvaluationStats | null)[] {
  return partial.map((m, i) => m && ({
    ...m, waves: totals[i], wins: m.wins + totals[i] - m.waves,
  }));
}

export function canImproveRefinement(partial: (EvaluationStats | null)[], incumbent: ReviewReport): boolean {
  const totals = reviewModes(incumbent).map(mode => mode?.waves ?? 0);
  const after = optimisticModes(partial, totals).filter((m): m is EvaluationStats => m !== null);
  return improvesByMode(after, defenseModes(incumbent));
}

function improvesByMode(after: EvaluationStats[], before: EvaluationStats[]): boolean {
  const vectors = (stats: EvaluationStats) => [stats.wins, ...residualThreat(stats).map(n => -n)];
  for (let metric = 0; metric < 4; metric++) {
    const values = after.map((stats, index) => vectors(stats)[metric] - vectors(before[index])[metric]);
    if (values.some((value) => value < 0)) return false;
    if (values.some((value) => value > 0)) return true;
  }
  return before.every((stats) => stats.wins === stats.waves)
    && Math.min(...after.map((stats) => stats.margin)) > Math.min(...before.map((stats) => stats.margin)) + .01;
}

// The optional Wilson bound is a heuristic only; references and periodic
// exploration bypass it. No statistical estimate is used for final acceptance.
export function screeningModes(partial: Modes, totals: readonly number[], statistical = false): (WinCount | null)[] {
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

export function cannotImprove(modes: Modes, incumbent: Modes, target: number, economy: boolean): boolean {
  if (!economy) return incumbent.some((item, i) => item && modes[i] && modes[i]!.wins < item.wins);
  const possible = defenseObjective(modes, target);
  const current = defenseObjective(incumbent, target);
  return possible.worst > current.worst + 1e-12
    || (Math.abs(possible.worst - current.worst) <= 1e-12 && possible.total > current.total + 1e-12);
}

// Prioritize families with the smallest remaining loss allowance. In economy
// mode use the incumbent's worst target deficit for ordering only; rejection
// still uses the shared lexicographic deficit bound.
export function reviewOrder(partial: Modes, totals: readonly number[], incumbent: Modes | null | undefined, target: number, economy: boolean): number[] {
  const worst = economy && incumbent ? defenseObjective(incumbent, target).worst : 0;
  const slack = (i: number) => {
    if (!totals[i]) return Infinity;
    if (!incumbent?.[i]) return totals[i];
    const allowance = economy
      ? totals[i] * (1 - Math.max(0, (i === 0 ? target : 1) - worst))
      : totals[i] - incumbent[i]!.wins;
    return allowance - (partial[i]!.waves - partial[i]!.wins);
  };
  return [1, 2, 0].sort((a, b) => slack(a) - slack(b));
}
