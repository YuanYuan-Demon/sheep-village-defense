import BattleData from '../src/data/data.js';
import { position, faces } from '../src/simulation/grid-geometry.ts';
import { canBuild, fixedBarrierCells, validateTerrain } from '../src/simulation/terrain.ts';
import { supports, towers } from '../src/simulation/tower-attributes.ts';
import { maxSamples, maxSearchSeconds } from '../src/evaluation/limits.ts';
import type { EvaluationMap } from '../src/evaluation/board-constraints.ts';
import { isRecord as record, isTowerType, isSupportType } from '../web/plan-state.ts';
import type { GridKey, Endpoint } from '../src/simulation/grid-geometry.ts';
import type { GridBoard } from '../src/simulation/terrain.ts';
import type { Building } from '../src/simulation/tower-attributes.ts';
import type { SearchBoard, SearchCaps } from '../src/evaluation/search-orchestration.ts';
import type { SearchRequest } from '../web/search-protocol.ts';

const maps: Readonly<Record<string, EvaluationMap>> = BattleData.maps;
const gemTypes = BattleData.gems;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function validateSearch(input: unknown): SearchRequest {
  if (!record(input) || !record(input.board) || !record(input.caps)) throw new Error('搜索参数无效。');
  const { board, caps, target } = input;
  const { width, height, scenario, entry, exit } = board;
  if (!integer(width, 3, 24) || !integer(height, 3, 24)) throw new Error('棋盘宽高须在 3 至 24 格之间。');
  if (!record(scenario) || typeof scenario.map !== 'string' || !Object.hasOwn(maps, scenario.map)
      || !integer(scenario.score, 0, maps[scenario.map].scoreMax - 1)) throw new Error('关卡或积分无效。');

  const bounds = { width, height };
  function contains(key: unknown): key is GridKey {
    if (typeof key !== 'string' || !/^[A-X](?:[1-9]|1[0-9]|2[0-4])$/.test(key)) return false;
    const [x, y] = position(key);
    return x < bounds.width && y < bounds.height;
  }
  const barriers = board.barrierCells;
  if (barriers !== undefined && (!Array.isArray(barriers) || !barriers.every(contains)))
    throw new Error('阵型含无效的障碍物格子。');
  const common = { width, height, cells: {}, barrierCells: barriers as GridKey[] | undefined };
  let grid: GridBoard;
  if (board.terrain != null) {
    const terrain = validateTerrain(board.terrain);
    if (terrain.length !== height || terrain[0].length !== width) throw new Error('地形尺寸与棋盘不一致。');
    grid = { ...common, terrain, entry: null, exit: null };
  } else {
    if (scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    const validEnd = (end: unknown): end is Endpoint => record(end) && contains(end.cell)
      && faces(...position(end.cell), width, height).some(dir => dir === end.dir) && integer(end.length, 1, 4);
    if (!validEnd(entry) || !validEnd(exit) || entry.cell === exit.cell) throw new Error('出入口设置无效。');
    grid = { ...common, terrain: null, entry, exit };
  }

  if (barriers !== undefined) grid.barrierCells = [...fixedBarrierCells(grid)];
  function validateLayout(layout: unknown): Record<GridKey, Building> {
    if (!record(layout)) throw new Error('阵型格子数据无效。');
    const supportCounts = new Map<string, number>();
    return Object.fromEntries(Object.entries(layout).map(([key, cell]): [GridKey, Building] => {
      if (!record(cell) || !contains(key) || !canBuild(grid, ...position(key))) {
        throw new Error('阵型含不可建造的格子。');
      }
      if (cell.type === 'wall') return [key, { ...cell, type: 'wall' }];
      if (isSupportType(cell.type)) {
        const count = (supportCounts.get(cell.type) ?? 0) + 1;
        const limit = supports[cell.type]!.limit;
        if (limit !== null && count > limit) throw new Error('节日建筑超过数量限制。');
        supportCounts.set(cell.type, count);
        return [key, { ...cell, type: cell.type }];
      }
      if (!isTowerType(cell.type) || !integer(cell.level, 1, towers[cell.type].lev_max)
          || (cell.gem != null && cell.gem !== '' && (typeof cell.gem !== 'string' || !Object.hasOwn(gemTypes, cell.gem)))) {
        throw new Error('阵型含无效的塔等级或宝石。');
      }
      return [key, { ...cell, type: cell.type, level: cell.level, ...(cell.gem == null
        ? { gem: undefined } : { gem: cell.gem as string }) }];
    }));
  }

  const cells = validateLayout(board.cells);
  const baseline = validateLayout(board.baseline ?? {});
  const reference = board.searchReference == null ? board.searchReference : validateLayout(board.searchReference);
  if (!integer(caps.silver, 0, 20000000) || (caps.supports != null && typeof caps.supports !== 'boolean')
      || !record(caps.gems) || Object.entries(caps.gems).some(([gem, count]) =>
        !Object.hasOwn(gemTypes, gem) || !integer(count, 0, 99))) throw new Error('资源预算无效。');
  if (typeof target !== 'number' || !Number.isFinite(target) || target < 0 || target > 1)
    throw new Error('目标稳定率须在 0% 至 100% 之间。');
  if (board.searchMode !== undefined && typeof board.searchMode !== 'string') throw new Error('搜索模式无效。');
  if (caps.searchSeconds != null && !integer(caps.searchSeconds, 1, maxSearchSeconds)) throw new Error('搜索时长无效。');
  if (caps.searchSeed !== undefined && !integer(caps.searchSeed, 0, 0xffffffff)) throw new Error('搜索种子无效。');
  if (caps.profile !== undefined && typeof caps.profile !== 'boolean') throw new Error('性能统计开关无效。');
  function validateSamples(source: Record<string, unknown>): void {
    for (const key of ['samples', 'randomBossSamples', 'bossSamples'] as const) {
      if (source[key] !== undefined && !integer(source[key], key === 'samples' ? 1 : 0, maxSamples))
        throw Error('波次样本数无效。');
    }
  }
  validateSamples(caps);
  if (board.limits != null) {
    if (!record(board.limits)) throw Error('评估参数无效。');
    validateSamples(board.limits);
  }
  if (caps.alnsStrategy !== undefined && caps.alnsStrategy !== 'legacy' && caps.alnsStrategy !== 'adaptive')
    throw Error('ALNS 策略无效。');
  if (caps.alnsCost !== undefined && caps.alnsCost !== 'time' && caps.alnsCost !== 'work')
    throw Error('ALNS 成本模式无效。');
  if (caps.alnsAblation !== undefined && (!record(caps.alnsAblation) ||
      Object.entries(caps.alnsAblation).some(([key, value]) =>
        !['ucb', 'timeReward', 'dynamicDestroy', 'escape'].includes(key) || typeof value !== 'boolean')))
    throw Error('ALNS 消融配置无效。');
  // Preserve optional solver-specific fields from valid API clients. Required geometry,
  // layouts and all resource/search controls above are validated at the wire boundary.
  const validatedBoard = { ...board, ...grid, scenario, cells, baseline, searchReference: reference } as SearchBoard;
  const validatedCaps = { ...caps, supports: caps.supports ?? undefined,
    searchSeconds: caps.searchSeconds ?? undefined } as SearchCaps;
  return { board: validatedBoard, caps: validatedCaps, target };
}
