import { distance } from './grid-geometry.ts';
import { statusFrame, toFrames } from './simulation-math.ts';
import type { PathShift } from './shift-motion.ts';
import type { PoisonEffect, Curse, Shield, SoulLink, CastingState } from './damage-status.ts';

export type LifecycleData = {
  burst?: readonly number[];
  reborn?: readonly string[];
  revive?: readonly number[];
};
export type LifecycleWolf<W> = CastingState & {
  id: string; boss: boolean; data: LifecycleData; hp: number; maxHP: number;
  x: number; y: number; finish: number; progress: number;
  revives: number; awaitingRevive?: boolean; shift?: PathShift | null;
  cloneOf?: W; clones?: W[]; linkGeneration?: number;
  speed: number; speedSub: number; poison: PoisonEffect[]; burn: number; curse: Curse | null;
  stunnedUntil: number; silencedUntil: number; frightenedUntil: number;
  invisibleUntil: number; sprintUntil: number; tauntUntil: number;
  shields?: Shield[] | null; soulLink?: SoulLink<W> | null;
};
export type CloudTower = { key: string; x: number; y: number; cloudUntil: number; combo?: unknown };
// BaseUnit.addStatus(CLOUD) calls Tower.rest, which cancels pending combo shots.
export function applyCloud(tower: CloudTower, until: number): void {
  tower.cloudUntil = Math.max(tower.cloudUntil, until);
  tower.combo = null;
}

export type DeathState<W> = { wolf: W; burstAt: number; rebornAt: number; reviveAt: number };
export type LifecycleEvent =
  | { frame: number; type: 'defeat'; wolf: number; id: string; boss: boolean; progress: number; finish: number }
  | { frame: number; type: 'clone-end' | 'burst' | 'reborn'; wolf: number }
  | { frame: number; type: 'death'; wolf: number; x: number; y: number }
  | { frame: number; type: 'cloud'; wolf: number; tower: string; until: number }
  | { frame: number; type: 'revive'; wolf: number; hp: number };
export type LifecycleSink = (event: LifecycleEvent) => void;
export type LifecycleDependencies<W extends LifecycleWolf<W>> = {
  cloudTargets: readonly CloudTower[];
  paths: {
    clear: (wolf: W, frame: number, reason: 'clone-end' | 'death') => void;
    plan: (wolf: W, frame: number, reason: 'revive') => void;
  } | null;
  removeAlive: () => void;
  recordDefeat: (wolf: W) => void;
  spawnReborn: (wolf: W, frame: number) => void;
  onEvent?: LifecycleSink;
};

export function createWolfLifecycle<W extends LifecycleWolf<W>>({
  cloudTargets, paths, removeAlive, recordDefeat, spawnReborn, onEvent,
}: LifecycleDependencies<W>) {
  const dying: DeathState<W>[] = [];

  function defeat(wolf: W, frame: number): void {
    removeAlive();
    recordDefeat(wolf);
    onEvent?.({ frame, type: 'defeat', wolf: wolf.index, id: wolf.id, boss: wolf.boss, progress: wolf.progress, finish: wolf.finish });
  }

  function discardClone(wolf: W, frame: number): void {
    paths?.clear(wolf, frame, 'clone-end');
    wolf.hp = 0;
    removeAlive();
    onEvent?.({ frame, type: 'clone-end', wolf: wolf.index });
  }

  function clearDependents(wolf: W, frame: number): void {
    wolf.linkGeneration = (wolf.linkGeneration ?? 0) + 1;
    for (const clone of wolf.clones ?? []) if (clone.hp > 0) discardClone(clone, frame);
  }

  function die(wolf: W, frame: number): void {
    if (wolf.cloneOf) {
      discardClone(wolf, frame);
      return;
    }
    paths?.clear(wolf, frame, 'death');
    wolf.shift = null;
    clearDependents(wolf, frame);
    const { burst, reborn, revive } = wolf.data;
    if (!burst && !reborn && !wolf.revives) {
      defeat(wolf, frame);
      return;
    }
    wolf.awaitingRevive = Boolean(revive && wolf.revives && !reborn);
    dying.push({ wolf, burstAt: burst ? statusFrame(frame, .5) : Infinity,
      rebornAt: reborn ? statusFrame(frame, 5) : Infinity,
      reviveAt: revive && wolf.revives ? statusFrame(frame, 8) : Infinity });
    onEvent?.({ frame, type: 'death', wolf: wolf.index, x: wolf.x, y: wolf.y });
  }

  function sealTower(tower: CloudTower, wolf: W, frame: number, duration: number): void {
    applyCloud(tower, frame + toFrames(duration));
    onEvent?.({ frame, type: 'cloud', wolf: wolf.index, tower: tower.key, until: tower.cloudUntil });
  }

  function settleDeaths(frame: number): void {
    for (let index = 0; index < dying.length;) {
      const state = dying[index];
      const { wolf, rebornAt, reviveAt } = state;
      if (frame === state.burstAt) {
        // A finite burst deadline is created only for a wolf with this skill.
        const [radius, duration] = wolf.data.burst!;
        onEvent?.({ frame, type: 'burst', wolf: wolf.index });
        for (const tower of cloudTargets) {
          if (distance(wolf.x, wolf.y, tower.x, tower.y) <= radius / 1000) sealTower(tower, wolf, frame, duration);
        }
        state.burstAt = Infinity;
        if (rebornAt === Infinity && reviveAt === Infinity) {
          defeat(wolf, frame);
          dying.splice(index, 1);
          continue;
        }
      }
      if (frame === rebornAt) {
        onEvent?.({ frame, type: 'reborn', wolf: wolf.index });
        defeat(wolf, frame);
        spawnReborn(wolf, frame);
      } else if (frame === reviveAt) {
        wolf.revives--;
        wolf.awaitingRevive = false;
        wolf.hp = Math.max(1, Math.floor(wolf.maxHP * wolf.data.revive![1]));
        wolf.speed = wolf.speedSub = 0;
        wolf.poison.length = 0;
        wolf.burn = 0;
        wolf.curse = null;
        wolf.stopped = 0;
        wolf.stunnedUntil = wolf.silencedUntil = wolf.frightenedUntil = 0;
        wolf.castAt = -1;
        wolf.casting = null;
        wolf.castStatusTime = 0;
        wolf.invisibleUntil = wolf.sprintUntil = wolf.tauntUntil = 0;
        wolf.shields = wolf.soulLink = null;
        paths?.plan(wolf, frame, 'revive');
        onEvent?.({ frame, type: 'revive', wolf: wolf.index, hp: wolf.hp });
      } else {
        index++;
        continue;
      }
      dying.splice(index, 1);
    }
  }

  return { dying: dying as readonly DeathState<W>[], die, discardClone, clearDependents, sealTower, settleDeaths };
}
