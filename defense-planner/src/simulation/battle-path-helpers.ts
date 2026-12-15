import { distance, outside, position } from './grid-geometry.ts';
import type { GridKey, GridPosition } from './grid-geometry.ts';
import { groundGraph, shortestRoute } from './route-graph.ts';
import type { Route, RouteLayer } from './route-graph.ts';
import type { GridBoard } from './terrain.ts';

export type ChildRoute = { route: Route | null; progress: number; approach?: boolean };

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
    if (gap < 1e-8 || gap > 1) return { route, progress: 0 };
    if (route.length > 1) {
      const [nextX, nextY] = route[1];
      if (Math.abs(gap + distance(x, y, nextX, nextY) - 1) < 1e-8) return { route, progress: gap };
    }
    // Start partway along a unit segment ending at the entry cell, so fractional movement keeps its speed.
    route.unshift([column + (x - column) / gap, row + (y - row) / gap]);
    return { route, progress: 1 - gap, approach: true };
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
