import type { GridBoard, TerrainBoard, ManualBoard } from '../src/simulation/terrain.ts';
import { canWalk, fixedBarrierCells, terrainLandmarks } from '../src/simulation/terrain.ts';
import { findRoutes, findRoute, routeLayer, routeGraph, walkSegments } from '../src/simulation/route-graph.ts';
import type { Route, Routes, RouteGraph, WalkSegment } from '../src/simulation/route-graph.ts';

const terrain: TerrainBoard = { width: 3, height: 1, terrain: [[31,10,32]], cells: {} };
const manual: ManualBoard = { width: 3, height: 1, cells: {}, entry: { cell: 'A1', dir: 'west', length: 1 }, exit: { cell: 'C1', dir: 'east', length: 1 } };
const board: GridBoard = terrain;
const walkable: boolean = canWalk(board, 1, 0);
const barriers: Set<string> = fixedBarrierCells(board);
const routes: Routes = findRoutes(manual);
const route: Route | null = findRoute(board);
const graph: RouteGraph = routeGraph(board, routeLayer(board, false, terrainLandmarks(board)));
const segments: WalkSegment[] = walkSegments(route ?? []);
void [walkable, barriers, routes, graph, segments];
// @ts-expect-error board dimensions must be numeric
findRoutes({ ...terrain, width: '3' });
// @ts-expect-error terrain cells must be numeric
findRoutes({ ...terrain, terrain: [['10']] });
// @ts-expect-error manual boards require endpoints
findRoutes({ width: 3, height: 1, cells: {} });
// @ts-expect-error route coordinates must be two-number tuples
walkSegments([[1,2,3]]);
