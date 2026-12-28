import { distance } from './grid-geometry.ts';
import type { GridPosition } from './grid-geometry.ts';
import type { TerrainGrid } from './terrain.ts';
import { statusFrame, toFrames } from './simulation-math.ts';
import { addShield, inFriendlySkillRange, liveLink } from './damage-status.ts';
import type { DamageWolf } from './damage-status.ts';
import type { CloudTower } from './wolf-lifecycle.ts';

type SkillTiming = { warmup: number; cooldown: number; chance: number; health: readonly number[]; duration: number };
export type WolfSkill = SkillTiming & (
  | { kind: 'invisible'; params: readonly [] }
  | { kind: 'sprint' | 'blink'; params: readonly [number] }
  | { kind: 'summon'; params: readonly [string, number, number] }
  | { kind: 'divide' | 'taunt' | 'links' | 'massTreatment' | 'cloud'; params: readonly [number, number] }
  | { kind: 'morph'; params: readonly [string] }
  | { kind: 'shield'; params: readonly [number, number, number] }
);
// Validate the generator's widened JS values without changing the data.
export function isWolfSkill(value: unknown): value is WolfSkill {
  if (typeof value !== 'object' || value === null) return false;
  const skill = value as Record<string, unknown>;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!finite(skill.warmup) || !finite(skill.cooldown) || !finite(skill.chance) || !finite(skill.duration)
      || !Array.isArray(skill.health) || !Array.from(skill.health).every(finite)
      || !Array.isArray(skill.params)) return false;
  const params: readonly unknown[] = skill.params;
  const numbers = (count: number) => params.length === count && Array.from(params).every(finite);
  switch (skill.kind) {
    case 'invisible': return params.length === 0;
    case 'sprint': case 'blink': return numbers(1);
    case 'divide': case 'taunt': case 'links': case 'massTreatment': case 'cloud': return numbers(2);
    case 'shield': return numbers(3);
    case 'morph': return params.length === 1 && typeof params[0] === 'string';
    case 'summon': return params.length === 3 && typeof params[0] === 'string' && finite(params[1]) && finite(params[2]);
    default: return false;
  }
}

export type SkillClock = { skill: WolfSkill; warmupTicks: number; cooldownTicks: number };
export type SkillTower<W> = CloudTower & { ability: number; focus?: W | null; taunt?: W | null };
export type SkillCast<T> = { skill: WolfSkill; end: number; cloudTarget?: T };
export type SkillWolf<W, T> = DamageWolf<W> & {
  id: string; data: DamageWolf<W>['data'] & { summon?: unknown; events?: readonly WolfSkill[] };
  maxHP: number; multiplier: number; finish: number; route: GridPosition[]; nextIndex?: number;
  blocked?: boolean; returning?: boolean; entrance: number; direction?: GridPosition;
  cloneOf?: W; clones?: W[]; awayAim?: boolean;
  descent: number; descentHeight: number;
  invisibleUntil: number; sprintUntil: number; sprintRate: number; tauntUntil: number;
  stopped: number; castAt: number; nextCast: number; skillRandom: number;
  events?: SkillClock[]; casting: SkillCast<T> | null;
};
export type MirrorSpawn<W> = { cloneOf: W; cloneUntil: number; maxHP: number; hp: number };
export type LegacySpawn = { point: GridPosition; parent: number; boss: boolean };
export type SkillEvent =
  | { frame: number; type: 'blink'; wolf: number; distance: number; x: number; y: number }
  | { frame: number; type: 'cast'; wolf: number; skill: WolfSkill['kind']; invisibleUntil?: number }
  | { frame: number; type: 'cast-start'; wolf: number; skill: WolfSkill['kind']; end: number; tower?: string }
  | { frame: number; type: 'link'; wolf: number; caster: number; until: number }
  | { frame: number; type: 'heal'; wolf: number; caster: number; recovery: number; hp: number };
export type SkillDependencies<W extends SkillWolf<W,T>, T extends SkillTower<W>> = {
  activeWolves: readonly W[]; activeTowers: readonly T[]; cloudTargets: readonly T[];
  minimumAbility: number; terrain?: TerrainGrid | null;
  paths: { forward: (wolf: W, frame: number, amount: number, blink: boolean) => boolean;
    clear: (wolf: W, frame: number, reason: 'morph') => void;
    offset: (wolf: W, dx: number, dy: number) => GridPosition | null } | null;
  locate: (wolf: W) => void;
  spawnNear: (wolf: W, ids: string[], multiplier: number, frame: number, summoned: boolean, clone?: MirrorSpawn<W>) => void;
  spawn: (id: string, entrance: number, progress: number, frame: number, summoned: boolean, child?: LegacySpawn) => void;
  discardClone: (wolf: W, frame: number) => void;
  clearDependents: (wolf: W, frame: number) => void;
  sealTower: (tower: T, wolf: W, frame: number, duration: number) => void;
  removeAlive: () => void;
  childAhead: number; castTime: number; castStopExtra: number; castInterval: number;
  onEvent?: (event: SkillEvent) => void;
};

export function createWolfSkills<W extends SkillWolf<W,T>, T extends SkillTower<W>>({
  activeWolves, activeTowers, cloudTargets, minimumAbility, terrain, paths, locate, spawnNear,
  spawn, discardClone, clearDependents, sealTower, removeAlive, childAhead, castTime, castStopExtra, castInterval, onEvent,
}: SkillDependencies<W,T>) {
  function blink(wolf: W, amount: number, frame: number): void {
    if (wolf.blocked || wolf.returning) return;
    const start = wolf.progress;
    if (paths) {
      paths.forward(wolf, frame, amount, true);
      onEvent?.({ frame, type: 'blink', wolf: wolf.index, distance: wolf.progress - start, x: wolf.x, y: wolf.y });
      return;
    }
    let end = Math.min(start + amount, wolf.finish - .001);
    for (let index = Math.floor(start) + 1; terrain && index <= end; index++) {
      const [x, y] = wolf.route[index];
      if ([41, 43, 45].includes(terrain[y]?.[x])) {
        end = index - .001;
        break;
      }
    }
    wolf.progress = Math.max(start, end);
    locate(wolf);
    onEvent?.({ frame, type: 'blink', wolf: wolf.index, distance: wolf.progress - start, x: wolf.x, y: wolf.y });
  }

  function useSkill(wolf: W, skill: WolfSkill, frame: number, cloudTarget?: T): void {
    if (skill.kind === 'invisible') {
      // BaseUnit.addStatus ignores duplicate STATUS_HIDE. The event skill
      // still consumed its chance and cooldown before attempting to add it.
      if (frame >= wolf.invisibleUntil) wolf.invisibleUntil = statusFrame(frame, skill.duration);
      onEvent?.({ frame, type: 'cast', wolf: wolf.index, skill: skill.kind, invisibleUntil: wolf.invisibleUntil });
      return;
    }
    onEvent?.({ frame, type: 'cast', wolf: wolf.index, skill: skill.kind });
    switch (skill.kind) {
      case 'sprint':
        wolf.sprintUntil = frame + toFrames(skill.duration);
        wolf.sprintRate = 1 + skill.params[0];
        break;
      case 'blink':
        blink(wolf, skill.params[0] / 1000, frame);
        break;
      case 'summon':
        spawnNear(wolf, Array<string>(skill.params[1]).fill(skill.params[0]), skill.params[2], frame, true);
        break;
      case 'divide': {
        wolf.poison.length = 0;
        wolf.burn = 0;
        wolf.curse = null;
        wolf.shields = wolf.soulLink = null;
        wolf.invisibleUntil = wolf.sprintUntil = wolf.tauntUntil = 0;
        wolf.speed = wolf.speedSub = 0;
        // Original clearAllMirror precedes construction even if the prior
        // generation is alive. Do not clear soul-link generation here.
        for (const copy of wolf.clones ?? []) if (copy.hp > 0) discardClone(copy, frame);
        wolf.clones = [];
        wolf.awayAim = true;
        spawnNear(wolf, Array<string>(skill.params[0]).fill(wolf.id), wolf.multiplier, frame, false, {
          cloneOf: wolf, cloneUntil: frame + Math.trunc(skill.duration * 1000 / 40),
          maxHP: Math.max(1, Math.floor(wolf.maxHP * skill.params[1])),
          hp: Math.max(1, Math.floor(wolf.hp * skill.params[1])),
        });
        // Only aim at the split body is invalidated; unrelated targets stay locked.
        for (const tower of activeTowers) if (tower.focus === wolf) tower.focus = null;
        break;
      }
      case 'morph':
        paths?.clear(wolf, frame, 'morph');
        clearDependents(wolf, frame);
        wolf.hp = 0;
        removeAlive();
        spawnNear(wolf, [skill.params[0]], 1, frame, false);
        break;
      case 'taunt':
        wolf.tauntUntil = frame + toFrames(skill.duration);
        wolf.speed = wolf.speedSub = 0;
        addShield(wolf, skill.params[1], wolf.tauntUntil, frame);
        for (const tower of activeTowers) {
          if (distance(wolf.x, wolf.y, tower.x, tower.y) <= skill.params[0] / 1000) tower.taunt = wolf;
        }
        break;
      case 'links': {
        const link = { caster: wolf, generation: wolf.linkGeneration, ratio: skill.params[1],
          until: frame + toFrames(skill.duration * 5) };
        for (const target of activeWolves) {
          // The original excludes link-skill owners and already linked targets.
          if (target === wolf || !inFriendlySkillRange(wolf, target, skill.params[0])
              || target.data.events?.some(skill => skill.kind === 'links') || liveLink(target, frame)) continue;
          target.soulLink = link;
          onEvent?.({ frame, type: 'link', wolf: target.index, caster: wolf.index, until: link.until });
        }
        break;
      }
      case 'massTreatment':
        for (const target of activeWolves) {
          if (!inFriendlySkillRange(wolf, target, skill.params[0]) || target.hp >= target.maxHP) continue;
          // Monster.cure receives an int and enforces a minimum of one.
          const recovery = Math.min(target.maxHP - target.hp, Math.max(1, Math.trunc(target.maxHP * skill.params[1])));
          if (recovery <= 0) continue;
          target.hp += recovery;
          onEvent?.({ frame, type: 'heal', wolf: target.index, caster: wolf.index, recovery, hp: target.hp });
        }
        break;
      case 'cloud':
        if (cloudTarget) sealTower(cloudTarget, wolf, frame, skill.params[1]);
        break;
      case 'shield': {
        let selected: W | undefined;
        if (skill.params[0] > 0) for (const target of activeWolves) {
          if (!inFriendlySkillRange(wolf, target, skill.params[0])
              || target.shields?.some(shield => shield.until > frame)) continue;
          if (!selected || target.hp / target.maxHP < selected.hp / selected.maxHP) selected = target;
        }
        selected ??= wolf;
        addShield(selected, skill.params[2], frame + toFrames(skill.params[1]), frame);
        break;
      }
    }
  }

  // Monster.eventSkill selects a cloud target before checkEvent. Tower.distance
  // truncates center distance in sub-grid units, then subtracts half its width (350).
  // Preserve the model's tower enumeration and ability calculation for now.
  function selectCloudTarget(wolf: W, skill: SkillTiming & { kind: 'cloud' | 'divide' | 'taunt' | 'links' | 'massTreatment'; params: readonly [number, number] }, frame: number): T | undefined {
    let closest = skill.params[0];
    let selected: T | undefined;
    for (const tower of cloudTargets) {
      if (frame < tower.cloudUntil || tower.ability < minimumAbility) continue;
      const range = Math.trunc(Math.trunc(distance(wolf.x, wolf.y, tower.x, tower.y) * 1000) - 350);
      if (range > closest || (selected && range === closest)) continue;
      closest = range;
      selected = tower;
    }
    return selected;
  }

  // MonsterEventSkill.warmupAndCooldown: increment/decrement and return
  // false on the same tick, even when the counter reaches its threshold.
  // Warmup is compared to a Number; cooldown is stored in an AS3 int.
  function advanceSkillClock(state: SkillClock): boolean {
    if (state.warmupTicks < state.skill.warmup * 5) {
      state.warmupTicks++;
      return false;
    }
    if (state.cooldownTicks > 0) {
      state.cooldownTicks--;
      return false;
    }
    return true;
  }

  function updateSkills(wolf: W, frame: number, blocked = false): void {
    if (!wolf.events) return;
    // Original eventSkill walks the skill dictionary, ticking each entry
    // even while casting/stunned/silenced. Keep the model's array order and
    // seeded RNG; exact dictionary enumeration and target gates are pending.
    for (const state of wolf.events) {
      const { skill } = state;
      const castBlocked = blocked || wolf.hp <= 0 || wolf.casting || wolf.castStatusTime > 0;
      // Monster.eventSkill bypasses checkEvent entirely for a blink without
      // a nonempty Path. General cast blocking still advances its clock.
      if (!castBlocked && skill.kind === 'blink'
          && (wolf.blocked || (paths && wolf.nextIndex! >= wolf.route.length))) continue;
      const ready = advanceSkillClock(state);
      if (!ready || castBlocked) continue;
      const cloudTarget = skill.kind === 'cloud' ? selectCloudTarget(wolf, skill, frame) : undefined;
      if (skill.kind === 'cloud' && !cloudTarget) continue;
      // Monster.hpType compares Number ratios against BloodSlot thresholds.
      const ratio = wolf.hp / wolf.maxHP;
      const health = ratio === 1 ? 4 : ratio > 2 / 3 ? 3 : ratio > 1 / 3 ? 2 : 1;
      if (!skill.health.includes(health)) continue;
      wolf.skillRandom = (Math.imul(wolf.skillRandom, 1664525) + 1013904223) >>> 0;
      if (wolf.skillRandom / 4294967296 > skill.chance) continue;
      state.cooldownTicks = Math.trunc(skill.cooldown * 5);
      if (['summon', 'cloud', 'massTreatment', 'shield', 'morph'].includes(skill.kind)) {
        // Monster.startCast stores duration * .9 in logical frames.
        // stepMove first checks the remaining count, then decrements it.
        const end = frame + Math.ceil(skill.duration * .9 * 1000 / 40) + 1;
        wolf.casting = { skill, end, cloudTarget };
        wolf.castStatusTime = skill.duration;
        onEvent?.({ frame, type: 'cast-start', wolf: wolf.index, skill: skill.kind, end,
          ...(cloudTarget ? { tower: cloudTarget.key } : {}) });
      } else useSkill(wolf, skill, frame);
    }
  }


  function canCast(wolf: Pick<W, 'frightenedUntil' | 'stunnedUntil' | 'silencedUntil'>, frame: number): boolean {
    return frame >= wolf.frightenedUntil && frame >= wolf.stunnedUntil && frame >= wolf.silencedUntil;
  }

  // The legacy small-wolf summon path is still separately calibrated.
  // Keep its absolute frame timers until its original skill is reconstructed.
  function legacySummon(wolf: W, frame: number): void {
    if (!wolf.data.summon || wolf.cloneOf || (wolf.descent && wolf.descentHeight > 0)) return;
    if (wolf.castAt === frame) {
      if (paths) {
        const [dx, dy] = wolf.direction ?? [1, 0];
        const point: GridPosition = paths.offset(wolf, dx * childAhead, dy * childAhead) ?? [wolf.x, wolf.y];
        spawn('xiaohuil', wolf.entrance, 0, frame, true, { point, parent: wolf.index, boss: false });
      } else spawn('xiaohuil', wolf.entrance, wolf.progress + childAhead, frame, true);
    }
    if (!canCast(wolf, frame)) return;
    if (frame >= wolf.nextCast) {
      wolf.castAt = frame + castTime;
      wolf.stopped = wolf.castAt + castStopExtra;
      wolf.nextCast = frame + castInterval;
    }
  }

  return { useSkill, updateSkills, canCast, legacySummon, selectCloudTarget };
}
