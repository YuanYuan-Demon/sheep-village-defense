import { bodyDistance, toSub } from './grid-geometry.ts';
import { canWalk } from './terrain.ts';
import type { GridBoard } from './terrain.ts';
import type { DamageTower } from './damage-status.ts';
import type { PiercingLane } from './tower-attributes.ts';
import { nextTargetSlot, type CombatTarget, type NearbyTargets } from './tower-combat.ts';

export type ProjectileTarget = CombatTarget;
export type ProjectileTower = DamageTower & {
  damage: number; range: number; speed: number; height: number; arc: number;
  magic: boolean; cannon: boolean; guide?: readonly number[] | null;
  projectileRadius: number; splashRadius: number; splashMultiplier: number; pierceHits?: number;
};
type ProjectileState<W, T> = {
  tower: T; wolf: W;
  active: boolean; id: number | undefined; age: number;
};
export type OrdinaryProjectile<W, T> = ProjectileState<W, T> & {
  // Ordinary flight uses integer sub-grid units. Trace events use grid units.
  subX: number; subY: number; height: number; heightSpeed: number;
  // The firing tower's geometry stays fixed for this battle.
  originX: number; originY: number; rangeSub: number; arcSub: number; radiusSub: number;
  angle: number; speed: number; vx: number; vy: number;
};
export type PiercingProjectile<W, T> = ProjectileState<W, T> & {
  x: number; y: number; z: number; vz: number;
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
const subGrid = 1000;
const impactPadding = 4;
const projectileMaxHeight = 5000;
const projectileFallThreshold = -7;
const turn = Math.PI * 2;

function focusHeight(wolf: ProjectileTarget): number {
  return toSub(wolf.bottom) + Math.trunc(toSub(wolf.height) / 2);
}

// Project only the collision inputs. Static routes retain fractional progress.
function inHeight(height: number, wolf: ProjectileTarget): boolean {
  const bottom = toSub(wolf.bottom);
  return height >= bottom && height <= bottom + toSub(wolf.height);
}

function impactDistance(x: number, y: number, height: number, wolf: ProjectileTarget, radius: number): number {
  // Projecting each coordinate can move the center by < sqrt(2) subunits.
  // The two subsequent truncations can shorten the distance by < 2 more.
  // Only skip the projection and height test beyond both allowances.
  const reach = radius + wolf.data.width / 3 + impactPadding;
  const sx = x - wolf.x * subGrid, sy = y - wolf.y * subGrid;
  if (sx * sx + sy * sy > reach * reach || !inHeight(height, wolf)) return Infinity;
  const dx = x - toSub(wolf.x), dy = y - toSub(wolf.y);
  const center = Math.trunc(Math.sqrt(dx * dx + dy * dy));
  return Math.trunc(center - wolf.data.width / 3);
}

export function createProjectiles<W extends ProjectileTarget,T extends ProjectileTower>({
  board, activeWolves, attack, dynamic, traceProjectiles, cannonLifetime, onEvent,
}: ProjectileDependencies<W,T>) {
  const bullets: OrdinaryProjectile<W,T>[] = [];
  const piercingBullets: PiercingProjectile<W,T>[] = [];
  let projectileId = 0;

  function fire(tower: T, wolf: W, spread = 0): void {
    // Tower.fire truncates the center distance before close-range scaling.
    // It stores the horizontal speed as int before computing the flight time.
    const x = toSub(tower.x), y = toSub(tower.y);
    const dx = toSub(wolf.x) - x, dy = toSub(wolf.y) - y;
    const length = Math.trunc(Math.sqrt(dx * dx + dy * dy));
    const angle = (Math.atan2(dy, dx) + spread + turn) % turn;
    const arc = toSub(tower.arc);
    const offset = arc < projectileFallThreshold ? 0 : tower.magic ? 175 : 350;
    const rate = Math.min(1, length / (2 * subGrid)) * (1 + (tower.guide?.[1] ?? 0));
    const speed = Math.trunc(toSub(tower.speed) * rate);
    const ticks = speed ? length / speed : 0;
    const height = toSub(tower.height);
    const initial = ticks ? Math.trunc((focusHeight(wolf) - height - .5 * arc * ticks * ticks) / ticks) : 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    // BaseUnit.subPos truncates the absolute origin. Bullet.move adds
    // integer velocity components, which are truncated before addition.
    bullets.push({
      tower, wolf, subX: Math.trunc(x + cos * offset), subY: Math.trunc(y + sin * offset),
      originX: x, originY: y, rangeSub: toSub(tower.range), arcSub: arc, radiusSub: Math.round(tower.projectileRadius * subGrid),
      height, heightSpeed: Math.min(initial, -arc * projectileGuideFrames),
      active: true, id: traceProjectiles ? ++projectileId : undefined,
      angle, speed, vx: Math.trunc(cos * speed), vy: Math.trunc(sin * speed), age: 0,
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
    const { tower, subX, subY, height } = bullet;
    // Wave.getMonsterList allows hidden wolves and uses the actual vertical interval.
    // Monster.isInternally uses a strict upper radius, unlike direct collision.
    const radius = Math.round(tower.splashRadius * 1000);
    const targets = activeWolves.filter((wolf) => {
      if (wolf === directHit || wolf.hp <= 0 || wolf.invincible) return false;
      return impactDistance(subX, subY, height, wolf, radius) < radius;
    });
    for (const wolf of targets) attack(wolf, tower.damage, frame, tower, tower.splashMultiplier, 'splash', bullet.angle);
  }

  function steer(bullet: OrdinaryProjectile<W,T>): void {
    const { tower, wolf } = bullet;
    const [ratio, , acceleration] = tower.guide!;
    // stepMove accelerates even if updateDir returns early.
    bullet.speed = Math.trunc(bullet.speed + acceleration);
    if (ratio === 0) return;
    if (ratio < 1 && wolf.hp <= 0) {
      // updateDir 205–228: finite range returns with the old heading.
      if (tower.range < unlimitedRange) return;
      bullet.active = false;
    }
    const dx = toSub(wolf.x) - bullet.subX, dy = toSub(wolf.y) - bullet.subY;
    const aim = Math.atan2(dy, dx);
    if (ratio >= 1) {
      bullet.angle = (aim + turn) % turn;
      return;
    }
    let next = (aim + 5 * turn) % turn;
    const current = (bullet.angle + 5 * turn) % turn;
    if (Math.abs(next - current) > Math.PI) next += next > current ? -turn : turn;
    bullet.angle = ratio * next + (1 - ratio) * current;
    if (bullet.age <= projectileGuideFrames) {
      const range = Math.sqrt(dx * dx + dy * dy);
      const factor = Math.min(ratio * subGrid / range, 1);
      bullet.height = Math.trunc(bullet.height + (focusHeight(wolf) - bullet.height) * factor);
      bullet.heightSpeed = Math.trunc(bullet.heightSpeed * ratio) || 0;
    }
  }

  type Projectile = OrdinaryProjectile<W,T> | PiercingProjectile<W,T>;
  function position(bullet: Projectile) {
    return 'subX' in bullet ? { x: bullet.subX / subGrid, y: bullet.subY / subGrid } : { x: bullet.x, y: bullet.y };
  }

  function traceBullet(bullet: Projectile, frame: number): void {
    onEvent?.({ frame, type: 'projectile-state', tower: bullet.tower.key,
      projectile: bullet.id, target: bullet.wolf.index, ...position(bullet),
      z: 'height' in bullet ? bullet.height / subGrid : bullet.z,
      vz: 'heightSpeed' in bullet ? bullet.heightSpeed / subGrid : bullet.vz, age: bullet.age, active: bullet.active });
  }

  function endBullet(bullet: Projectile, frame: number, type: 'impact' | 'projectile-expired', hit?: W): void {
    const event: Extract<ProjectileEvent, { type: 'impact' | 'projectile-expired' }> = { frame, type, tower: bullet.tower.key, ...position(bullet), age: bullet.age };
    if (hit) event.wolf = hit.index;
    if (traceProjectiles) event.projectile = bullet.id;
    onEvent!(event);
  }

  function moveBullets(frame: number, near?: NearbyTargets): void {
    for (let index = bullets.length - 1; index >= 0; index--) {
      const bullet = bullets[index];
      const { tower } = bullet;
      bullet.age++;
      const dx = bullet.subX - bullet.originX, dy = bullet.subY - bullet.originY;
      const fromTower = Math.sqrt(dx * dx + dy * dy), range = bullet.rangeSub;
      if (range > 0 && fromTower > range) {
        bullet.heightSpeed = Math.trunc(bullet.heightSpeed + projectileFallThreshold * (fromTower / range) * 2);
      }
      if (bullet.age > projectileGuideFrames && !bullet.active) bullet.heightSpeed += projectileFallThreshold;
      bullet.heightSpeed += bullet.arcSub;
      bullet.height += bullet.heightSpeed;
      if (bullet.height > projectileMaxHeight) {
        bullet.height = projectileMaxHeight;
        bullet.heightSpeed = 0;
      }
      if (bullet.height <= 0) {
        bullet.height = 0;
        if (traceProjectiles) traceBullet(bullet, frame);
        if (onEvent) endBullet(bullet, frame, 'impact');
        if (tower.cannon) splash(bullet, frame);
        bullets.splice(index, 1);
        continue;
      }
      if (tower.guide) {
        steer(bullet);
        bullet.vx = Math.trunc(Math.cos(bullet.angle) * bullet.speed);
        bullet.vy = Math.trunc(Math.sin(bullet.angle) * bullet.speed);
      }
      bullet.subX += bullet.vx;
      bullet.subY += bullet.vy;
      if (traceProjectiles) traceBullet(bullet, frame);
      let hit: W | null = null;
      let nearest = Infinity;
      const radius = bullet.radiusSub;
      const mask = near?.(bullet.subX, bullet.subY, radius + impactPadding) ?? -1;
      if (bullet.active && mask) {
        for (let i = nextTargetSlot(mask, 0); i < activeWolves.length; i = nextTargetSlot(mask, i + 1)) {
          const candidate = activeWolves[i];
          if (candidate.hp <= 0 || candidate.invincible || frame < candidate.invisibleUntil
              || !(candidate.airborne ? tower.airRate : tower.groundRate)) continue;
          // Monster.distance: truncate the center distance in sub-grid units,
          // then subtract width / 3 and truncate again. Equal distances keep
          // the first eligible wolf, as in Wave.getNearestMonster.
          const range = impactDistance(bullet.subX, bullet.subY, bullet.height, candidate, radius);
          if (range < nearest) {
            nearest = range;
            hit = candidate;
          }
        }
      }
      // BulletData.radii is an integer in the original sub-grid units.
      if (hit && nearest <= radius) {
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
      const radius = Math.round(tower.projectileRadius * subGrid);
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0 || wolf.invincible || wolf.flying || !tower.groundRate || hit.has(wolf)) continue;
        const gap = bodyDistance(bullet.x, bullet.y, wolf, radius);
        if (gap < nearest) {
          nearest = gap;
          target = wolf;
        }
      }
      if (!target || nearest > radius) continue;
      if (onEvent) endBullet(bullet, frame, 'impact', target);
      attack(target, tower.damage, frame, tower, 1, 'direct', dynamic || board.terrain ? Math.atan2(dy, dx) : undefined, true);
      hit.add(target);
      if (hit.size >= tower.pierceHits!) piercingBullets.splice(index, 1);
    }
  }

  return { fire, launchPiercing, moveBullets, movePiercingBullets };
}
