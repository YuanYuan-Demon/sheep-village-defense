import BattleData from '../data/data.js';
import { cellKey, directions, outside, position } from './grid-geometry.ts';
import { canWalk, terrainAt } from './terrain.ts';
import type { GridBoard } from './terrain.ts';
import { poly, toFrames } from './simulation-math.ts';
import type { Quadratic } from './simulation-math.ts';

export type TowerType = keyof typeof BattleData.towers;
export type SupportType = keyof typeof BattleData.supports;
export type AuraKind = 'damage' | 'rate' | 'range';
export type TowerCell = { type: TowerType; level: number; gem?: string };
export type SupportCell = { type: SupportType };
export type Building = TowerCell | SupportCell | { type: 'wall' };
export type Buildings = Readonly<Record<string, Building>>;
export type TowerBoard = GridBoard & { cells: Buildings };
export type SupportStat = { name: string; price: number; limit: number | null; range: number; kind: AuraKind | null; multiplier: number };
type TowerEffects = { level: number; AoeAP?: number[]; GuidedBul?: number[]; AttackRate?: number[]; DivAP?: number[] };
type TowerStat = {
  name: string; price: number; lev_max: number; range: number; rate: number;
  bHeight: number; bSpeed: number; buffEffect: number; projectile: string;
  build_cost: Quadratic; damage: Quadratic; effects: TowerEffects; pierceHits?: number; pierceRadius?: number;
};
type GemSkill = {
  level: number; BC?: number[]; AoeAP?: number[]; GuidedBul?: number[]; Bultype?: string[];
  Intimidate?: number[]; Poison?: number[]; Crit?: number[]; Vertigo?: number[]; Beat?: number[];
  Cuss?: number[]; ComAP?: number[]; ScaAP?: number[]; BouAP?: number[]; ALLAP?: number[];
  ChangeRange?: number[]; ChangeRate?: number[]; ChangeDam?: number[];
};
export const towers: Record<TowerType, TowerStat> = BattleData.towers;
// Preserve the original null-prototype lookup and shared support values.
export const supports: Partial<Record<string, SupportStat>> = Object.assign(Object.create(null), BattleData.supports);
export const towerTypes: TowerType[] = ['shaota', 'paota', 'sandanta', 'xiangqianta', 'bodongta'];
export const wallCost = 10;
const gemColors = BattleData.gemColors;
const gemSkills: Readonly<Record<string, Partial<Record<TowerType, GemSkill>> | undefined>> = BattleData.gemSkills;
const projectiles: Readonly<Record<string, { radii?: number; fallAcc?: number } | undefined>> = BattleData.projectiles;

export type PiercingLane = { dx: number; dy: number; length: number };
export type Budget = { total: number; panelCost: number; incremental: number; gems: Record<string, number>; supports: Record<string, number> };
function isTowerEntry(entry: [string, Building]): entry is [string, TowerCell] {
  return Object.hasOwn(towers, entry[1].type);
}

export function piercingLanes(board: GridBoard, x: number, y: number, range = -towers.bodongta.range): PiercingLane[] {
  const approaches = new Set<string>();
  if (!board.terrain) {
    for (const gate of [board.entry, board.exit]) {
      for (let step = 1; step <= gate.length; step++) {
        approaches.add(cellKey(...outside(gate, step)));
      }
    }
  }
  return Object.values(directions).map(([dx, dy]) => {
    for (let step = 1; step <= range; step++) {
      const nx = x + dx * step;
      const ny = y + dy * step;
      const key = cellKey(nx, ny);
      if ((!canWalk(board, nx, ny) && !approaches.has(key)) || board.cells[key]) {
        return { dx, dy, length: step - .5 };
      }
    }
    return { dx, dy, length: range - .5 };
  });
}

export function towerCost(type: TowerType, from: number, to: number): number {
  const tower = towers[type];
  let price = from === 0 ? tower.price : 0;
  for (let level = Math.max(2, from + 1); level <= to; level++) {
    price += Math.round(poly(tower.build_cost, level));
  }
  return price;
}

export function budget(cells: Buildings, baseline: Buildings = {}): Budget {
  const gems: Record<string, number> = {};
  const supportCounts: Record<string, number> = {};
  let total = 0;
  let panelCost = 0;
  let incremental = 0;
  for (const [key, cell] of Object.entries(cells)) {
    const old = baseline[key];
    const support = supports[cell.type];
    if (cell.type === 'wall') {
      total += wallCost;
      if (old?.type !== 'wall') incremental += wallCost;
    } else if (support) {
      total += support.price;
      if (old?.type !== cell.type) incremental += support.price;
      supportCounts[cell.type] = (supportCounts[cell.type] ?? 0) + 1;
    } else {
      // A valid layout contains only walls, known supports and towers.
      const tower = cell as TowerCell;
      const cost = towerCost(tower.type, 0, tower.level);
      total += cost;
      panelCost += cost;
      incremental += towerCost(tower.type, old?.type === tower.type ? old.level : 0, tower.level);
      if (tower.gem) gems[tower.gem] = (gems[tower.gem] ?? 0) + 1;
    }
  }
  // The clearance panel counts towers only; resource limits use total.
  return { total, panelCost, incremental, gems, supports: supportCounts };
}

export function inAura(support: Pick<SupportStat, 'kind' | 'range'>, x: number, y: number, towerX: number, towerY: number): boolean {
  const dx = Math.abs(x - towerX);
  const dy = Math.abs(y - towerY);
  return Boolean(support.kind && (dx === 0 || dy === 0) && dx + dy > 0 && dx + dy <= support.range);
}

export function gemEffects(type: TowerType, level: number, gem?: string, tile?: number) {
  const stat = towers[type];
  const skill = gem === undefined ? undefined : gemSkills[gem]?.[type];
  const skillLevel = skill?.level ?? 0;
  const thermal = (skill?.BC?.[0] ?? 0) * skillLevel * (1 + stat.buffEffect * level);
  const splash = skill?.AoeAP ?? stat.effects.AoeAP;
  const guide = skill?.GuidedBul ?? stat.effects.GuidedBul;
  const [groundRate, airRate] = stat.effects.AttackRate ?? [1, 1];
  const projectile = projectiles[skill?.Bultype?.[0] ?? stat.projectile];
  return {
    firePower: thermal > 0 ? Math.floor(thermal ** 2) : 0,
    frostPower: thermal < 0 ? Math.trunc(thermal ** 2) : 0,
    fearChance: skill?.Intimidate ? Math.max(0, .05 + skill.Intimidate[0] * skillLevel) : 0,
    fearTime: toFrames(skill?.Intimidate?.[1] ?? 0),
    poison: (skill?.Poison?.[0] ?? 0) * skillLevel * (tile === 60 ? 2 : 1),
    poisonTime: toFrames(skill?.Poison?.[1] ?? 0),
    critChance: skill?.Crit ? .1 + skill.Crit[0] * skillLevel : 0,
    critBonus: skill?.Crit ? .5 + skill.Crit[1] * skillLevel : 0,
    critEffect: skill?.Crit ? 1.1 + skill.Crit[2] * skillLevel : 1,
    stunChance: (skill?.Vertigo?.[0] ?? 0) * skillLevel,
    stunTime: (skill?.Vertigo?.[1] ?? 0) * 25,
    knockbackChance: (skill?.Beat?.[0] ?? 0) * skillLevel,
    knockbackDistance: (skill?.Beat?.[1] ?? 0) / 1000,
    cursePower: Math.round((skill?.Cuss?.[0] ?? 0) * skillLevel * level),
    curseTime: (skill?.Cuss?.[1] ?? 0) * 25,
    comboChance: skill?.ComAP?.[0] ?? 0,
    comboShots: Math.round((skill?.ComAP?.[1] ?? 0) * skillLevel),
    scatterShots: Math.round((skill?.ScaAP?.[0] ?? 0) * skillLevel),
    extraTargets: Math.floor(.5 + (stat.effects.DivAP?.[0] ?? 0) * stat.effects.level),
    groundRate, airRate, guide,
    lightning: skill?.Bultype?.[0] === 'bullet100',
    bounceCount: Math.round((skill?.BouAP?.[0] ?? 0) * skillLevel),
    bounceRate: skill?.BouAP ? Math.min(1, .35 + skill.BouAP[1] * skillLevel) : 0,
    flash: Boolean(skill?.ALLAP),
    rangeRate: 1 + (skill?.ChangeRange?.[1] ?? 0) * skillLevel,
    minRange: skill?.ALLAP ? 0 : Math.max(.35, (skill?.ChangeRange?.[3] ?? 0) / 1000),
    rateMultiplier: skill?.ChangeRate ? skill.ChangeRate[0] + skill.ChangeRate[1] * skillLevel + 1 : 1,
    splashRadius: (splash?.[0] ?? 0) / 1000,
    splashMultiplier: Math.min(1, splash?.[1] ?? 0),
    projectileRadius: (projectile?.radii ?? 0) / 1000,
    arc: (projectile?.fallAcc ?? 0) / 1000,
  };
}

export function towerAbility({ type, level, gem }: TowerCell): number {
  const tier = Number(gem?.slice(-1)) || 0;
  if (type === 'xiangqianta') return tier ? level * (8 + 2 * tier) / 5 : 0;
  return level * (10 + tier) / 10;
}

export function availableGems(stock: Readonly<Record<string, number>>): string[] {
  return Object.keys(gemColors).map((color) => {
    for (let tier = 5; tier >= 1; tier--) {
      const gem = color + tier;
      if (stock[gem] > 0) return gem;
    }
    return '';
  }).filter(Boolean);
}

export function prepareTowerRoster(board: TowerBoard) {
  const cells = Object.entries(board.cells);
  const auras = cells.filter(([, cell]) => supports[cell.type]?.kind)
    .map(([key, cell]) => ({ spot: position(key), support: supports[cell.type]! }));
  const towerCells = cells.filter(isTowerEntry);
  const inactiveTowers = towerCells.filter(([, cell]) => cell.type === 'xiangqianta' && !cell.gem)
    .map(([key]) => {
      const [x, y] = position(key);
      return { key, x, y, ability: 0 };
    });
  const roster = towerCells.filter(([, cell]) => cell.type !== 'xiangqianta' || cell.gem)
    .sort(([first], [second]) => {
      const [ax, ay] = position(first);
      const [bx, by] = position(second);
      return ay - by || ax - bx;
    })
    .map(([key, cell]) => {
      const { type, level, gem } = cell;
      const stat = towers[type];
      const [x, y] = position(key);
      const modelTier = Math.min(6, Math.trunc(level / stat.lev_max * 5) + 2);
      const heightScale = modelTier === 4 ? 1.2 : modelTier >= 5 ? 1.4 : 1;
      const cannon = type === 'paota';
      const guided = type === 'sandanta';
      const piercing = Boolean(stat.pierceHits);
      const aura = { damage: 1, rate: 1, range: 1 };
      for (const { spot, support } of auras) {
        if (inAura(support, ...spot, x, y)) {
          aura[support.kind!] = Math.max(aura[support.kind!], support.multiplier);
        }
      }
      const effect = gemEffects(type, level, gem, terrainAt(board, x, y));
      const range = piercing ? Math.floor(stat.range * aura.range) : Math.ceil(stat.range * aura.range * effect.rangeRate);
      const shift = gem === undefined ? undefined : gemSkills[gem]?.[type];
      const change = shift?.ChangeDam;
      const baseDamage = poly(stat.damage, level);
      const damage = change && shift
        ? Math.round((change[2] + change[3] * level + change[4] * level ** 2) * (1 + change[1] * shift.level)
          + change[0] * shift.level)
        : Math.round(baseDamage);
      // BuildingData rounds the configured rate*10. Tower.rate applies
      // ChangeRate (optionally replacing base), rounds, then ceils wall aura.
      const baseRate = Math.round(stat.rate * 10);
      const changeRate = shift?.ChangeRate;
      const gemRate = changeRate
        ? Math.round((changeRate[2] || baseRate) * effect.rateMultiplier) : baseRate;
      const rate = Math.ceil(gemRate * aura.rate);
      return {
        key, x, y, cannon, guided, magic: type === 'xiangqianta', range: range / 1000,
        ability: towerAbility(cell),
        lanes: piercing ? piercingLanes(board, x, y, -range) : null,
        pierceRadius: stat.pierceRadius, pierceHits: stat.pierceHits,
        damage: Math.ceil(damage * aura.damage),
        height: stat.bHeight * heightScale / 1000,
        ...effect,
        cooldownRate: rate, cooldown: Math.ceil(2500 / rate), speed: stat.bSpeed / 1000,
      };
    });
  return { roster, inactiveTowers };
}
