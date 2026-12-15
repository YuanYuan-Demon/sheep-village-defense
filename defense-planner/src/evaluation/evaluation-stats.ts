import type { BattleResult } from '../simulation/battle-contracts.ts';

export type WinCount = { waves: number; wins: number };
export type ResidualStats = Partial<Pick<BattleResult, 'bossLeaks' | 'leaks' | 'leakHP' | 'pending' | 'pendingUnits' | 'pendingBosses' | 'pendingHP'>>;
export type ModeStats = WinCount & ResidualStats & { margin?: number };
export type EvaluationStats = WinCount & {
  pending: number; leaks: number; leakHP: number; margin: number;
  pendingUnits: number; pendingBosses: number; pendingHP: number; pendingProgress: number;
  frameLimitWaves: number; noProgressWaves: number; extendedWaves: number; extendedFrames: number;
  simulatedFrames: number; longestBattleFrames: number; bossLeaks?: number;
};
// Some historical/test results predate residual and extension fields.
export type ResultForStats = Pick<BattleResult, 'leaks' | 'pending' | 'leakHP' | 'minMargin'> & Partial<BattleResult>;

export function stats(): EvaluationStats {
  return { waves: 0, wins: 0, pending: 0, leaks: 0, leakHP: 0, margin: Infinity,
    pendingUnits: 0, pendingBosses: 0, pendingHP: 0, pendingProgress: 0, frameLimitWaves: 0,
    noProgressWaves: 0, extendedWaves: 0, extendedFrames: 0, simulatedFrames: 0, longestBattleFrames: 0 };
}

export function addResult(result: EvaluationStats, test: ResultForStats): void {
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

export function confidence({ wins, waves }: WinCount): [number, number] {
  const p = wins / waves;
  const z = 1.96;
  const correction = z * z / waves;
  const mid = (p + correction / 2) / (1 + correction);
  const radius = z / (1 + correction) * Math.sqrt((p * (1 - p) + correction / 4) / waves);
  return [Math.max(0, mid - radius), Math.min(1, mid + radius)];
}
