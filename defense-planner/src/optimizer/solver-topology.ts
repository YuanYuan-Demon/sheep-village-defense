import Battle from '../simulation/battle.ts';
import type { BattleBoard } from '../simulation/battle-contracts.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { Route, Routes, RouteGraph } from '../simulation/route-graph.ts';
import type { Building, Buildings } from '../simulation/tower-attributes.ts';

type Edges = RouteGraph['edges'];
type Distances = Map<GridKey, number>;
type Dag = { keys: GridKey[]; forward: number[][]; source: number; sinks: number[] };
type Edge = { from: number; to: number; capacity: number; reverse: Edge | null };
type Network = Edge[][];
type Visit = { from: number } | Edge;
type RoutesValid = (routes: Routes) => unknown;
type Checkpoint = () => unknown;
type Corridor = { cells: Buildings; routes: Routes; merit: number };

const api = (() => {
  'use strict';

  const B = Battle;
  const wall: Building = { type: 'wall' };

  function distances(edges: Edges, origins: readonly GridKey[]): Distances {
    const queue = origins.filter((key) => edges.has(key));
    const distance = new Map(queue.map((key) => [key, 0]));
    for (let index = 0; index < queue.length; index++) {
      const key = queue[index];
      for (const neighbor of edges.get(key)!) {
        if (distance.has(neighbor)) continue;
        distance.set(neighbor, distance.get(key)! + 1);
        queue.push(neighbor);
      }
    }
    return distance;
  }

  function reverseEdges(edges: Edges): Edges {
    const reverse: Edges = new Map([...edges.keys()].map((key) => [key, []]));
    for (const [from, neighbors] of edges) {
      for (const to of neighbors) reverse.get(to)!.push(from);
    }
    return reverse;
  }

  function shortestDag(edges: Edges, entrance: GridKey, exits: readonly GridKey[], toExit: Distances): Dag | null {
    const best = toExit.get(entrance);
    if (best === undefined || best < 2) return null;
    const fromEntrance = distances(edges, [entrance]);
    const keys = [...fromEntrance.keys()].filter((key) => fromEntrance.get(key)! + toExit.get(key)! === best);
    const indices = new Map(keys.map((key, index) => [key, index]));
    const forward = keys.map((key) => edges.get(key)!
      .filter((neighbor) => indices.has(neighbor) && fromEntrance.get(neighbor) === fromEntrance.get(key)! + 1)
      .map((neighbor) => indices.get(neighbor)!));
    return {
      keys, forward, source: indices.get(entrance)! * 2, sinks: exits.filter((key) => indices.has(key))
        .map((key) => indices.get(key)!),
    };
  }

  function addEdge(network: Network, from: number, to: number, capacity: number): void {
    const forward: Edge = { from, to, capacity, reverse: null };
    const reverse: Edge = { from: to, to: from, capacity: 0, reverse: forward };
    forward.reverse = reverse;
    network[from].push(forward);
    network[to].push(reverse);
  }

  // An augmenting path beyond the wall budget proves this search branch infeasible.
  function residualReachability(network: Network, source: number, sink: number, budget: number): (Visit | null)[] | null {
    let remaining = budget + 1;
    while (remaining > 0) {
      const via: (Visit | null)[] = Array<Visit | null>(network.length).fill(null);
      const queue = [source];
      via[source] = { from: source };
      for (let index = 0; index < queue.length && !via[sink]; index++) {
        for (const edge of network[queue[index]]) {
          if (!edge.capacity || via[edge.to]) continue;
          via[edge.to] = edge;
          queue.push(edge.to);
        }
      }
      if (!via[sink]) return via;
      let flow = remaining;
      const edgeTo = (node: number): Edge => {
        const edge = via[node];
        if (!edge || !('capacity' in edge)) throw Error('Missing residual path edge');
        return edge;
      };
      for (let node = sink; node !== source; node = edgeTo(node).from) flow = Math.min(flow, edgeTo(node).capacity);
      for (let node = sink; node !== source; node = edgeTo(node).from) {
        const edge = edgeTo(node);
        edge.capacity -= flow;
        edge.reverse!.capacity += flow;
      }
      remaining -= flow;
    }
    return null;
  }

  function minimumCut({ keys, forward, source, sinks }: Dag, eligible: ReadonlySet<GridKey>, banned: ReadonlySet<GridKey>, budget: number): GridKey[] {
    const sink = keys.length * 2;
    const network: Network = Array.from({ length: sink + 1 }, () => []);
    const protectedCapacity = budget + 1;
    for (let index = 0; index < keys.length; index++) {
      const capacity = eligible.has(keys[index]) && !banned.has(keys[index]) ? 1 : protectedCapacity;
      addEdge(network, index * 2, index * 2 + 1, capacity);
      for (const neighbor of forward[index]) addEdge(network, index * 2 + 1, neighbor * 2, protectedCapacity);
    }
    for (const index of sinks) addEdge(network, index * 2 + 1, sink, protectedCapacity);
    const reachable = residualReachability(network, source, sink, budget);
    if (!reachable) return [];
    return keys.filter((_, index) => reachable[index * 2] && !reachable[index * 2 + 1]);
  }

  async function cuts(board: BattleBoard, maxWalls: number, next: () => number, routesValid: RoutesValid, checkpoint?: Checkpoint, maxTrials = 48): Promise<GridKey[][]> {
    if (maxWalls < 1) return [];
    const base = B.findRoutes(board);
    if (!routesValid(base)) return [];
    const { edges, entrances, exits } = B.groundGraph(board);
    const eligible = new Set([...edges.keys()].filter((key) => B.canBuild(board, ...B.position(key))));
    const budget = Math.min(Math.floor(maxWalls), eligible.size);
    const toExit = distances(reverseEdges(edges), exits);
    const accepted = new Map<string, { cut: GridKey[]; gain: number }>();
    const examined = new Set();
    for (const [entranceIndex, entrance] of entrances.entries()) {
      const dag = shortestDag(edges, entrance, exits, toExit);
      if (!dag) continue;
      const alternatives = [new Set<GridKey>()];
      const seen = new Set(['']);
      let found = 0;
      for (let trial = 0; trial < alternatives.length && trial < maxTrials && found < 6; trial++) {
        const wait = checkpoint?.();
        if (wait) await wait;
        const banned = alternatives[trial];
        const cut = minimumCut(dag, eligible, banned, budget).sort();
        if (!cut.length) continue;
        const signature = cut.join(',');
        if (!examined.has(signature)) {
          examined.add(signature);
          const cells = { ...board.cells };
          for (const key of cut) cells[key] = wall;
          const routes = B.findRoutes({ ...board, cells });
          const retainsGround = base.ground.every((path, index) => !path || routes.ground[index]);
          if (retainsGround && routesValid(routes)
              && routes.ground[entranceIndex]?.length! > base.ground[entranceIndex]?.length!) {
            const gain = routes.ground.reduce((sum, path, index) => sum + (path?.length ?? 0)
              - (base.ground[index]?.length ?? 0), 0);
            accepted.set(signature, { cut: [...cut], gain });
            found++;
          }
        }
        // Any other minimal cut must omit a vertex from this one. This also
        // recovers when a cut of the shortest paths disconnects the whole map.
        for (let index = cut.length - 1; index > 0; index--) {
          const other = Math.floor(next() * (index + 1));
          [cut[index], cut[other]] = [cut[other], cut[index]];
        }
        for (const key of cut) {
          const constraint = new Set([...banned, key]);
          const id = [...constraint].sort().join(',');
          if (seen.has(id)) continue;
          seen.add(id);
          alternatives.push(constraint);
        }
      }
    }
    return [...accepted.values()].sort((a, b) => b.gain - a.gain || a.cut.length - b.cut.length)
      .slice(0, 12).map(({ cut }) => cut);
  }

  // Keep a few equally long prefixes: a sequence can open a useful detour
  // only after a second set of shortcuts along the new route is closed.
  async function corridorSeeds(board: BattleBoard, maxWalls: number, routesValid: RoutesValid, checkpoint?: Checkpoint): Promise<Corridor[]> {
    const routes = B.findRoutes(board);
    let beam = [{ cells: board.cells, routes }];
    const seen = new Set();
    const corridors = new Map<string, Corridor | null>([[JSON.stringify(routes.ground), null]]);
    for (let depth = 1; depth <= maxWalls && beam.length; depth++) {
      const trials: Corridor[] = [];
      for (const base of beam) {
        const keys = new Set(base.routes.ground.filter((path): path is Route => Boolean(path)).flat().map(([x, y]) => B.cellKey(x, y)));
        for (const key of keys) {
          const [x, y] = B.position(key);
          if (!B.canWalk(board, x, y) || !B.canBuild(board, x, y) || base.cells[key]) continue;
          const cells = { ...base.cells, [key]: wall };
          const signature = Object.keys(cells).sort().join(',');
          if (seen.has(signature)) continue;
          seen.add(signature);
          const trial = B.findRoutes({ ...board, cells });
          if (routesValid(trial)) {
            const lengths = trial.ground.filter((path): path is Route => Boolean(path)).map((path) => B.walkSegments(path).length);
            if (lengths.length) {
              const merit = Math.min(...lengths) + lengths.reduce((total, length) => total + length, 0);
              trials.push({ cells, routes: trial, merit });
            }
          }
          const wait = checkpoint?.();
          if (wait) await wait;
        }
      }
      trials.sort((a, b) => b.merit - a.merit);
      beam = trials.slice(0, 6);
      if (depth >= 3 && (depth % 3 === 0 || depth === maxWalls)) {
        for (const trial of trials.slice(0, 2)) {
          const signature = JSON.stringify(trial.routes.ground);
          if (!corridors.has(signature)) corridors.set(signature, trial);
        }
      }
    }
    return [...corridors.values()].filter((entry): entry is Corridor => Boolean(entry)).sort((a, b) => b.merit - a.merit);
  }

  const api = { cuts, corridorSeeds };
  return api;
})();
export { api as default, api as SolverTopology, api as 'module.exports' };
