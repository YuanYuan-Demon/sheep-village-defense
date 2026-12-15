import { distance } from './grid-geometry.ts';
import { canWalk } from './terrain.ts';
import type { GridBoard } from './terrain.ts';
import type { DamageTower } from './damage-status.ts';
import type { PiercingLane } from './tower-attributes.ts';
import type { CombatTarget } from './tower-combat.ts';

export type ProjectileTarget = CombatTarget & { bottom: number; height: number };
export type ProjectileTower = DamageTower & {
  damage: number; range: number; speed: number; height: number; arc: number;
  magic: boolean; cannon: boolean; guide?: readonly number[] | null;
  projectileRadius: number; splashRadius: number; splashMultiplier: number; pierceHits?: number;
};
type ProjectileState<W, T> = {
  tower: T; wolf: W; x: number; y: number; z: number; vz: number;
  active: boolean; id: number | undefined; age: number;
};
export type OrdinaryProjectile<W, T> = ProjectileState<W, T> & {
  angle: number; speed: number; vx: number; vy: number;
};
export type PiercingProjectile<W, T> = ProjectileState<W, T> & {
  dx: number; dy: number; travelSub: number; hit: Set<W>;
};
export type ProjectileEvent =
  | { frame: number; type: 'projectile-state'; tower: string; projectile: number | undefined; target: number;
      x: number; y: number; z: number; vz: number; age: number; active: boolean }
  | { frame: number; type: 'impact' | 'projectile-expired'; tower: string; x: number; y: number; age: number;
      wolf?: number; projectile?: number };
export type ProjectileDependencies<W extends ProjectileTarget, T extends ProjectileTower> = {
  board: GridBoard; activeWolves: readonly W[];
  attack: (wolf: W, damage: number, frame: number, tower: T, multiplier: number,
    source: 'direct' | 'splash', angle?: number, groundAttack?: boolean) => void;
  dynamic: boolean; traceProjectiles: boolean; cannonLifetime?: number;
  onEvent?: (event: ProjectileEvent) => void;
};

const projectileGuideFrames = 50; // Flash MAX_LIFE_FRAME
const unlimitedRange = 0x7fffffff / 1000; // AS3 int.MAX_VALUE in grid units
const projectileMaxHeight = 5;
const projectileFallThreshold = -.007;

export function createProjectiles<W extends ProjectileTarget,T extends ProjectileTower>({
  board, activeWolves, attack, dynamic, traceProjectiles, cannonLifetime, onEvent,
}: ProjectileDependencies<W,T>) {
  const bullets: OrdinaryProjectile<W,T>[] = [];
  const piercingBullets: PiercingProjectile<W,T>[] = [];
  let projectileId = 0;

  function fire(tower: T, wolf: W, spread = 0): void {
    const length = distance(tower.x, tower.y, wolf.x, wolf.y);
    const angle = Math.atan2(wolf.y - tower.y, wolf.x - tower.x) + spread;
    // Bullet.sourceSubPos: steep trajectories start at the center.
    const offset = tower.arc < projectileFallThreshold ? 0 : tower.magic ? .175 : .35;
    const speed = tower.speed * Math.min(1, length / 2) * (1 + (tower.guide?.[1] ?? 0));
    const ticks = Math.max(.001, length / speed);
    // Tower.fire limits upward speed before initBullet offsets the origin.
    const vz = Math.min((wolf.bottom + wolf.height / 2 - tower.height - .5 * tower.arc * ticks * ticks) / ticks,
      -tower.arc * projectileGuideFrames);
    bullets.push({
      tower, wolf, x: tower.x + Math.cos(angle) * offset, y: tower.y + Math.sin(angle) * offset,
      z: tower.height, vz, active: true, id: traceProjectiles ? ++projectileId : undefined,
      angle, speed, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0,
    });
  }

  function launchPiercing(tower: T, target: W, aim: PiercingLane): void {
    // Negative-range Tower.fire bypasses initBullet/sourceSubPos; this projectile
    // follows the separately calibrated center-origin wave lifecycle.
    piercingBullets.push({ tower, wolf: target, dx: aim.dx, dy: aim.dy,
      x: tower.x, y: tower.y, z: tower.height, vz: 0, travelSub: 0,
      age: 0, active: true, id: traceProjectiles ? ++projectileId : undefined, hit: new Set() });
  }

  function splash(bullet: OrdinaryProjectile<W,T>, frame: number, directHit?: W): void {
    const { tower, x, y, z } = bullet;
    // Wave.getMonsterList allows hidden wolves and uses the actual vertical interval.
    // Monster.isInternally uses a strict upper radius, unlike direct collision.
    const radius = Math.round(tower.splashRadius * 1000);
    const targets = activeWolves.filter((wolf) => {
      if (wolf === directHit || wolf.hp <= 0 || wolf.invincible
          || z < wolf.bottom || z > wolf.bottom + wolf.height) return false;
      const range = Math.trunc(Math.trunc(distance(x, y, wolf.x, wolf.y) * 1000) - wolf.data.width / 3);
      return range < radius;
    });
    for (const wolf of targets) attack(wolf, tower.damage, frame, tower, tower.splashMultiplier, 'splash', bullet.angle);
  }

  function steer(bullet: OrdinaryProjectile<W,T>): void {
    const { tower, wolf } = bullet;
    const [ratio, , acceleration] = tower.guide!;
    // stepMove accelerates even if updateDir returns early.
    bullet.speed += acceleration / 1000;
    if (ratio >= 1) {
      bullet.angle = Math.atan2(wolf.y - bullet.y, wolf.x - bullet.x);
    } else if (ratio !== 0) {
      if (wolf.hp <= 0) {
        // updateDir 205–228: finite range returns with the old heading.
        // Only the int.MAX_VALUE branch disables direct hits.
        if (tower.range < unlimitedRange) return;
        bullet.active = false;
      }
      const dx = wolf.x - bullet.x, dy = wolf.y - bullet.y;
      let turn = Math.atan2(dy, dx) - bullet.angle;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      bullet.angle += ratio * turn;
      if (bullet.age <= projectileGuideFrames) {
        const range = Math.max(.001, Math.hypot(dx, dy));
        bullet.z += (wolf.bottom + wolf.height / 2 - bullet.z) * Math.min(ratio / range, 1);
        bullet.vz *= ratio;
      }
    }
  }

  function traceBullet(bullet: ProjectileState<W,T>, frame: number): void {
    onEvent?.({ frame, type: 'projectile-state', tower: bullet.tower.key,
      projectile: bullet.id, target: bullet.wolf.index, x: bullet.x, y: bullet.y,
      z: bullet.z, vz: bullet.vz, age: bullet.age, active: bullet.active });
  }

  function endBullet(bullet: ProjectileState<W,T>, frame: number, type: 'impact' | 'projectile-expired', hit?: W): void {
    const event: Extract<ProjectileEvent, { type: 'impact' | 'projectile-expired' }> = { frame, type, tower: bullet.tower.key, x: bullet.x, y: bullet.y, age: bullet.age };
    if (hit) event.wolf = hit.index;
    if (traceProjectiles) event.projectile = bullet.id;
    onEvent!(event);
  }

  function moveBullets(frame: number): void {
    for (let index = bullets.length - 1; index >= 0; index--) {
      const bullet = bullets[index];
      const { tower } = bullet;
      bullet.age++;
      const fromTower = distance(bullet.x, bullet.y, tower.x, tower.y);
      if (tower.range > 0 && fromTower > tower.range) bullet.vz += projectileFallThreshold * 2 * fromTower / tower.range;
      if (bullet.age > projectileGuideFrames && !bullet.active) bullet.vz += projectileFallThreshold;
      bullet.vz += tower.arc;
      bullet.z += bullet.vz;
      if (bullet.z > projectileMaxHeight) {
        bullet.z = projectileMaxHeight;
        bullet.vz = 0;
      }
      if (bullet.z <= 0) {
        bullet.z = 0;
        if (traceProjectiles) traceBullet(bullet, frame);
        if (onEvent) endBullet(bullet, frame, 'impact');
        if (tower.cannon) splash(bullet, frame);
        bullets.splice(index, 1);
        continue;
      }
      if (tower.guide) {
        steer(bullet);
        bullet.vx = Math.cos(bullet.angle) * bullet.speed;
        bullet.vy = Math.sin(bullet.angle) * bullet.speed;
      }
      bullet.x += bullet.vx;
      bullet.y += bullet.vy;
      if (traceProjectiles) traceBullet(bullet, frame);
      let hit: W | null = null;
      let nearest = Infinity;
      if (bullet.active) for (const candidate of activeWolves) {
        if (candidate.hp <= 0 || candidate.invincible || frame < candidate.invisibleUntil
            || !(candidate.airborne ? tower.airRate : tower.groundRate)
            || candidate.bottom > bullet.z || candidate.bottom + candidate.height < bullet.z) continue;
        // Monster.distance: truncate the center distance in sub-grid units,
        // then subtract width / 3 and truncate again. Equal distances keep
        // the first eligible wolf, as in Wave.getNearestMonster.
        const range = Math.trunc(Math.trunc(distance(bullet.x, bullet.y, candidate.x, candidate.y) * 1000) - candidate.data.width / 3);
        if (range < nearest) {
          nearest = range;
          hit = candidate;
        }
      }
      // BulletData.radii is an integer in the original sub-grid units.
      if (hit && nearest <= Math.round(tower.projectileRadius * 1000)) {
        if (onEvent) endBullet(bullet, frame, 'impact', hit);
        attack(hit, tower.damage, frame, tower, 1, 'direct', bullet.angle);
        if (tower.cannon) splash(bullet, frame, hit);
        bullets.splice(index, 1);
      } else if (tower.cannon && cannonLifetime !== undefined && bullet.age >= cannonLifetime) {
        // Explicit legacy diagnostic override; not a default game rule.
        if (onEvent) endBullet(bullet, frame, 'projectile-expired');
        bullets.splice(index, 1);
      }
    }
  }

  function movePiercingBullets(frame: number): void {
    for (let index = piercingBullets.length - 1; index >= 0; index--) {
      const bullet = piercingBullets[index];
      const { tower, dx, dy, hit } = bullet;
      bullet.age++;
      // Bullet.fall checks the current cell and range before movement. The
      // frame that enters a blocked cell or crosses the limit still checks hits.
      const x = Math.round(bullet.x), y = Math.round(bullet.y);
      const maximumSub = Math.round(-tower.range * 1000) * 1000 - 500;
      if (bullet.travelSub > maximumSub ||
          ((x !== tower.x || y !== tower.y) && !canWalk(board, x, y))) {
        bullet.active = false;
        if (traceProjectiles) traceBullet(bullet, frame);
        if (onEvent) endBullet(bullet, frame, 'projectile-expired');
        piercingBullets.splice(index, 1);
        continue;
      }
      bullet.travelSub += Math.round(tower.speed * 1000);
      bullet.x = tower.x + dx * bullet.travelSub / 1000;
      bullet.y = tower.y + dy * bullet.travelSub / 1000;
      if (traceProjectiles) traceBullet(bullet, frame);
      // One nearest-target query at the new position: no swept segment,
      // no same-frame multi-hit loop, and no projectile-height check.
      // "airborne" includes descent; only true "flying" wolves are excluded.
      let nearest = Infinity, target: W | null = null;
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0 || wolf.invincible || wolf.flying || !tower.groundRate || hit.has(wolf)) continue;
        const gap = Math.trunc(Math.trunc(distance(bullet.x, bullet.y, wolf.x, wolf.y) * 1000) - wolf.data.width / 3);
        if (gap < nearest) {
          nearest = gap;
          target = wolf;
        }
      }
      if (!target || nearest > Math.round(tower.projectileRadius * 1000)) continue;
      if (onEvent) endBullet(bullet, frame, 'impact', target);
      attack(target, tower.damage, frame, tower, 1, 'direct', dynamic ? Math.atan2(dy, dx) : undefined, true);
      hit.add(target);
      if (hit.size >= tower.pierceHits!) piercingBullets.splice(index, 1);
    }
  }

  return { fire, launchPiercing, moveBullets, movePiercingBullets };
}
