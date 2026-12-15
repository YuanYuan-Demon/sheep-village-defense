import type { BattleWolf, MissingRouteSlot } from './battle-contracts.js';

type ProgressWolf = Pick<BattleWolf, 'index' | 'hp' | 'cloneOf' | 'progress' | 'forwardPositions' | 'descentHeight'>;
export type ProgressSlot = ProgressWolf | MissingRouteSlot;
export type ProgressCounters = { spawned: number; defeated: number; leaks: number };
export type ProgressSnapshot = ProgressCounters & {
  live: Map<number, { hp: number; progress: number; descent: number }>;
};

// Inspect only live, leak-capable wolves near the estimated frame limit.
// Dynamic progress is newly visited forward positions, not repeated replans.
export function progressSnapshot(activeWolves: readonly ProgressSlot[], dynamic: boolean,
  { spawned, defeated, leaks }: ProgressCounters): ProgressSnapshot {
  const live: ProgressSnapshot['live'] = new Map();
  for (const wolf of activeWolves) if (wolf.hp > 0 && 'index' in wolf && !wolf.cloneOf) {
    live.set(wolf.index, { hp: wolf.hp,
      progress: dynamic ? (wolf.forwardPositions?.size ?? 0) : wolf.progress,
      descent: wolf.descentHeight });
  }
  return { live, spawned, defeated, leaks };
}

export function hasProgress(before: ProgressSnapshot, after: ProgressSnapshot): boolean {
  if (after.spawned > before.spawned || after.defeated > before.defeated || after.leaks > before.leaks) return true;
  for (const [index, wolf] of after.live) {
    const prior = before.live.get(index);
    if (!prior || wolf.hp < prior.hp || wolf.progress > prior.progress + .01
        || wolf.descent < prior.descent) return true;
  }
  return false;
}
