import { cellKey, position, outside, terrainDirections, manualDirections } from './grid-geometry.ts';
import type { GridBounds, GridKey, GridPosition } from './grid-geometry.ts';
import { canFly, groundOpen, fixedBarrierCells, terrainAt, terrainLandmarks } from './terrain.ts';
import type { GridBoard, ManualBoard, TerrainLandmarks } from './terrain.ts';

export type Route = GridPosition[];
export type Routes = { ground: (Route | null)[]; air: (Route | null)[] };
export type RouteLayer = {
  entrances: GridPosition[];
  exits: Set<GridKey>;
  isOpen: (x: number, y: number) => boolean;
  visitNeighbors: (x: number, y: number, visit: (nx: number, ny: number) => void) => void;
};
export type RouteGraph = {
  edges: Map<GridKey, GridKey[]>;
  entrances: GridKey[];
  exits: GridKey[];
};
export type WalkSegment = [number, number, number, number];

export function routeLayer(board: GridBoard, flying: boolean, landmarks?: TerrainLandmarks): RouteLayer {
  const { terrain } = board;
  const barriers = fixedBarrierCells(board);
  const { entrances, exits, portals } = landmarks ?? {
    entrances: [position(board.entry!.cell)], exits: new Set([board.exit!.cell]), portals: undefined,
  };
  const steps = terrain ? terrainDirections : manualDirections;
  const isOpen = (x: number, y: number) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key));
  function visitNeighbors(x: number, y: number, visit: (nx: number, ny: number) => void) {
    const tile = terrainAt(board, x, y);
    const portal = tile === undefined ? undefined : portals?.get(tile);
    if (portal) {
      if (isOpen(...portal)) visit(...portal);
      return;
    }
    for (const [dx, dy] of steps) {
      if (isOpen(x + dx, y + dy)) visit(x + dx, y + dy);
    }
  }
  return { entrances, exits, isOpen, visitNeighbors };
}

export function shortestRoute(entrance: GridPosition, { exits, visitNeighbors }: Pick<RouteLayer, 'exits' | 'visitNeighbors'>): Route | null {
  const queue = [entrance];
  const seen = new Map<GridKey, GridKey | null>([[cellKey(...entrance), null]]);
  for (let index = 0; index < queue.length; index++) {
    const [x, y] = queue[index];
    const key = cellKey(x, y);
    if (exits.has(key)) {
      const path: Route = [];
      for (let previous: GridKey | null = key; previous !== null; previous = seen.get(previous) as GridKey | null) path.push(position(previous));
      return path.reverse();
    }
    visitNeighbors(x, y, (nx, ny) => {
      const next = cellKey(nx, ny);
      if (seen.has(next)) return;
      seen.set(next, key);
      queue.push([nx, ny]);
    });
  }
  return null;
}

export function manualRoute(board: ManualBoard, flying = false): Route | null {
  const { entry, exit, cells } = board;
  if (cells[entry.cell] || cells[exit.cell]) return null;
  const layer = routeLayer(board, flying);
  const route = shortestRoute(layer.entrances[0], layer);
  if (!route) return null;
  const approach = Array.from({ length: entry.length }, (_, index) => outside(entry, entry.length - index));
  const departure = Array.from({ length: exit.length }, (_, index) => outside(exit, index + 1));
  return [...approach, ...route, ...departure];
}

export function groundGraph(board: GridBoard): RouteGraph {
  return routeGraph(board, routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined));
}

export function routeGraph(board: GridBounds, layer: RouteLayer, traverseExits = false): RouteGraph {
  const edges = new Map<GridKey, GridKey[]>();
  for (let x = 0; x < board.width; x++) {
    for (let y = 0; y < board.height; y++) {
      if (!layer.isOpen(x, y)) continue;
      const key = cellKey(x, y);
      const adjacent: GridKey[] = [];
      if (traverseExits || !layer.exits.has(key)) layer.visitNeighbors(x, y, (nx, ny) => adjacent.push(cellKey(nx, ny)));
      edges.set(key, adjacent);
    }
  }
  return { edges, entrances: layer.entrances.map((entry) => cellKey(...entry)), exits: [...layer.exits] };
}

export function findRoutes(board: GridBoard): Routes {
  if (!board.terrain) return { ground: [manualRoute(board)], air: [manualRoute(board, true)] };
  const landmarks = terrainLandmarks(board);
  const groundLayer = routeLayer(board, false, landmarks);
  const airLayer = routeLayer(board, true, landmarks);
  return {
    ground: landmarks.entrances.map((entry) => shortestRoute(entry, groundLayer)),
    air: landmarks.entrances.map((entry) => shortestRoute(entry, airLayer)),
  };
}

export function findRoute(board: GridBoard): Route | null {
  const { ground: routes } = findRoutes(board);
  return routes.length && routes.every(Boolean) ? routes[0] : null;
}

export function walkSegments(path: readonly GridPosition[]): WalkSegment[] {
  const result: WalkSegment[] = [];
  for (let index = 1; index < path.length; index++) {
    const [x, y] = path[index - 1];
    const dx = path[index][0] - x;
    const dy = path[index][1] - y;
    if (Math.abs(dx) + Math.abs(dy) === 1) result.push([x, y, dx, dy]);
  }
  return result;
}
