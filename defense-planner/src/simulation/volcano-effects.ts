import { bodyDistance, towerDistance } from './grid-geometry.ts';
import { statusFrame } from './simulation-math.ts';
import { applyCloud } from './wolf-lifecycle.ts';
import type { CloudTower } from './wolf-lifecycle.ts';

export type Volcano = {
  id: string; anchor: string; x: number; y: number; range: number; period: number;
  ratio: number; cap: number; cloud: number;
};
// Explicit instance data only. Neither landform 12 nor an occupied cell implies a volcano.
export type VolcanoEffects = { sources: readonly Volcano[]; burn: boolean; cloud: boolean };
type VolcanoTarget = {
  index: number; x: number; y: number; data: { width: number }; hp: number; maxHP: number;
  invincible?: boolean; invisibleUntil: number; burn: number;
};
export type VolcanoEvent =
  | { type: 'volcano-burn'; frame: number; anchor: string; wolf: number; power: number; darkUntil: number }
  | { type: 'volcano-cloud'; frame: number; anchor: string; tower: string; until: number };

export function fireVolcanoes(frame: number, effects: VolcanoEffects, wolves: readonly VolcanoTarget[],
    towers: readonly CloudTower[], onEvent?: (e: VolcanoEvent) => void): void {
  // startWave spawns at t=0. MapTimer.action first subtracts cooldown at count=1.
  // Barrier.checkFire resets the full counter and discards the last tick's overshoot.
  if (frame === 0) return;
  for (const v of effects.sources) {
    if (frame % v.period !== 0) continue;
    if (effects.burn) {
      for (const wolf of wolves) {
        if (wolf.hp <= 0 || wolf.invincible || frame < wolf.invisibleUntil
            || bodyDistance(v.x, v.y, wolf) >= v.range) continue;
        const power = Math.min(wolf.maxHP * v.ratio, v.cap) ** 2;
        wolf.burn += power;
        // DARK is a visual filter. Report its decay tick without changing targeting.
        onEvent?.({ type: 'volcano-burn', frame, anchor: v.anchor, wolf: wolf.index, power,
          darkUntil: statusFrame(frame, 2) });
      }
    }
    if (effects.cloud) {
      // Towers fire BEFORE their decay. Even the expiry tick is still blocked.
      const until = statusFrame(frame, v.cloud) + 1;
      for (const tower of towers) {
        if (towerDistance(v.x, v.y, tower) >= v.range) continue;
        applyCloud(tower, until);
        onEvent?.({ type: 'volcano-cloud', frame, anchor: v.anchor, tower: tower.key, until: tower.cloudUntil });
      }
    }
  }
}
