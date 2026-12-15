import BattleData from '../data/data.js';
import { cellKey, inside, position } from './grid-geometry.ts';
import type { Endpoint, GridBounds, GridKey, GridPosition } from './grid-geometry.ts';

export type TerrainGrid = readonly (readonly number[])[];
export type CellOccupancy = Readonly<Record<GridKey, unknown>>;
export type ManualBoard = GridBounds & {
  terrain?: null | undefined;
  entry: Endpoint;
  exit: Endpoint;
  cells: CellOccupancy;
  barrierCells?: readonly GridKey[];
};
export type TerrainBoard = GridBounds & {
  terrain: TerrainGrid;
  entry?: Endpoint | null;
  exit?: Endpoint | null;
  cells: CellOccupancy;
  barrierCells?: readonly GridKey[];
};
export type GridBoard = ManualBoard | TerrainBoard;
export type TerrainFlag = 'canBuild' | 'canWalk' | 'canFly';
type TerrainRule = Record<TerrainFlag, boolean>;
const terrainTypes: Readonly<Record<number, TerrainRule | undefined>> = BattleData.terrainTypes;

function terrainRule(board: GridBoard, x: number, y: number): TerrainRule | undefined {
  const tile = terrainAt(board, x, y);
  return tile === undefined ? undefined : terrainTypes[tile];
}

export type TerrainLandmarks = {
  entrances: GridPosition[];
  exits: Set<GridKey>;
  portals: Map<number, GridPosition>;
};

export const terrainAt = (board: Pick<GridBoard, 'terrain'>, x: number, y: number): number | undefined => board.terrain?.[y]?.[x];
export const terrainAllows = (board: GridBoard, x: number, y: number, flag: TerrainFlag): boolean => inside(board, x, y)
  && (!board.terrain || terrainRule(board, x, y)?.[flag] === true);
// Site eligibility, not vacancy: the editor and candidate validator also
// call this for existing buildings. Original GameMap.canBuild checks both.
export const canBuild = (board: GridBoard, x: number, y: number): boolean => !board.barrierCells?.includes(cellKey(x, y))
  && (board.terrain ? terrainRule(board, x, y)?.canBuild === true
    : ![board.entry.cell, board.exit.cell].includes(cellKey(x, y)));
export const groundOpen = (board: GridBoard, x: number, y: number, isBarrier: (key: GridKey) => boolean | undefined): boolean => terrainAllows(board, x, y, 'canWalk')
  && !isBarrier(cellKey(x, y)) && !board.cells?.[cellKey(x, y)];
export const canWalk = (board: GridBoard, x: number, y: number): boolean => groundOpen(board, x, y, key => board.barrierCells?.includes(key));
export const canFly = (board: GridBoard, x: number, y: number): boolean => terrainAllows(board, x, y, 'canFly');

export function terrainLandmarks({ terrain, width, height }: Pick<TerrainBoard, 'terrain' | 'width' | 'height'>): TerrainLandmarks {
  const entrances: GridPosition[] = [];
  const exits = new Set<GridKey>();
  const portals = new Map<number, GridPosition>();
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const tile = terrain[y][x];
      if (tile === 31) entrances.push([x, y]);
      if (tile === 32) exits.add(cellKey(x, y));
      if ([42, 44, 46].includes(tile) && !portals.has(tile - 1)) portals.set(tile - 1, [x, y]);
    }
  }
  return { entrances, exits, portals };
}

// Fixed map-instance occupancy, not a terrain code or purchased building.
// Only explicit data are accepted; an absent layer preserves existing behavior.
export function fixedBarrierCells(board: GridBoard): Set<GridKey> {
  if (board.barrierCells === undefined) return new Set<GridKey>();
  if (!Array.isArray(board.barrierCells)) throw new Error('Invalid barrierCells');
  const blocked = new Set<GridKey>();
  for (const key of board.barrierCells) {
    if (typeof key !== 'string' || !/^[A-Z][1-9][0-9]*$/.test(key) || blocked.has(key))
      throw new Error('Invalid or duplicate barrier cell: ' + key);
    const [x, y] = position(key);
    const tile = terrainAt(board, x, y);
    if (x < 0 || y < 0 || x >= board.width || y >= board.height ||
        !terrainAllows(board, x, y, 'canWalk') || (tile !== undefined && [31, 32, 41, 42, 43, 44, 45, 46].includes(tile)) ||
        key === board.entry?.cell || key === board.exit?.cell || board.cells[key])
      throw new Error('Invalid or overlapping barrier cell: ' + key);
    blocked.add(key);
  }
  return blocked;
}
