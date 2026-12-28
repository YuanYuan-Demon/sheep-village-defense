import { cellKey, position, faces } from '../src/simulation/grid-geometry.ts';
import { towers, supports, towerTypes } from '../src/simulation/tower-attributes.ts';
import { canBuild, fixedBarrierCells, validateTerrain } from '../src/simulation/terrain.ts';
import { sampleDefaults, maxSamples, defaultSearchSeconds, maxSearchSeconds } from '../src/evaluation/limits.ts';
import BattleData from '../src/data/data.js';
import type { EvaluationMap } from '../src/evaluation/board-constraints.ts';
import type { Endpoint, GridKey } from '../src/simulation/grid-geometry.ts';
import type { GridBoard } from '../src/simulation/terrain.ts';
import type { Building, SupportType, TowerType, SupportStat } from '../src/simulation/tower-attributes.ts';

const maps: Readonly<Record<string, EvaluationMap>> = BattleData.maps;
export type PlanLimits = { silver: number; target: number; samples: number; randomBossSamples: number;
  bossSamples: number; searchSeconds: number; gems: Record<string, number>; supports: boolean };
export type Plan = ({ terrain: null; entry: Endpoint; exit: Endpoint } |
  { terrain: number[][]; entry: null; exit: null }) & {
  width: number; height: number; cells: Record<GridKey, Building>; baseline: Record<GridKey, Building>;
  scenario: { map: string; score: number }; limits: PlanLimits;
  barrierCells?: readonly GridKey[];
};
export const sampleFields = ['samples', 'randomBossSamples', 'bossSamples'] as const;
const defaultLimits = { silver: 10000, target: 99, ...sampleDefaults, gems: {}, supports: false };
const gemNames = BattleData.gems;
export const supportLimit = ({ name, limit }: Pick<SupportStat, 'name' | 'limit'>): string =>
  name + '每图最多 ' + limit + ' 个。';
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export function isTowerType(type: unknown): type is TowerType {
  return typeof type === 'string' && towerTypes.some(t => t === type);
}
export function isSupportType(type: unknown): type is SupportType {
  return typeof type === 'string' && Object.hasOwn(supports, type);
}
export const helpers = {
  integer(value: unknown, min: number, max: number, label: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
      throw new Error(label + '须为 ' + min + ' 到 ' + max + ' 的整数。');
    return value;
  },
  contains(key: unknown, width: number, height: number): key is GridKey {
    if (typeof key !== 'string' || !/^[A-X](?:[1-9]|1[0-9]|2[0-4])$/.test(key)) return false;
    const [x, y] = position(key);
    return x < width && y < height;
  },
};

// External JSON is untrusted. Normalize only the historical public plan fields.
export function validatePlan(input: unknown): Plan {
  if (!isRecord(input)) throw new Error('方案格式无效。');
  const { integer, contains } = helpers;
  const width = integer(input.width, 3, 24, '列数');
  const height = integer(input.height, 3, 24, '行数');
  const terrain = input.terrain ? validateTerrain(input.terrain) : null;
  if (terrain && (terrain.length !== height || terrain[0].length !== width)) throw new Error('地形大小与棋盘不一致。');
  function validateEnd(end: unknown): Endpoint {
    if (!isRecord(end) || !contains(end.cell, width, height))
      throw new Error('出入口需要在棋盘边缘并朝外。');
    const dir = faces(...position(end.cell), width, height).find(d => d === end.dir);
    if (!dir) throw new Error('出入口需要在棋盘边缘并朝外。');
    return { cell: end.cell, dir, length: integer(end.length, 1, 4, '引道长度') };
  }
  const geometry = terrain ? { terrain, entry: null, exit: null } :
    { terrain: null, entry: validateEnd(input.entry), exit: validateEnd(input.exit) };
  if (!geometry.terrain && geometry.entry!.cell === geometry.exit!.cell) throw new Error('出入口须在不同格。');
  const grid: GridBoard = geometry.terrain
    ? { width, height, terrain: geometry.terrain, entry: null, exit: null, cells: {} }
    : { width, height, terrain: null, entry: geometry.entry!, exit: geometry.exit!, cells: {} };
  if (input.barrierCells !== undefined) {
    if (!Array.isArray(input.barrierCells) || !input.barrierCells.every(key => contains(key, width, height)))
      throw new Error('阵型含无效的障碍物格子。');
    grid.barrierCells = [...fixedBarrierCells({ ...grid, barrierCells: input.barrierCells })];
  }
  function validateCells(source: unknown): Record<GridKey, Building> {
    if (!isRecord(source)) throw new Error('格子数据无效。');
    const counts = new Map<SupportType, number>();
    return Object.fromEntries(Object.entries(source).map(([key, cell]): [GridKey, Building] => {
      if (!contains(key, width, height) || !isRecord(cell)) throw new Error('格子数据超出棋盘。');
      if (!canBuild(grid, ...position(key))) throw new Error(key + ' 无法建造。');
      const { type } = cell;
      if (type === 'wall') return [key, { type: 'wall' }];
      if (isSupportType(type)) {
        const support = supports[type]!;
        const count = (counts.get(type) ?? 0) + 1;
        if (support.limit !== null && support.limit > 0 && count > support.limit) throw new Error(supportLimit(support));
        counts.set(type, count);
        return [key, { type }];
      }
      if (!isTowerType(type) || (cell.gem && (typeof cell.gem !== 'string' || !Object.hasOwn(gemNames, cell.gem))))
        throw new Error(key + ' 的塔或宝石尚不支持。');
      return [key, { type, level: integer(cell.level, 1, towers[type].lev_max, '塔等级'),
        gem: typeof cell.gem === 'string' ? cell.gem : '' }];
    }));
  }
  const cells = validateCells(input.cells);
  const baseline = validateCells(input.baseline ?? {});
  const scenario = input.scenario;
  const limits = input.limits === undefined ? defaultLimits : input.limits;
  if (!isRecord(scenario) || typeof scenario.map !== 'string' || !Object.hasOwn(maps, scenario.map))
    throw new Error('关卡配置无效。');
  if (!isRecord(limits) || (limits.supports !== undefined && typeof limits.supports !== 'boolean')
      || typeof limits.target !== 'number' || !Number.isFinite(limits.target) || limits.target < 0 || limits.target > 100)
    throw new Error('评估配置无效。');
  const stock = isRecord(limits.gems) ? limits.gems : {};
  const gems = Object.fromEntries(Object.keys(gemNames).map(name =>
    [name, integer(stock[name] ?? 0, 0, 99, '宝石预算')]));
  return {
    width, height, ...(grid.terrain ? { terrain: geometry.terrain!, entry: null, exit: null } :
      { terrain: null, entry: grid.entry!, exit: grid.exit! }), cells, baseline,
    ...(grid.barrierCells?.length ? { barrierCells: grid.barrierCells } : {}),
    scenario: { map: scenario.map, score: integer(scenario.score, 0, maps[scenario.map].scoreMax - 1, '积分') },
    limits: {
      silver: integer(limits.silver, 0, 20000000, '银币预算'), target: limits.target,
      samples: integer(limits.samples, 1, maxSamples, '普通波样本数'),
      randomBossSamples: integer(limits.randomBossSamples ?? defaultLimits.randomBossSamples, 0, maxSamples, '随机 BOSS 混合波样本数'),
      bossSamples: integer(limits.bossSamples ?? defaultLimits.bossSamples, 0, maxSamples, '关底 BOSS 样本数'),
      searchSeconds: integer(limits.searchSeconds ?? defaultSearchSeconds, 1, maxSearchSeconds, '持续搜索时长'),
      gems, supports: limits.supports ?? false,
    },
  };
}

export function initialSelection(board: GridBoard): GridKey {
  if (canBuild(board, 1, 1)) return 'B2';
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (canBuild(board, x, y)) return cellKey(x, y);
    }
  }
  return 'A1';
}
