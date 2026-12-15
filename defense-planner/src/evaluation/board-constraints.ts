import BattleData from '../data/data.js';
import TerrainData from '../data/terrain-data.js';
import B from '../simulation/battle.ts';
import type { BattleBoard } from '../simulation/battle-contracts.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Budget, Building, TowerCell, Buildings } from '../simulation/tower-attributes.ts';
import type { OrdinaryMap, BossMap, RandomBossMap, WaveConfigMap } from './wave-sampling.ts';

export type EvaluationMap = OrdinaryMap & BossMap & RandomBossMap & WaveConfigMap & {
  name: string; wolves: readonly string[]; expectedCounts: readonly number[];
  baseLevel: number; scoreScale: number; entranceRule: number; intervalMs: number;
};
export type SampleLimits = { samples?: number; randomBossSamples?: number; bossSamples?: number };
export type EvaluationScenario = { map: string; score: number; mode?: string; difficulty?: number; spacing?: number;
  timingIndex?: number; population?: number; pool?: string; wave?: string };
export type EvaluationBoard = BattleBoard & { scenario: EvaluationScenario; limits?: SampleLimits; baseline?: Buildings };
export type RouteRequirements = { ground: boolean; air: boolean };
export type BudgetCaps = { silver: number; supports?: boolean; gems?: Readonly<Record<string, number>> };
export type BudgetInput = Pick<Budget, 'total' | 'gems'> & Partial<Budget>;
export type ValidatedCandidate = { budget: Budget; routes: Routes };
export const maps: Readonly<Record<string, EvaluationMap>> = B.maps;
const terrainData: Readonly<Record<string, number[][] | undefined>> = TerrainData;
function isTowerCell(cell: Building): cell is TowerCell {
  return B.towerTypes.some(type => type === cell.type);
}

const knownTiles = new Set([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 31, 32,
  41, 42, 43, 44, 45, 46, 50, 51, 52, 60, 61, 71, 72, 73, 74]);

export function validateTerrain(input: unknown): number[][] {
  if (!Array.isArray(input) || input.length < 3 || input.length > 24
      || !Array.isArray(input[0]) || input[0].length < 3 || input[0].length > 24) {
    throw new Error('地形须为 3 至 24 行、3 至 24 列的方格。');
  }
  const width = input[0].length;
  const valid = input.every((row) => Array.isArray(row) && row.length === width
    && row.every((tile: unknown) => typeof tile === 'number' && knownTiles.has(tile)));
  if (!valid) throw new Error('地形各行须等宽，并使用支持的地形编号。');
  const tiles = input.flat();
  if (!tiles.includes(31) || !tiles.includes(32)) throw new Error('地形须包含入口和出口。');
  for (const entry of [41, 43, 45]) {
    if (tiles.includes(entry) && !tiles.includes(entry + 1)) throw new Error('传送入口缺少对应出口。');
  }
  return input.map((row: number[]) => [...row]);
}

export function parseTerrain(text: string): number[][] {
  if (text.trim().startsWith('[')) return validateTerrain(JSON.parse(text));
  const symbols: Record<string, number | undefined> = { '.': 10, '#': 20, S: 31, E: 32, '~': 14, '^': 17 };
  return validateTerrain(text.trim().split(/\r?\n/).map((row) =>
    [...row.replace(/\s/g, '').toUpperCase()].map((symbol) => symbols[symbol])));
}

export function loadBoard(mapId: string, customTerrain?: unknown): EvaluationBoard {
  if (!Object.hasOwn(B.maps, mapId)) throw new Error('关卡配置无效。');
  const map = maps[mapId];
  const rawTerrain = customTerrain ?? terrainData[mapId];
  const terrain = rawTerrain ? validateTerrain(rawTerrain) : null;
  return {
    width: terrain ? terrain[0].length : 6,
    height: terrain ? terrain.length : 6,
    ...(terrain ? { terrain, entry: null, exit: null } : {
      terrain: null, entry: { cell: 'A1', dir: 'north' as const, length: 2 },
      exit: { cell: 'F5', dir: 'east' as const, length: 1 },
    }),
    cells: {},
    baseline: {},
    scenario: {
      map: mapId, mode: 'single', score: Math.max(0, map.scoreMax - 1),
      difficulty: 1.3, spacing: map.spacing, timingIndex: 0,
      population: map.population, pool: map.wolves.join(' '), wave: map.wolves.join(' '),
    },
  };
}

export function mapWolfIds(map: EvaluationMap): string[] {
  const ids = new Set([...map.wolves, ...map.boss, ...map.randomBoss.map(([, id]) => {
    if (typeof id !== 'string') throw Error('随机 BOSS 抽样配置无效。');
    return id;
  })]);
  for (const id of ids) {
    const wolf = B.wolves[id];
    for (const child of wolf?.reborn ?? []) ids.add(child);
    for (const { kind, params } of wolf?.events ?? []) {
      if (kind === 'morph' || kind === 'summon') ids.add(params[0]);
    }
  }
  return [...ids].filter((id) => Object.hasOwn(B.wolves, id));
}

export function mapWarnings(board: EvaluationBoard): string[] {
  const map = maps[board.scenario.map];
  const warnings = [];
  if (!board.terrain && board.scenario.map !== 'm2') return ['请先录入该关的地形。'];
  const tiles = board.terrain?.flat() ?? [];
  if (tiles.some((tile) => [50, 51, 52, 61, 71, 72, 73, 74].includes(tile))) {
    warnings.push('弹簧、木箱、传送带按静态地形估算。');
  }
  if ([42, 44, 46].some((tile) => tiles.filter((id) => id === tile).length > 1)) {
    warnings.push('多出口传送阵按首个对应出口估算。');
  }
  const includedWolves = mapWolfIds(map);
  if (includedWolves.some((id) => B.wolves[id].airborne)) warnings.push('空降点按到出口的格数抽样。');
  const skills = includedWolves.filter((id) => B.wolves[id]?.otherSkills.length)
    .map((id) => B.wolves[id].name);
  if (skills.length) warnings.push([...new Set(skills)].join('、') + '包含部分未建模的技能。');
  return warnings;
}

export function routeRequirements(map: EvaluationMap): RouteRequirements {
  const ids = mapWolfIds(map);
  return {
    ground: ids.some((id) => B.wolves[id].movement !== '飞行'),
    air: ids.some((id) => B.wolves[id].movement === '飞行'),
  };
}

export function hasRoutes(routes: Routes, { ground: usesGround, air: usesAir }: RouteRequirements) {
  return (!usesGround || (routes.ground.length && routes.ground.every(Boolean)))
    && (!usesAir || (routes.air.length && routes.air.every(Boolean)));
}

export function canEvaluate(board: EvaluationBoard): Routes {
  if (!board.terrain && board.scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
  const routes = B.findRoutes(board);
  if (!hasRoutes(routes, routeRequirements(maps[board.scenario.map]))) {
    throw new Error('至少一个入口的地面或飞行路线被堵住。');
  }
  return routes;
}

export function withinBudget(budget: BudgetInput, caps: BudgetCaps): boolean {
  return Number.isFinite(budget.total) && budget.total >= 0 && budget.total <= caps.silver
    && (caps.supports !== false || !Object.values(budget.supports ?? {}).some((count) => count > 0))
    && Object.entries(budget.gems)
    .every(([name, count]) => count <= (caps.gems?.[name] ?? 0))
    && Object.entries(budget.supports ?? {}).every(([type, count]) => {
      const support = B.supports[type];
      return support && (support.limit === null || count <= support.limit);
    });
}

// All search paths, including references and final results, share this gate.
export function validateCandidate(board: BattleBoard, caps: BudgetCaps, canUseRoutes: (routes: Routes) => unknown,
  resolveRoutes: (board: BattleBoard) => Routes | null = B.findRoutes): ValidatedCandidate | null {
  if (!board.cells || typeof board.cells !== 'object' || Array.isArray(board.cells)) return null;
  for (const [key, cell] of Object.entries(board.cells)) {
    if (!/^[A-Z][1-9][0-9]*$/.test(key) || !cell || typeof cell !== 'object') return null;
    const [x, y] = B.position(key);
    if (x < 0 || x >= board.width || y < 0 || y >= board.height || !B.canBuild(board, x, y)) return null;
    if (cell.type === 'wall' || Object.hasOwn(B.supports, cell.type)) continue;
    if (!isTowerCell(cell)) return null;
    const tower = B.towers[cell.type];
    if (!Number.isInteger(cell.level) || cell.level < 1 || cell.level > tower.lev_max
        || (cell.gem && !Object.hasOwn(BattleData.gemSkills, cell.gem))) return null;
  }
  const budget = B.budget(board.cells);
  if (!withinBudget(budget, caps)) return null;
  const routes = resolveRoutes(board);
  return routes && canUseRoutes(routes) ? { budget, routes } : null;
}
