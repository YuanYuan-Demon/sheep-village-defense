import { distance, outside, position } from './grid-geometry.ts';
import type { GridKey, GridPosition } from './grid-geometry.ts';
import { groundGraph, shortestRoute } from './route-graph.ts';
import type { Route, RouteLayer } from './route-graph.ts';
import type { GridBoard, TerrainBoard } from './terrain.ts';
import BattleData from '../data/data.js';
import geometry from './flash-airborne-geometry.ts';
import type { CellPredicate, RandomSource } from './flash-airborne-geometry.ts';
import { framesPerSecond } from './simulation-math.ts';

export type AirbornePlacement =
  | { method: 'ring'; point: GridPosition; ring: GridPosition; raw: GridPosition; grid: GridPosition }
  | { method: 'path-fallback'; point: GridPosition; ring: GridPosition | null; grid: GridPosition; index: number }
  | { method: 'unresolved'; point?: never; ring: GridPosition | null };

const terrainTypes: Readonly<Record<number, { isBlackHole: boolean } | undefined>> = BattleData.terrainTypes;

// Monster.setFlyHeight samples the ring before considering obstacles.
// Static and dynamic paths must consume the same draws up to the reachability check.
export function sampleAirborneRing(board: GridBoard, exits: GridPosition[], minimum: number, maximum: number,
    random: RandomSource, canWalk: CellPredicate, isTeleport: CellPredicate) {
  const ring = geometry.chooseRing({ width: board.width, height: board.height, exits, minimum, maximum,
    isEffective: (x,y) => !board.terrain || terrainTypes[board.terrain[y][x]]?.isBlackHole === false, random });
  if (!ring) return null;
  const raw = geometry.perturb(ring, random);
  return { ring, raw, landing: geometry.nearestLanding(raw, canWalk, isTeleport) };
}

// Static motion retains grid centers and BFS. Only the placement geometry is shared.
export function terrainAirborneRoute(board: TerrainBoard, layer: RouteLayer, entrances: readonly (Route | null)[],
    minimum: number, maximum: number, random: RandomSource): { route: Route | null; placement: AirbornePlacement } {
  // GameMapData.onComplete registers Teleport by entrance posId, not by its destination.
  const sample = sampleAirborneRing(board, [...layer.exits].map(position), minimum, maximum, random, layer.isOpen,
    (x, y) => [41, 43, 45].includes(board.terrain[y][x]));
  if (sample?.landing) {
    const { ring, raw, landing: { grid } } = sample;
    const route = shortestRoute(grid, layer);
    if (route) return { route, placement: { method: 'ring', point: [...grid], ring, raw, grid: [...grid] } };
  }
  const ring = sample?.ring ?? null;
  const length = geometry.randomPathLength(minimum, maximum, random);
  const path = entrances[Math.floor(random() * entrances.length)];
  if (path) {
    const index = geometry.fallbackIndex(path.length, length, random);
    const grid = path[index];
    if (grid) {
      // Consume the fallback jitter even though static motion snaps to the cell.
      geometry.perturb(grid, random);
      return { route: path.slice(index), placement: { method: 'path-fallback', ring, point: [...grid], grid: [...grid], index } };
    }
  }
  return { route: null, placement: { method: 'unresolved', ring } };
}

export type ChildRoute = { route: Route | null; progress: number; approach?: boolean };

// Express a fractional start on the selected route without changing the
// constant per-segment speed of the static movement model.
function joinRoute(route: Route, x: number, y: number, gap: number): ChildRoute {
  if (gap < 1e-8 || gap > 1) return { route, progress: 0 };
  if (route.length > 1) {
    const [nextX, nextY] = route[1];
    if (Math.abs(gap + distance(x, y, nextX, nextY) - 1) < 1e-8) return { route, progress: gap };
  }
  const [column, row] = route[0];
  route.unshift([column + (x - column) / gap, row + (y - row) / gap]);
  return { route, progress: 1 - gap, approach: true };
}

// Resume from the actual cell, without selecting a different connected
// start if the displacement left the unit stranded.
export function routeAfterShift(layer: RouteLayer, x: number, y: number): ChildRoute {
  const grid: GridPosition = [Math.round(x), Math.round(y)];
  const route = layer.isOpen(...grid) ? shortestRoute(grid, layer) : null;
  return route ? joinRoute(route, x, y, distance(x, y, ...grid)) : { route: null, progress: 0 };
}

export type StaticJostle = { target: GridPosition; frames: number };
export type RebirthRoute = ChildRoute & { point: GridPosition; blocked: boolean; jostle?: StaticJostle };

// Monster.startReincarnate sets the child's position before jostle. Select
// the nearest walkable non-portal cell first, without filtering by exit
// reachability. A disconnected landing must not teleport to a better route.
export function terrainRebirthRoute(board: TerrainBoard, layer: RouteLayer, point: GridPosition): RebirthRoute {
  const landing = geometry.nearestLanding(point, layer.isOpen, (x, y) => [41, 43, 45].includes(board.terrain[y][x]));
  if (!landing) return { point, route: [point], progress: 0, blocked: true };
  const { grid, sub } = landing;
  const frames = Math.trunc(distance(...point, ...sub) * framesPerSecond);
  const route = shortestRoute(grid, layer);
  const path = route ? joinRoute(route, ...sub, distance(...grid, ...sub)) : { route: [sub], progress: 0 };
  return { ...path, point, blocked: !route, jostle: frames ? { target: sub, frames } : undefined };
}

export function pathFromPoint(board: GridBoard, layer: RouteLayer, x: number, y: number): ChildRoute {
  const spots: [number, number, number][] = [];
  for (let row = 0; row < board.height; row++) {
    for (let column = 0; column < board.width; column++) {
      if (layer.isOpen(column, row)) spots.push([column, row, distance(x, y, column, row)]);
    }
  }
  spots.sort((a, b) => a[2] - b[2]);
  for (const [column, row, gap] of spots) {
    const route = shortestRoute([column, row], layer);
    if (!route) continue;
    if (!board.terrain) {
      for (let step = 1; step <= board.exit.length; step++) route.push(outside(board.exit, step));
    }
    return joinRoute(route, x, y, gap);
  }
  return { route: null, progress: 0 };
}


export function landingCells(board: GridBoard, minimum: number, maximum: number): GridPosition[] {
  const { edges, exits } = groundGraph(board);
  const incoming = new Map<GridKey, GridKey[]>([...edges.keys()].map((key) => [key, []]));
  for (const [key, neighbors] of edges) {
    for (const neighbor of neighbors) incoming.get(neighbor)!.push(key);
  }
  const steps = new Map(exits.map((key) => [key, 0]));
  const queue = [...exits];
  let bestGap = Infinity;
  const choices: GridPosition[] = [];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    const distance = steps.get(key)!;
    for (const previous of incoming.get(key) ?? []) {
      if (steps.has(previous)) continue;
      steps.set(previous, distance + 1);
      queue.push(previous);
    }
    if (!distance) continue;
    const gap = Math.max(0, minimum - distance, distance - maximum);
    if (gap > bestGap) continue;
    if (gap < bestGap) choices.length = 0;
    bestGap = gap;
    choices.push(position(key));
  }
  return choices;
}
