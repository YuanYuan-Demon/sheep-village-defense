import { bodyDistance, bodyReach, inside } from './grid-geometry.ts';
import type { GridBounds, GridPosition } from './grid-geometry.ts';
import type { PiercingLane } from './tower-attributes.ts';
import type { DamageTower } from './damage-status.ts';

export type CombatTarget = {
  index: number; x: number; y: number; hp: number; data: { width: number; isolation?: boolean };
  bottom: number; height: number; invincible?: boolean; airborne: boolean; flying: boolean; invisibleUntil: number;
  awayAim?: boolean; tauntUntil: number;
};
export type TargetingTower = Pick<DamageTower, 'x' | 'y' | 'flash' | 'lightning' | 'groundRate' | 'airRate'> & {
  range: number; minRange: number; extraTargets: number; lanes: readonly PiercingLane[] | null;
};
export type ComboState<W> = { target: W; remaining: number; due: number };
export type CombatTower<W> = DamageTower & TargetingTower & {
  damage: number; height: number; bounceCount: number; bounceRate: number; scatterShots: number;
  comboChance: number; comboShots: number; combo?: ComboState<W> | null;
  cooldownBudget: number; cooldownLeft: number; cooldownRate: number; ready: number;
  cloudUntil: number; slowf: number | null; target: W | null; focus?: W | null; taunt?: W | null;
};
export type TowerCombatEvent =
  | { frame: number; type: 'fire'; tower: string; wolf?: number; combo?: boolean; direction?: GridPosition }
  | { frame: number; type: 'lightning'; tower: string; wolf: number; aimed: number; bounce: number; damage: number }
  | { frame: number; type: 'focus'; wolf: number; towers: string[] };
export type TowerCombatDependencies<W extends CombatTarget, T extends CombatTower<W>> = {
  activeWolves: readonly W[]; activeTowers: readonly T[];
  // Only supply a grid if positions stay fixed during the tower phase.
  grid?: GridBounds;
  getWolf?: (index: number) => W | undefined;
  attack: (wolf: W, damage: number, frame: number, tower: T, multiplier?: number) => void;
  fire: (tower: T, wolf: W, spread?: number) => void;
  launchPiercing: (tower: T, target: W, aim: PiercingLane) => void;
  roll: (chance: number) => boolean;
  decaySlowf: (tower: T, frame: number) => void;
  onEvent?: (event: TowerCombatEvent) => void;
};

export function targetRange(tower: TargetingTower, wolf: CombatTarget, frame: number, retained = false): number {
  if (retained && wolf.awayAim) return Infinity;
  if (wolf.hp <= 0 || wolf.invincible || !(wolf.airborne ? tower.airRate : tower.groundRate)
      || (!tower.flash && frame < wolf.invisibleUntil)
      || (tower.lightning && wolf.data.isolation)) return Infinity;
  // Monster.distance: integer sub-grid body-edge distance. New single
  // targets include the maximum; list queries and retained targets do not.
  const maximum = Math.round(tower.range * 1000);
  const range = bodyDistance(tower.x, tower.y, wolf, maximum);
  const strictMax = retained || tower.flash || tower.extraTargets;
  if (strictMax ? range >= maximum : range > maximum) return Infinity;
  // Monster.isInternally bypasses the inner edge only when rangeMin is zero.
  const minimum = Math.round(tower.minRange * 1000);
  if (!tower.flash && (!retained || minimum !== 0) && range <= minimum) return Infinity;
  return range;
}

// Wave.getNearestGridMonster compares rounded grid positions, not the
// projectile radius. Directional radii stop at the first blocked cell.
export function piercingDirection(tower: TargetingTower, wolf: CombatTarget | null | undefined): PiercingLane | null {
  if (!wolf) return null;
  const x = Math.round(wolf.x) - Math.round(tower.x);
  const y = Math.round(wolf.y) - Math.round(tower.y);
  if ((!x && !y) || (x && y)) return null;
  return tower.lanes!.find(lane => lane.dx === Math.sign(x) && lane.dy === Math.sign(y)) ?? null;
}

export function piercingGridDistance(tower: TargetingTower, wolf: CombatTarget | null | undefined, frame: number, retained = false): number {
  // Acquisition passes allowHide=true; the retained-target closure
  // passes false. Floor attack filters isFly, not descent height.
  if (!wolf || wolf.hp <= 0 || wolf.invincible || wolf.flying
      || !tower.groundRate || (retained && (frame < wolf.invisibleUntil || wolf.awayAim))) return Infinity;
  const x = Math.round(wolf.x) - Math.round(tower.x);
  const y = Math.round(wolf.y) - Math.round(tower.y);
  const gap = Math.abs(x) + Math.abs(y);
  if (!gap) return 0;
  const lane = piercingDirection(tower, wolf);
  // prepare stores all ranges /1000, including the original negative
  // grid-count range (bodongta -6 -> -.006).
  if (!lane || gap >= Math.round(Math.abs(tower.range) * 1000)) return Infinity;
  // Existing projectile lanes end half a grid before the first blocked
  // cell or range boundary. Acquisition excludes that cell; retained
  // isInternally/checkThrough checks only intervening cells.
  const limit = Math.floor(lane.length + .5);
  if (retained ? gap > limit : gap >= limit) return Infinity;
  return gap;
}

export function canFocus(tower: TargetingTower, wolf: CombatTarget, frame: number): boolean {
  if (tower.lanes) return Number.isFinite(piercingGridDistance(tower, wolf, frame, true));
  return !tower.flash && Number.isFinite(targetRange(tower, wolf, frame, true));
}

// A frame-local mask in the same slot order as activeWolves. All distances
// are in sub-grid units. A mask of -1 keeps every candidate.
export type NearbyTargets = (sx: number, sy: number, paddedRadius: number) => number;

// -1 means every slot, including unindexed lists longer than 32. Otherwise
// visit only the set bits in ascending order, preserving ties and hit order.
export function nextTargetSlot(mask: number, start: number): number {
  if (mask === -1) return start;
  // A shift by 32 wraps to zero in JS. Stop after the sign bit.
  if (start >= 32) return Infinity;
  const rest = mask & (-1 << start);
  return rest ? 31 - Math.clz32(rest & -rest) : Infinity;
}

// Invert the range query for large rosters. Cache possible shooters for
// each visited cell, including its entire half-cell border. A bit describes
// the wolf's current array position, never its persistent event ID.
function createTargetIndex(grid: GridBounds, towers: readonly TargetingTower[]) {
  // Round each body width up. Keep the bounds in the cache key because a
  // slot can be reused by a wider actor without changing its rounded cell.
  const widths = [600, 900, 1500] as const;
  const maxWidth = widths[2]; // half a cell after the width / 3 adjustment
  const byCell: number[][] = [];
  const masks = new Int32Array(towers.length);
  function shooters(x: number, y: number, width: number) {
    const indices: number[] = [];
    for (let i = 0; i < towers.length; i++) {
      const tower = towers[i];
      if (tower.lanes) {
        if (Math.round(tower.x) === x || Math.round(tower.y) === y) indices.push(i);
        continue;
      }
      const dx = Math.max(0, Math.abs(tower.x - x) - .5);
      const dy = Math.max(0, Math.abs(tower.y - y) - .5);
      const reach = bodyReach(Math.round(tower.range * 1000), width);
      if (dx * dx + dy * dy <= reach * reach) indices.push(i);
    }
    return indices;
  }
  // One extra bin at each end covers projectiles just outside the board.
  // Two cells separated by more than one index are at least 1000 subunits
  // apart on that axis. Wider shots retain the full scan.
  const columns = new Int32Array(grid.width + 2);
  const rows = new Int32Array(grid.height + 2);
  const near: NearbyTargets = (sx, sy, paddedRadius) => {
    if (paddedRadius + maxWidth / 3 >= 1000) return -1;
    return columns[Math.round(sx / 1000) + 1] & rows[Math.round(sy / 1000) + 1];
  };
  const result = { masks, near };
  // Only the rounded cell and width band affect the broad phase.
  // New identities, movement within a cell and status changes still go
  // through the exact target checks in the original order on every shot.
  const prior = new Int32Array(32);
  let priorLength = -1;
  return (wolves: readonly CombatTarget[]) => {
    // Fall back to the entire list if a single actor cannot be indexed.
    if (wolves.length > 32) return;
    let changed = priorLength !== wolves.length;
    for (let i = 0; i < wolves.length; i++) {
      const wolf = wolves[i];
      if (wolf.hp <= 0) {
        if (prior[i] !== -1) changed = true;
        prior[i] = -1;
        continue;
      }
      const x = Math.round(wolf.x), y = Math.round(wolf.y);
      if (wolf.data.width > maxWidth || !inside(grid, x, y)) {
        // A prefix of prior may already have changed. Rebuild on re-entry.
        priorLength = -1;
        return;
      }
      const band = wolf.data.width <= widths[0] ? 0 : wolf.data.width <= widths[1] ? 1 : 2;
      const key = (y * grid.width + x) * widths.length + band;
      if (prior[i] !== key) {
        changed = true;
        prior[i] = key;
      }
    }
    if (!changed) return result;
    priorLength = wolves.length;
    masks.fill(0);
    rows.fill(0);
    columns.fill(0);
    for (let i = 0; i < priorLength; i++) {
      const key = prior[i];
      if (key < 0) continue;
      const cell = Math.floor(key / widths.length);
      const x = cell % grid.width, y = Math.floor(cell / grid.width), bit = 1 << i;
      columns[x] |= bit;
      columns[x + 1] |= bit;
      columns[x + 2] |= bit;
      rows[y] |= bit;
      rows[y + 1] |= bit;
      rows[y + 2] |= bit;
      const indices = byCell[key] ??= shooters(x, y, widths[key % widths.length]);
      for (let j = 0; j < indices.length; j++) masks[indices[j]] |= bit;
    }
    return result;
  };
}

export function createTowerCombat<W extends CombatTarget,T extends CombatTower<W>>({
  activeWolves, activeTowers, grid, attack, fire, launchPiercing, roll, decaySlowf, onEvent,
  getWolf = index => activeWolves[index],
}: TowerCombatDependencies<W,T>) {
  const indexTargets = grid && activeTowers.length >= 6 ? createTargetIndex(grid, activeTowers) : undefined;

  // Wave.getNearestMonster keeps the first equal integer distance. The
  // jump uses a 3000-unit edge range with no height filter. Bullet.aimAt
  // then moves bullet100 to the chosen focus and checks a zero-radius hit.
  function lightningTarget(origin: W, hit: Set<W>, frame: number, collision: boolean) {
    let nearest = Infinity;
    let chosen: W | undefined;
    const z = origin.bottom + origin.height / 2;
    for (const other of activeWolves) {
      if (other.hp <= 0 || other.invincible || other.data.isolation || frame < other.invisibleUntil || hit.has(other)) continue;
      if (collision && (z < other.bottom || z > other.bottom + other.height)) continue;
      const range = bodyDistance(origin.x, origin.y, other, collision ? 0 : 3000);
      if (range < nearest && range <= (collision ? 0 : 3000)) {
        nearest = range;
        chosen = other;
      }
    }
    return chosen;
  }

  function strike(tower: T, target: W, frame: number): void {
    let aim = target;
    let damage = tower.damage;
    const hit = new Set<W>();
    for (let bounce = 0; bounce <= tower.bounceCount; bounce++) {
      const victim = lightningTarget(aim, hit, frame, true);
      if (!victim) break;
      onEvent?.({ type: 'lightning', frame, tower: tower.key, wolf: victim.index, aimed: aim.index, bounce, damage });
      attack(victim, damage, frame, tower);
      hit.add(victim);
      if (bounce === tower.bounceCount) break;
      const next = lightningTarget(aim, hit, frame, false);
      if (!next) break;
      aim = next;
      // Bullet.damage is an int field overwritten on every jump.
      damage = Math.trunc(damage * tower.bounceRate);
    }
  }

  // ComboAttackSkill.DEFAULT_RATE=.08 s: secondToFrame -> int 2,
  // Tower.startCast rounds half to 1; checkFire decrements once, then calls.
  const comboInterval = 2;

  function afterOrdinaryShot(tower: T, target: W | undefined, frame: number): void {
    tower.cooldownLeft = tower.cooldownBudget;
    if (!tower.flash && !tower.extraTargets && tower.comboChance && roll(tower.comboChance) && tower.comboShots > 0)
      tower.combo = { target: target!, remaining: tower.comboShots, due: frame + comboInterval };
  }

  function fireCombo(tower: T, frame: number): void {
    const combo = tower.combo;
    if (!combo || frame < combo.due) return;
    // Positive range uses the saved Monster. Negative range Tower.fire
    // calls getDir on the current tower.target, not on its argument.
    let fired = true;
    if (tower.lanes) fired = firePiercingShot(tower, tower.target, frame, true);
    else {
      onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: combo.target.index, combo: true });
      fire(tower, combo.target);
    }
    if (--combo.remaining > 0) combo.due = frame + comboInterval;
    else tower.combo = null;
    // Only a successful shot resets the counter. The firing loop subtracts
    // the integer rate (with slowf) on this same callback frame.
    if (fired) tower.cooldownLeft = tower.cooldownBudget;
  }


  function focusWolf(index: number, frame: number): number {
    const wolf = getWolf(index);
    // Monster.mouseClick rejects isInvincible(false) before clearing isAwayAim.
    if (!wolf || wolf.hp <= 0 || wolf.invincible || frame < wolf.invisibleUntil) return 0;
    wolf.awayAim = false;
    const focused = [];
    for (const tower of activeTowers) {
      // GameMap.allTowerAiming writes the shared target slot immediately.
      // Range is checked when the tower can fire. Only the UI count is instantaneous.
      tower.target = wolf;
      tower.taunt = null;
      if (tower.flash) continue;
      tower.focus = wolf;
      if (canFocus(tower, wolf, frame)) focused.push(tower.key);
    }
    onEvent?.({ frame, type: 'focus', wolf: index, towers: focused });
    return focused.length;
  }

  function firePiercingShot(tower: T, target: W | null, frame: number, combo = false): boolean {
    const aim = piercingDirection(tower, target);
    // Tower.getDir returns -1 for the same grid or diagonal grids.
    // Tower.fire exits before resetting the cooldown.
    if (!aim || !target) return false;
    onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: target.index,
      ...(combo ? { combo: true } : {}), direction: [aim.dx, aim.dy] });
    launchPiercing(tower, target, aim);
    return true;
  }

  function firePiercing(tower: T, frame: number, mask: number): void {
    if (!Number.isFinite(piercingGridDistance(tower, tower.target, frame, true))) {
      let nearest = Infinity;
      tower.focus = null;
      tower.target = null;
      for (let i = nextTargetSlot(mask, 0); i < activeWolves.length; i = nextTargetSlot(mask, i + 1)) {
        const wolf = activeWolves[i];
        const gap = piercingGridDistance(tower, wolf, frame);
        if (gap < nearest) {
          nearest = gap;
          tower.target = wolf;
        }
      }
    }
    if (tower.taunt && (tower.taunt.tauntUntil <= frame || !canFocus(tower, tower.taunt, frame))) tower.taunt = null;
    if (tower.taunt) {
      tower.target = tower.taunt;
      tower.focus = null;
    }
    if (!tower.target) return;
    const fired = firePiercingShot(tower, tower.target, frame);
    // checkFire rolls the combo after calling fire even if getDir returned
    // -1. Only a successful fire resets the ordinary cooldown.
    const cooldownLeft = tower.cooldownLeft;
    afterOrdinaryShot(tower, tower.target, frame);
    if (!fired) tower.cooldownLeft = cooldownLeft;
  }

  // Retention has different edges from acquisition. A single-target tower
  // only needs the first minimum on a miss, including ties after truncation.
  // Flash and multi-target attacks still snapshot the list before any hit.
  function acquire(tower: T, frame: number, mask: number) {
    const retained = !tower.flash && tower.target && Number.isFinite(targetRange(tower, tower.target, frame, true));
    const targets: { wolf: W; range: number }[] | null = tower.flash || tower.extraTargets ? [] : null;
    if (retained && !targets) return null;
    let nearest = Infinity, first: W | null = null;
    for (let i = nextTargetSlot(mask, 0); i < activeWolves.length; i = nextTargetSlot(mask, i + 1)) {
      const wolf = activeWolves[i];
      const range = targetRange(tower, wolf, frame);
      if (!Number.isFinite(range)) continue;
      if (range < nearest) {
        nearest = range;
        first = wolf;
      }
      targets?.push({ wolf, range });
    }
    if (!tower.flash && !retained) {
      tower.focus = null;
      tower.target = first;
    }
    return targets;
  }

  function shoot(tower: T, frame: number, mask: number): void {
    if (tower.lanes) {
      firePiercing(tower, frame, mask);
      return;
    }
    const targets = acquire(tower, frame, mask);
    if (tower.flash) {
      if (!targets?.length) return;
      onEvent?.({ frame, type: 'fire', tower: tower.key });
      for (const { wolf } of targets) attack(wolf, tower.damage, frame, tower);
      afterOrdinaryShot(tower, undefined, frame);
      return;
    }
    if (tower.taunt && (tower.taunt.tauntUntil <= frame || !activeWolves.includes(tower.taunt)
        || !Number.isFinite(targetRange(tower, tower.taunt, frame)))) {
      tower.taunt = null;
    }
    const primary = tower.taunt ?? tower.target;
    if (!primary) return;
    onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: primary.index });
    if (tower.lightning) strike(tower, primary, frame);
    else fire(tower, primary);
    if (!tower.lightning && tower.scatterShots) {
      for (let extra = 1; extra <= tower.scatterShots; extra++) {
        fire(tower, primary, extra * 2 * Math.PI / (1 + tower.scatterShots));
      }
    } else if (targets) {
      targets.sort((a, b) => a.range - b.range);
      let remaining = tower.extraTargets;
      for (const { wolf } of targets) {
        if (wolf === primary) continue;
        if (tower.lightning) strike(tower, wolf, frame);
        else fire(tower, wolf);
        if (--remaining === 0) break;
      }
    }
    afterOrdinaryShot(tower, primary, frame);
  }

  function fireTowers(frame: number) {
    const index = indexTargets?.(activeWolves);
    const masks = index?.masks;
    for (let i = 0; i < activeTowers.length; i++) {
      const tower = activeTowers[i];
      if (frame < tower.cloudUntil) {
        // Tower.rest disables checkFire, including callback and subtraction.
        if (frame > 0 && frame - 1 < tower.ready) tower.ready++;
      } else {
        if (tower.combo) fireCombo(tower, frame);
        // AS3 int assignment truncates after subtracting the effective rate.
        if (tower.cooldownLeft > 0 || tower.slowf !== null) {
          tower.cooldownLeft = Math.max(0, Math.trunc(tower.cooldownLeft - tower.cooldownRate * (tower.slowf ?? 1)));
        }
        if (tower.cooldownLeft <= 0 && frame >= tower.ready) {
          // All bits set also scans unindexed lists longer than 32.
          const mask = masks?.[i] ?? -1;
          if (mask || tower.target || tower.taunt || tower.focus) shoot(tower, frame, mask);
        }
      }
      decaySlowf(tower, frame);
    }
    return index?.near;
  }

  return { fireTowers, focusWolf };
}
