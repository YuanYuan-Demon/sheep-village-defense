import { distance } from './grid-geometry.ts';
import { statusInterval, statusTime } from './simulation-math.ts';

export type Shield = { rate: number; until: number };
export type PoisonEffect = { damage: number; until: number };
export type Curse = { power: number; damage: number; until: number };
export type DamageResistance = {
  width: number; poison: number; fire: number;
  isolation?: boolean; light?: number; crit?: number; strsmooth?: readonly number[];
  frost?: number; intimidate?: number; vertigo?: number; beat?: number; silence?: number;
};
export type SoulLink<W> = { caster: W; generation?: number; ratio: number; until: number };
// Structural contract for the mutable combat state, shared by the battle
// orchestrator and this subsystem. The recursive parameter preserves the
// concrete wolf type when a linked target receives damage.
export type DamageWolf<W> = {
  index: number; hp: number; x: number; y: number; progress: number; burn: number;
  data: DamageResistance; airborne: boolean; invincible?: boolean;
  speed: number; speedSub: number; frightenedUntil: number; stunnedUntil: number; silencedUntil: number;
  castStatusTime: number; poison: PoisonEffect[]; curse: Curse | null;
  shields?: Shield[] | null; soulLink?: SoulLink<W> | null; linkGeneration?: number;
};
export type CastingState = {
  index: number; casting: { skill: { kind: string } } | null;
  castStatusTime: number; castAt: number; stopped: number;
};
export type DamageTower = {
  key: string; x: number; y: number; lightning: boolean; flash: boolean;
  groundRate: number; airRate: number; critChance: number; critBonus: number; critEffect: number;
  firePower: number; frostPower: number; fearChance: number; fearTime: number;
  stunChance: number; stunTime: number; knockbackChance: number; knockbackDistance: number;
  cursePower: number; curseTime: number; poison: number; poisonTime: number;
};
export type DamageEvent =
  | { frame: number; type: 'damage'; wolf: number; tower: string | undefined; source: string;
      damage: number; hp: number; x: number; y: number; progress: number; burn: number }
  | { frame: number; type: 'interrupt'; wolf: number; skill: string };
export type DamageSink = (event: DamageEvent) => void;
export type DamageDependencies<W extends DamageWolf<W>> = {
  activeWolves: readonly W[];
  roll: (chance: number) => boolean;
  die: (wolf: W, frame: number) => void;
  interrupt: (wolf: W, frame: number) => void;
  locate: (wolf: W) => void;
  paths: { knockback: (wolf: W, angle: number, amount: number) => boolean } | null;
  onEvent?: DamageSink;
};

export function shieldAt(wolf: { shields?: Shield[] | null }, frame: number): number {
  let reduction = 0;
  for (const { until, rate } of wolf.shields ?? []) if (frame < until) reduction = Math.max(rate, reduction);
  return reduction;
}

export function addShield(wolf: { shields?: Shield[] | null }, rate: number, until: number, frame: number): void {
  wolf.shields = (wolf.shields ?? []).filter((shield) => shield.until > frame);
  wolf.shields.push({ rate, until });
}

// Wave.getMonsterList(..., int.MIN_VALUE, true): no height filter,
// hidden wolves remain eligible, invincible wolves do not; strict
// Monster.isInternally range using the target's integer body-edge distance.
export function inFriendlySkillRange(caster: { x: number; y: number }, target: { hp: number; invincible?: boolean; x: number; y: number; data: { width: number } }, range: number): boolean {
  if (target.hp <= 0 || target.invincible) return false;
  const edge = Math.trunc(Math.trunc(distance(caster.x, caster.y, target.x, target.y) * 1000)
    - target.data.width / 3);
  return edge < range;
}

export function liveLink<W extends { linkGeneration?: number }>(wolf: { soulLink?: SoulLink<W> | null }, frame: number): SoulLink<W> | undefined {
  const link = wolf.soulLink;
  if (link && frame < link.until && link.caster.linkGeneration === link.generation) return link;
}

export function frostSlow(wolf: { burn: number; data: { frost?: number } }): number {
  // Keep the fourth root on the IEEE-754 square-root path. Fractional
  // exponentiation differed by one ULP between Node 22 and 24 and could
  // change movement, projectile contacts and the final leak outcome.
  return wolf.burn < -4 ? Math.sqrt(Math.sqrt(-wolf.burn)) * .03 * (wolf.data.frost ?? 1) : 0;
}

export function interruptCasting(wolf: CastingState, frame: number, onEvent?: DamageSink): void {
  if (wolf.casting) onEvent?.({ frame, type: 'interrupt', wolf: wolf.index, skill: wolf.casting.skill.kind });
  wolf.casting = null;
  wolf.castStatusTime = 0;
  wolf.castAt = -1;
  wolf.stopped = 0;
}

export function createDamageSystem<W extends DamageWolf<W>>({ activeWolves, roll, die, interrupt, locate, paths, onEvent }: DamageDependencies<W>) {
  function takeDamage(wolf: W, hit: number, frame: number, tower: Pick<DamageTower, 'key'> | undefined, source: string): void {
    wolf.hp -= hit;
    onEvent?.({ frame, type: 'damage', wolf: wolf.index, tower: tower?.key, source, damage: hit, hp: Math.max(0, wolf.hp),
      x: wolf.x, y: wolf.y, progress: wolf.progress, burn: wolf.burn });
    if (wolf.hp <= 0) die(wolf, frame);
  }

  // Flash BaseUnit.statusDecay applies resistance before converting to int.
  // Sub-unit ticks do not call Monster.injured. Keep the current terrain
  // immunity policy until status/terrain interactions are reconstructed.
  function periodicDamage(wolf: W, amount: number, susceptibility: number, frame: number, source: string): void {
    const hit = Math.floor(amount * susceptibility);
    if (hit >= 1 && wolf.hp > 0 && !wolf.invincible) takeDamage(wolf, hit, frame, undefined, source);
  }

  function attack(wolf: W, damage: number, frame: number, tower: DamageTower | undefined, multiplier = 1, source = 'direct', angle?: number, groundAttack = false): void {
    if (wolf.hp <= 0 || wolf.invincible || damage <= 0) return;
    if (tower?.lightning && wolf.data.isolation) return;
    multiplier *= tower ? (groundAttack ? tower.groundRate : (wolf.airborne ? tower.airRate : tower.groundRate)) : 1;
    if (tower?.flash) multiplier *= wolf.data.light ?? 1;
    if (multiplier <= 0) return;
    const critical = tower?.critChance && roll(tower.critChance * (wolf.data.crit ?? 1));
    // Flash Monster.defense starts at 1 and is modified by combat statuses.
    const defense = tower ? 1 / (1 - shieldAt(wolf, frame)) : 1;
    // Monster.hit truncates the base damage before applying the critical multiplier.
    const baseHit = Math.trunc(damage * multiplier / defense);
    let damageAfterCrit = critical ? Math.ceil(baseHit * (1 + tower!.critBonus)) : baseHit;
    // Monster.hit applies STRSMOOTH after critical damage and before soul links.
    const smooth = tower && wolf.data.strsmooth;
    if (smooth && smooth[1] > 0) {
      const [rate, cap] = smooth;
      damageAfterCrit -= Math.min(Math.max(Math.floor(damageAfterCrit * rate), 1), cap);
    }
    const hit = damageAfterCrit;
    const link = tower && !tower.lightning && !tower.flash && liveLink(wolf, frame);
    // Monster.hit transfers first; each injured call independently clamps to one.
    const transferred = link ? Math.max(1, Math.floor(hit * link.ratio)) : 0;
    if (link && transferred && link.caster.hp > 0) takeDamage(link.caster, transferred, frame, tower, 'soul-link');
    if (wolf.hp > 0) takeDamage(wolf, Math.max(1, hit - transferred), frame, tower, source);
    if (wolf.hp <= 0) return;
    if (critical) multiplier *= tower!.critEffect;
    if (tower?.firePower || tower?.frostPower) {
      wolf.burn += (tower.firePower - tower.frostPower) * multiplier;
      if (tower.frostPower && wolf.burn < -4) {
        const factor=Math.max(0,1-frostSlow(wolf));
        wolf.speed *= factor;
        wolf.speedSub *= factor;
      }
    }
    if (tower?.fearChance && roll(tower.fearChance)) {
      const duration = Math.round(tower.fearTime * (wolf.data.intimidate ?? 1));
      if (duration > 0) {
        wolf.frightenedUntil = Math.max(wolf.frightenedUntil, frame + duration);
        interrupt(wolf, frame);
      }
    }
    if (tower?.stunChance) {
      const susceptibility = wolf.data.vertigo ?? 1;
      const duration = Math.round(tower.stunTime * susceptibility);
      if (duration > 0 && roll(tower.stunChance * susceptibility * multiplier)) {
        wolf.stunnedUntil = Math.max(wolf.stunnedUntil, frame + duration);
        interrupt(wolf, frame);
      }
    }
    if (tower?.knockbackChance) {
      const susceptibility = wolf.data.beat ?? 1;
      if (roll(tower.knockbackChance * susceptibility * multiplier)) {
        const amount = tower.knockbackDistance * susceptibility * multiplier;
        if (!paths || !paths.knockback(wolf, angle ?? Math.atan2(wolf.y - tower.y, wolf.x - tower.x), amount)) {
          wolf.stunnedUntil = Math.max(wolf.stunnedUntil, frame + 5);
          interrupt(wolf, frame);
          if (!paths) {
            wolf.progress = Math.max(0, wolf.progress - amount);
            wolf.speed = wolf.speedSub = 0;
            locate(wolf);
          }
        }
      }
    }
    if (tower) {
      if (tower.cursePower && !wolf.curse) wolf.curse = { power: 0, damage: 0, until: frame + tower.curseTime };
      if (wolf.curse) {
        wolf.curse.power = Math.max(wolf.curse.power, tower.cursePower);
        wolf.curse.damage += wolf.curse.power;
      }
    }
    if (tower?.poison) {
      const amount = Math.round(damage * multiplier * tower.poison);
      const current = wolf.poison.find((effect) => effect.damage === amount);
      const until = Math.ceil((frame + tower.poisonTime) / statusInterval) * statusInterval;
      if (current) current.until = until;
      else wolf.poison.push({ damage: amount, until });
    }
  }

  function settleWolfStatuses(wolf: W, frame: number, poisonTick: boolean, thermalTick: boolean): void {
    if (wolf.hp <= 0) return;
    if (wolf.curse && wolf.curse.until <= frame) {
      const { damage } = wolf.curse;
      wolf.curse = null;
      attack(wolf, damage, frame, undefined, 1, 'curse');
      for (const other of activeWolves) {
        if (other.hp <= 0 || other.invincible || wolf.airborne !== other.airborne
            || distance(wolf.x, wolf.y, other.x, other.y) > 1) continue;
        const duration = Math.round(50 * (other.data.silence ?? 1));
        if (duration <= 0) continue;
        other.silencedUntil = Math.max(other.silencedUntil, frame + duration);
        interrupt(other, frame);
      }
      if (wolf.hp <= 0) return;
    }
    if (poisonTick && wolf.poison.length) {
      wolf.poison = wolf.poison.filter((effect) => effect.until > frame);
      if (wolf.poison.length) {
        const amount = Math.max(...wolf.poison.map((effect) => effect.damage));
        periodicDamage(wolf, amount, wolf.data.poison, frame, 'poison');
      }
    }
    if (wolf.hp <= 0) return;
    if (thermalTick && Math.abs(wolf.burn) > 4) {
      if (wolf.burn > 0) periodicDamage(wolf, Math.sqrt(wolf.burn), wolf.data.fire, frame, 'burn');
      wolf.burn *= .5;
    }
    // A cast callback may already have fired; STATUS_CAST independently
    // holds movement until the subsequent 200 ms decay ticks release it.
    if (frame % statusInterval === 0 && wolf.castStatusTime > 0) {
      wolf.castStatusTime = Math.max(0, wolf.castStatusTime - statusTime);
    }
  }

  return { attack, takeDamage, periodicDamage, settleWolfStatuses };
}
