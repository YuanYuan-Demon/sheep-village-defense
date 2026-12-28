import B from '../simulation/battle.ts';
import { poly } from '../simulation/simulation-math.ts';
import { describeBossWave, isRandomBossProportion } from '../evaluation/wave-sampling.ts';
import { sampleDefaults } from '../evaluation/limits.ts';
import type { EvaluationMap, SampleLimits } from '../evaluation/board-constraints.ts';
import type { ReviewMode } from '../evaluation/formal-review.ts';
import type { BattleEvent, WolfData } from '../simulation/battle-contracts.ts';
import type { Route } from '../simulation/route-graph.ts';

export type ProfileMap = Pick<EvaluationMap, 'baseLevel' | 'scoreScale' | 'wolves' | 'expectedCounts' |
  'spacing' | 'entranceRule' | 'scoreMax' | 'boss' | 'randomBoss'>;
export type ProfileGroup = {
  mode: ReviewMode; boss: boolean; air: boolean; count: number; hp: number; speed: number; pressure: number; radius: number;
  fire: number; poison: number; crit: number; frost: number; light: number; beat: number;
  vertigo: number; electric: number; nurses: number; fastFlyers: number; train: number;
};
export type WeightedGroup = ProfileGroup & { weight: number };
type Member = { wolf: WolfData; count: number; hp: number; boss: boolean };

function groupOf(mode: ReviewMode, members: Member[], spacing: number): ProfileGroup {
  const count = members.reduce((n, member) => n + member.count, 0);
  const mean = (fn: (wolf: WolfData) => number) =>
    members.reduce((n, member) => n + member.count * fn(member.wolf), 0) / count;
  const air = members[0].wolf.movement === '飞行';
  const speed = mean(wolf => wolf.speed) / 1000;
  const hp = members.reduce((n, member) => n + member.count * member.hp, 0) / count;
  return {
    mode, boss: members[0].boss, air, count, hp, speed, pressure: count * hp * speed,
    radius: mean(wolf => wolf.width) / 3000,
    fire: mean(wolf => wolf.fire), poison: mean(wolf => wolf.poison),
    crit: mean(wolf => wolf.crit ?? 1), frost: mean(wolf => wolf.frost ?? 1),
    light: mean(wolf => wolf.light ?? 1), beat: mean(wolf => wolf.beat ?? 1),
    vertigo: mean(wolf => wolf.vertigo ?? 1), electric: mean(wolf => Number(!wolf.isolation)),
    nurses: mean(wolf => Number(wolf.name === '护士狼')),
    fastFlyers: air ? mean(wolf => Number(wolf.name === '沙漠飞天狼')) : 0,
    train: Math.max(0, count - 1) * speed * spacing,
  };
}

// Expected initial rosters only. Conditional descendants have no fixed spawn
// probability or route; use their observed exit evidence below instead.
export function waveProfile(map: ProfileMap, score: number, entrances: number, limits?: SampleLimits): WeightedGroup[] {
  const spacing = map.spacing / (map.entranceRule === 0 ? Math.max(1, entrances) : 1);
  const profile: WeightedGroup[] = [];
  let modes = 0;
  function include(mode: ReviewMode, waveScore: number, fill: (add: (id: string, count: number, rate: number, boss: boolean) => void) => void) {
    const level = Math.sqrt(map.baseLevel + waveScore * map.scoreScale);
    const members: Member[] = [];
    fill((id, count, rate, boss) => {
      const wolf = B.wolves[id];
      if (wolf && count > 0) members.push({ wolf, count, boss, hp: Math.max(1, Math.floor(poly(wolf.hp_factor, level) * rate)) });
    });
    const groups: ProfileGroup[] = [];
    for (const boss of [false, true]) for (const air of [false, true]) {
      const subset = members.filter(m => m.boss === boss && (m.wolf.movement === '飞行') === air);
      if (subset.length) groups.push(groupOf(mode, subset, spacing));
    }
    const total = groups.reduce((n, g) => n + g.pressure, 0);
    if (!total) return;
    modes++;
    for (const group of groups) profile.push({ ...group, weight: group.pressure / total });
  }
  include('ordinary', score, add => map.wolves.forEach((id, i) => add(id, map.expectedCounts[i], 1.3, false)));
  // Fixed and legacy searches request the original ordinary-only estimate.
  if (!limits) return profile;
  const counts = { ...sampleDefaults, ...limits };
  const rows = map.randomBoss;
  if (counts.randomBossSamples && rows.length && rows.every(isRandomBossProportion)) {
    include('randomBoss', Math.min(score, map.scoreMax - 1), add => {
      // The sampler inserts exactly one boss. Its difficulty applies to the
      // entire ordinary cohort. Round each possible HP before taking the mean.
      let lower = 0;
      rows.forEach(([threshold, id, difficulty], index) => {
        const upper = index === rows.length - 1 ? 1 : Math.max(lower, Math.min(1, threshold));
        const probability = upper - lower;
        lower = upper;
        map.wolves.forEach((wolf, i) => add(wolf, probability * map.expectedCounts[i], difficulty, false));
        add(id, probability, difficulty, true);
      });
    });
  }
  if (counts.bossSamples && map.boss.length && !describeBossWave(map).missing.length) {
    include('boss', map.scoreMax, add => {
      for (const id of map.boss) {
        const boss = B.wolves[id].pop >= 100;
        add(id, 1, boss ? 1 : .8, boss);
      }
    });
  }
  // Each enabled family gets one vote, independently of its sample count.
  for (const group of profile) group.weight /= modes;
  return profile;
}

type Lane = Pick<ProfileGroup, 'mode' | 'air' | 'boss'> & { entrance: number };
type Birth = { id: string; maxHP: number; route: Route; progress: number };
export type Exit = Lane & Birth & { hp: number; weight: number; count: number; previous?: Birth & { until: number } };
export type Focus = Map<string, Exit | (Lane & { weight: number; id?: undefined })>;

export function exitObserver(mode: ReviewMode, focus: Focus) {
  const spawned = new Map<number, Extract<BattleEvent, { type: 'spawn' }>>();
  const defeated = new Map<number, number>();
  return (event: BattleEvent) => {
    if (event.type === 'spawn') spawned.set(event.wolf, event);
    if (event.type === 'defeat' && event.boss) defeated.set(event.wolf, event.progress);
    if (event.type !== 'leak' || event.reason !== 'exit') return;
    const spawn = spawned.get(event.wolf);
    if (!spawn || !('route' in spawn)) return;
    const { id, entrance, boss, route, progress, maxHP } = spawn;
    const key = [mode, entrance, boss, id].join('/');
    const prior = focus.get(key);
    const weight = (prior?.weight ?? 0) + 1 + event.hp / Math.max(1, maxHP);
    const count = prior?.id ? prior.count + 1 : 1;
    // A transformed or summoned actor has its own spawn id and remaining
    // route. Keep the representative that escaped with the most HP.
    if (prior?.id && prior.hp >= event.hp) {
      focus.set(key, { ...prior, count, weight });
      return;
    }
    const exit: Exit = { mode, id, entrance, boss, air: B.wolves[id].movement === '飞行',
      route, progress, hp: event.hp, maxHP, weight, count };
    // A defeated boss can leave its next form very little time under fire.
    // Keep the predecessor's actual defeat point, never a second leak.
    if (boss && spawn.parent !== undefined && !spawn.summoned && spawn.cloneOf === undefined) {
      const parent = spawned.get(spawn.parent), until = defeated.get(spawn.parent);
      if (parent?.boss && 'route' in parent && until !== undefined && B.wolves[parent.id].reborn?.includes(id)) {
        exit.previous = { id: parent.id, route: parent.route, progress: parent.progress, maxHP: parent.maxHP, until };
      }
    }
    focus.set(key, exit);
  };
}

export function exitGroup(exit: Pick<Exit, 'mode' | 'id' | 'maxHP' | 'boss'>): WeightedGroup {
  const { mode, id, maxHP, boss } = exit;
  return { ...groupOf(mode, [{ wolf: B.wolves[id], count: 1, hp: maxHP, boss }], 0), weight: 1 };
}

export function focusWeight(focus: Focus, { entrance, group }: { entrance: number; group: ProfileGroup }): number {
  let weight = 0;
  for (const target of focus.values()) {
    if (target.entrance === entrance && target.air === group.air && target.mode === group.mode && target.boss === group.boss) {
      weight += target.weight;
    }
  }
  return weight;
}
