import BattleData from '../data/data.js';
import FlashAStar from './flash-astar.ts';
import PathReservations from './path-reservations.ts';
import FlashAirborneGeometry from './flash-airborne-geometry.ts';
import { cellKey, position, distance, inside, outside, terrainDirections } from './grid-geometry.ts';
import type { GridKey, GridPosition } from './grid-geometry.ts';
import { terrainAt, terrainLandmarks } from './terrain.ts';
import type { GridBoard } from './terrain.ts';
import { routeLayer, routeGraph } from './route-graph.ts';
import type { RouteGraph } from './route-graph.ts';
import type { PathCostMap } from './path-reservations.ts';
import { framesPerSecond, toFrames } from './simulation-math.ts';

export type DynamicBoard = GridBoard & { scenario?: { map?: string } | null };
export type PathWolfData = { charm: number; airborne?: readonly number[] };
export type PathShift = { dx: number; dy: number; frames: number; reason: string };
type PositionState = { x?: number; y?: number; subX?: number; subY?: number; invincible?: boolean };

// State after the initial plan. Sub-grid coordinates and reached history
// are used only by terrain movement; a manual board does not initialize them.
export type DynamicWolf = {
  index: number; data: PathWolfData; flying: boolean; entrance: number;
  x: number; y: number; subX?: number; subY?: number; invincible?: boolean;
  route: GridPosition[]; nextIndex: number; exitIndex: number; bookedFrom: number;
  speed: number; speedSub: number; pathStep: number; progress: number; finish: number;
  blocked: boolean; returning: boolean; frightenedUntil: number; bottom: number;
  shift?: PathShift | null; reached?: GridKey[]; direction?: GridPosition;
  cloneOf?: unknown; forwardPositions?: Set<string>;
};
// Spawn calls plan before it has a position or a route. Replanning uses the
// same object and may retain its next reserved point and reached history.
export type PathPlanUnit = Pick<DynamicWolf, 'index' | 'data' | 'flying' | 'entrance'> &
  Partial<Omit<DynamicWolf, 'index' | 'data' | 'flying' | 'entrance' | 'route'>> &
  { route?: GridPosition[] | null };
export type DynamicPathEvent =
  | { type: 'path-clear'; frame: number; wolf: number; reason: string; count: number }
  | { type: 'path'; frame: number; wolf: number; reason: string; current: GridKey; start: GridKey;
      flying: boolean; charm: number; cost?: number; exit?: GridKey; path: GridKey[] | null }
  | { type: 'path-shift' | 'path-rewind'; frame: number; wolf: number; key: GridKey }
  | { type: 'path-cost-reset'; frame: number; wolf: number; owners: number }
  | { type: 'conveyer'; frame: number; wolf: number; tile: number; key: GridKey; from: GridPosition; to: GridPosition }
  | { type: 'jostle'; frame: number; wolf: number; from: GridPosition; target: GridPosition; frames: number }
  | { type: 'path-cost-residual'; frame: number; costs: Record<GridKey, number> };
export type DynamicPathSink = (event: DynamicPathEvent) => void;
export type AirbornePlacement =
  | { method: 'ring'; point: GridPosition; ring: GridPosition; raw: GridPosition; grid: GridPosition }
  | { method: 'path-fallback'; point: GridPosition; ring: GridPosition | null; grid: GridPosition; index: number }
  | { method: 'unresolved'; point?: never; ring: GridPosition | null };
type Portal = { ends: GridKey[]; count: number; cached: GridKey | null };
const maps: Readonly<Record<string, { teleportRule?: number } | undefined>> = BattleData.maps;
const terrainTypes: Readonly<Record<number, { isBlackHole: boolean } | undefined>> = BattleData.terrainTypes;
const { conveyerSpeed } = BattleData;
const conveyerDirections: Readonly<Record<number, GridPosition | undefined>> = {71:[1,0],72:[-1,0],73:[0,-1],74:[0,1]};
const conveyerStep = (conveyerSpeed > 0 ? conveyerSpeed : 10) / 1000;

// Each battle owns its graphs, portal counters and shared ground/air costs.
export function dynamicPaths(board: DynamicBoard, onEvent: DynamicPathSink | undefined, seed: number) {
  const { bestExit } = FlashAStar;
  const Ledger = PathReservations.PathReservations;
  const geometry = FlashAirborneGeometry;
  const landmarks = board.terrain ? terrainLandmarks(board) : undefined;
  const floor = routeGraph(board, routeLayer(board, false, landmarks), Boolean(board.terrain));
  const air = routeGraph(board, routeLayer(board, true, landmarks), Boolean(board.terrain));
  const ledger = new Ledger(Array.from({ length: board.width * board.height },
    (_, i) => cellKey(i % board.width, Math.floor(i / board.width))));
  const mapPortalRule = maps[board.scenario?.map ?? '']?.teleportRule ?? 0;
  let portalRule = mapPortalRule;
  const portals = new Map<GridKey, Portal>();
  // BaseUnit.subPosX/Y are AS3 int fields. Preserve exact n/1000 round trips.
  const toSub = (v: number): number => {
    const n = Math.round(v * 1000);
    return v === n / 1000 ? n : Math.trunc(v * 1000);
  };
  const grid = (x: number, y: number): GridKey => cellKey(Math.round(x), Math.round(y));
  const motionScale = board.terrain ? 1000 : 1;
  function gapTo(wolf: DynamicWolf, x: number, y: number): number {
    if (!board.terrain) return distance(wolf.x, wolf.y, x, y);
    const dx = toSub(x) - wolf.subX!, dy = toSub(y) - wolf.subY!;
    return Math.sqrt(dx*dx + dy*dy);
  }
  const atExit = (wolf: DynamicWolf): boolean => gapTo(wolf, ...wolf.route.at(-1)!) < .2 * motionScale;

  // Flash Teleport.nextEndPos picks an actual destination. getEndPos(false)
  // is a separate, lazy cached lookup used by OptimizeAStar.getArounds.
  function nextPortalExit(portal: Portal, advance: boolean, rule = portalRule): GridKey {
    let index = 0;
    if (rule < 0) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      index = Math.floor(seed / 4294967296 * portal.ends.length);
    } else if (rule > 0) {
      index = Math.floor(portal.count / rule) % portal.ends.length;
      if (advance) portal.count++;
    }
    return portal.ends[index];
  }

  function searchPortalExit(portal: Portal, rule = portalRule): GridKey {
    return portal.cached ??= nextPortalExit(portal, false, rule);
  }

  function search(graph: RouteGraph, start: GridKey, costMap: PathCostMap, rule = portalRule) {
    let edges = graph.edges;
    // OptimizeAStar.find opens its start unconditionally; only neighbors
    // must be passable. An occupied start can leave but cannot be entered.
    if (board.terrain && start && !edges.has(start) && inside(board, ...position(start))) {
      const [x,y] = position(start);
      edges = new Map(edges);
      edges.set(start, terrainDirections.map(([dx,dy])=>cellKey(x+dx,y+dy)).filter(key=>graph.edges.has(key)));
    }
    return bestExit({ ...graph, edges }, start, { costMap, hasTeleport: portals.size > 0,
      neighbors: portals.size ? key => portals.has(key)
        ? [searchPortalExit(portals.get(key)!, rule)] : edges.get(key)! : undefined });
  }

  if (landmarks?.portals.size) {
    for (const key of floor.edges.keys()) {
      const tile = terrainAt(board, ...position(key));
      if (tile === undefined || !landmarks.portals.has(tile)) continue;
      const ends = [...floor.edges.keys()].filter(k => terrainAt(board, ...position(k)) === tile + 1);
      const portal: Portal = { ends, count: 0, cached: null };
      portals.set(key, portal);
    }
  }

  function clear(wolf: Partial<Pick<DynamicWolf, 'index' | 'speed' | 'speedSub' | 'shift'>>, frame: number, reason: string) {
    const count = ledger.clear(wolf);
    wolf.speed = wolf.speedSub = 0;
    wolf.shift = null;
    if (count) onEvent?.({ type: 'path-clear', frame, wolf: wolf.index!, reason, count });
  }

  function setSubPosition(wolf: PositionState, x: number, y: number) {
    wolf.subX = Math.trunc(x); wolf.subY = Math.trunc(y);
    wolf.x = wolf.subX / 1000; wolf.y = wolf.subY / 1000;
    wolf.invincible = terrainAt(board, Math.round(wolf.x), Math.round(wolf.y)) === 21;
  }

  function setPosition(wolf: PositionState, x: number, y: number) {
    if (board.terrain) return setSubPosition(wolf, toSub(x), toSub(y));
    wolf.x = x;
    wolf.y = y;
    wolf.invincible = terrainAt(board, Math.round(x), Math.round(y)) === 21;
  }

  // The original samples terrain before checking structures or reachability.
  function airbornePoint(wolf: Pick<DynamicWolf, 'index' | 'data' | 'flying'>, random: () => number, frame: number): AirbornePlacement {
    // Called only for a wolf with an airborne skill.
    const [, minimum, maximum] = wolf.data.airborne!;
    const graph = wolf.flying ? air : floor;
    const exits = floor.exits.map(position);
    const ring = geometry.chooseRing({ width: board.width, height: board.height, exits, minimum, maximum,
      isEffective: (x,y) => !board.terrain || terrainTypes[terrainAt(board,x,y)!]?.isBlackHole === false, random });
    if (ring) {
      const raw = geometry.perturb(ring, random);
      const landing = geometry.nearestLanding(raw, (x,y) => x >= 0 && y >= 0
        && x < board.width && y < board.height && floor.edges.has(cellKey(x,y)),
        (x,y) => portals.has(cellKey(x,y)));
      if (landing && search(graph, cellKey(...landing.grid), ledger.snapshot()))
        return { point: board.terrain ? landing.sub.map(v=>toSub(v)/1000) as GridPosition : landing.sub, method: 'ring', ring, raw, grid: landing.grid };
    }
    // GameMap.getPathPos replaces the shared costMap before its preview
    // search. Existing paths remain owned and subsequently refund into it.
    const length = geometry.randomPathLength(minimum, maximum, random);
    const owners = ledger.resetCosts();
    onEvent?.({type:'path-cost-reset',frame,wolf:wolf.index,owners});
    const entrance = floor.entrances[Math.floor(random() * floor.entrances.length)];
    // setMap(MAP_CHECK) changes the singleton rule until the next startFight.
    portalRule = 1;
    const checked = search(floor, entrance, ledger.snapshot());
    if (checked) {
      const index = geometry.fallbackIndex(checked.path.length, length, random);
      const key = checked.path[index];
      if (key !== undefined) {
        const point = geometry.perturb(position(key), random);
        return { point: board.terrain ? point.map(v=>toSub(v)/1000) as GridPosition : point, method: 'path-fallback', ring, grid: position(key), index };
      }
    }
    // No evidenced valid fallback: keep an explicitly blocked unit, not
    // a fabricated normal entrance route or a premature leak.
    return { method: 'unresolved', ring };
  }

  function plan(wolf: PathPlanUnit, frame: number, reason: string, point?: GridPosition, forceBlocked = false, preservePoint = false) {
    const graph = wolf.flying ? air : floor;
    const { charm } = wolf.data;
    const entry = reason === 'spawn' && !point;
    let [x, y] = point ?? (entry ? position(graph.entrances[wolf.entrance]) : [wolf.x!, wolf.y!]);
    if (board.terrain) [x,y] = [toSub(x)/1000,toSub(y)/1000];
    let current = grid(x, y);
    wolf.speed = wolf.speedSub = wolf.pathStep = 0;
    wolf.returning = false;
    // Manual boards have extra approach/departure segments outside the grid.
    const prefix: GridPosition[] = [];
    if (!board.terrain && (entry || !graph.edges.has(current) && !point)) {
      if (!entry && wolf.nextIndex! > wolf.exitIndex!) return;
      current = board.entry.cell;
      if (entry) [x, y] = outside(board.entry);
      const gap = distance(x, y, ...position(current));
      for (let i = Math.ceil(gap) - 1; i >= 0; i--) prefix.push(outside(board.entry, i));
    }
    if (point && !preservePoint && !graph.edges.has(current)) {
      // Keep children of a flying parent on a valid cell of their own layer.
      let nearest = Infinity;
      for (const key of graph.edges.keys()) {
        const gap = distance(x, y, ...position(key));
        if (gap < nearest && !portals.has(key)) { current = key; nearest = gap; }
      }
      [x, y] = position(current);
    }
    setPosition(wolf, x, y);
    const anchor = ledger.next(wolf) ?? current;
    const result = ledger.replan(wolf, current, charm, (start, costMap) =>
      forceBlocked ? null : search(graph, start, costMap));
    wolf.blocked = !result;
    wolf.route = [[x, y], ...prefix, ...(result ? result.path.map(position) : [])];
    wolf.nextIndex = 1;
    wolf.bookedFrom = 1 + prefix.length;
    wolf.exitIndex = wolf.route.length - 1;
    if (result && !board.terrain) {
      for (let i = 1; i <= board.exit.length; i++) wolf.route.push(outside(board.exit, i));
    }
    if (board.terrain && !['refind','mirror','teleport'].includes(reason))
      (wolf.reached ??= []).push(current);
    wolf.progress = 0;
    wolf.finish = result ? wolf.route.length - 1 - .2 : 1;
    onEvent?.({ type: 'path', frame, wolf: wolf.index, reason, current, start: anchor,
      flying: wolf.flying, charm, cost: result?.cost, exit: result?.exit, path: result?.path.slice() ?? null });
  }

  // Position.checkStep uses the shorter axis first, with y first on ties.
  function step(wolf: DynamicWolf, x: number, y: number, amount: number, fromX = wolf.subX!, fromY = wolf.subY!) {
    if (board.terrain) {
      const dx=toSub(x)-fromX, dy=toSub(y)-fromY;
      let sx: number, sy: number, dir: GridPosition;
      if (Math.abs(dx)<Math.abs(dy)) {
        if (Math.abs(dx)>=amount) {
          sx=dx>0?amount:-amount; sy=0; dir=[dx>0?1:-1,0];
        } else {
          sx=dx; sy=(dy>0?1:-1)*(amount-Math.abs(dx)); dir=[0,dy>0?1:-1];
        }
      } else if (Math.abs(dy)>=amount) {
        sx=0; sy=dy>0?amount:-amount; dir=[0,dy>0?1:-1];
      } else {
        sx=(dx>0?1:-1)*(amount-Math.abs(dy)); sy=dy; dir=[dx>0?1:-1,0];
      }
      setSubPosition(wolf,fromX+sx,fromY+sy);
      wolf.direction=dir;
      return;
    }
    const dx=x-wolf.x,dy=y-wolf.y;
    const horizontal = Math.abs(dx) < Math.abs(dy);
    const first = Math.min(amount, Math.abs(horizontal ? dx : dy));
    const sx = Math.sign(dx) * (horizontal ? first : amount - first);
    const sy = Math.sign(dy) * (horizontal ? amount - first : first);
    setPosition(wolf, wolf.x + sx, wolf.y + sy);
    if (sx || sy) wolf.direction = (horizontal ? sy !== 0 : sx === 0) ? [0, Math.sign(sy)] : [Math.sign(sx), 0];
  }

  function consume(wolf: DynamicWolf, frame: number) {
    const index = wolf.nextIndex++;
    if (index >= wolf.bookedFrom && index <= wolf.exitIndex) {
      const key = ledger.shift(wolf, cellKey(...wolf.route[index]));
      onEvent?.({ type: 'path-shift', frame, wolf: wolf.index, key });
      wolf.reached?.push(key);
    }
    wolf.progress = index;
  }

  // Flash startConveyer is not continuous acceleration. Only a positive
  // signed gap strictly below the configured sub-grid step consumes a node.
  function convey(wolf: DynamicWolf, frame: number) {
    if (wolf.flying || wolf.nextIndex >= wolf.route.length) return;
    const tile = terrainAt(board, Math.round(wolf.x), Math.round(wolf.y));
    const direction = tile === undefined ? undefined : conveyerDirections[tile];
    if (tile === undefined || !direction) return;
    const [dx,dy] = direction, [nx,ny] = wolf.route[wolf.nextIndex];
    const gap = dx ? (toSub(nx)-wolf.subX!)*dx : (toSub(ny)-wolf.subY!)*dy;
    const amount = Math.round(conveyerStep*1000);
    if (!(gap > 0 && gap < amount)) return;
    const x = wolf.x, y = wolf.y, key = cellKey(nx,ny);
    consume(wolf, frame);
    setSubPosition(wolf,wolf.subX!+dx*amount,wolf.subY!+dy*amount);
    onEvent?.({type:'conveyer',frame,wolf:wolf.index,tile,key,from:[x,y],to:[wolf.x,wolf.y]});
  }

  function prependRoute(wolf: DynamicWolf,key: GridKey,charged: boolean) {
    if (charged) ledger.prependCharged(wolf,key,wolf.data.charm);
    else ledger.prependReached(wolf,key,wolf.data.charm);
    wolf.route.splice(wolf.nextIndex,0,position(key));
    wolf.exitIndex++;
    wolf.finish++;
  }

  function relocatePortal(wolf: DynamicWolf, frame: number, destination: GridKey) {
    const previous = grid(wolf.x,wolf.y);
    setPosition(wolf, ...position(destination));
    if (mapPortalRule !== 0) {
      // Monster.teleport tests GameMapData's rule, not the mutable A* rule.
      // Push the old position, charge/prepend the actual exit to anchor
      // findPath, then charge/prepend it again before the caller shifts.
      wolf.reached!.push(previous);
      ledger.prependCharged(wolf,destination,wolf.data.charm);
      const count=ledger.remaining(wolf).length;
      onEvent?.({type:'path-clear',frame,wolf:wolf.index,reason:'teleport',count});
      plan(wolf,frame,'teleport');
      if (!wolf.blocked) prependRoute(wolf,destination,true);
    }
  }

  function teleport(wolf: DynamicWolf, frame: number, portal: Portal) {
    relocatePortal(wolf,frame,nextPortalExit(portal,true));
    // DEFAULT: the head is still the entrance, not the exit.
    // Non-DEFAULT: the head is the newly prepended actual exit.
    if (!wolf.blocked) consume(wolf,frame);
  }

  // A path-local progress index resets during replanning. Count newly
  // visited forward positions instead, at 10 sub-grid units per bin.
  // The finite spatial coverage cannot grow merely by retracing old ground.
  // Quantization affects the stall heuristic only, not movement or collision.
  function forward(wolf: DynamicWolf, frame: number, amount: number, blink = false): boolean {
    const x = wolf.x, y = wolf.y;
    const arrived = advance(wolf, frame, board.terrain ? (blink ? amount*1000 : wolf.speedSub) : amount, blink);
    if (!wolf.cloneOf && (wolf.x !== x || wolf.y !== y)) {
      const seen = wolf.forwardPositions ??= new Set();
      seen.add(Math.round(x * 100) + ':' + Math.round(y * 100));
      seen.add(Math.round(wolf.x * 100) + ':' + Math.round(wolf.y * 100));
    }
    return arrived;
  }

  function advance(wolf: DynamicWolf, frame: number, amount: number, blink: boolean): boolean {
    // checkTeleport reads the current rounded grid and compares the
    // distance to the still-unconsumed head before checkMove.
    const current=grid(wolf.x,wolf.y), portal=portals.get(current);
    if (!blink && portal && wolf.nextIndex < wolf.route.length
        && gapTo(wolf,...wolf.route[wolf.nextIndex]) < amount) {
      teleport(wolf,frame,portal);
      return false;
    }
    while (wolf.nextIndex < wolf.route.length) {
      const [x, y] = wolf.route[wolf.nextIndex];
      const gap = gapTo(wolf,x,y);
      const key = cellKey(x, y);
      const portal = portals.get(key);
      const stopBlink = blink && (portal || wolf.nextIndex === wolf.route.length - 1);
      if (gap >= amount || stopBlink) {
        if (gap < amount) amount = Math.min(gap, .001*motionScale);
        step(wolf,x,y,amount);
        wolf.progress = wolf.nextIndex - Math.min(1, gapTo(wolf,x,y)/motionScale);
        if (!blink) convey(wolf, frame);
        return false;
      }
      amount -= gap;
      setPosition(wolf, x, y);
      consume(wolf, frame);
      // checkMove itself does not test portals after crossing a point.
    }
    return true;
  }

  function retreat(wolf: DynamicWolf, frame: number) {
    if (board.terrain) return retreatReached(wolf, frame);
    wolf.returning = true;
    let amount = wolf.speed;
    while (wolf.nextIndex > 0) {
      const [x, y] = wolf.route[wolf.nextIndex - 1];
      const gap = distance(wolf.x, wolf.y, x, y);
      if (gap >= amount) {
        step(wolf,x,y,amount);
        wolf.progress = wolf.nextIndex - 1 + distance(wolf.x, wolf.y, x, y);
        return;
      }
      amount -= gap;
      setPosition(wolf, x, y);
      wolf.nextIndex--;
      if (wolf.nextIndex > 0 && portals.has(cellKey(...wolf.route[wolf.nextIndex - 1]))) {
        setPosition(wolf, ...wolf.route[wolf.nextIndex - 1]);
        return;
      }
    }
    wolf.frightenedUntil = frame;
    restart(wolf, frame, 'fear');
  }

  function retreatReached(wolf: DynamicWolf, frame: number) {
    wolf.returning = true;
    let amount = wolf.speedSub;
    // returnMove checks reverse teleport before the history-pop loop.
    const last = wolf.reached!.at(-1), previous = wolf.reached!.at(-2);
    if (last && previous && grid(wolf.x,wolf.y)===last && portals.get(previous)?.ends.includes(last)
        && gapTo(wolf,...position(last)) < amount) {
      relocatePortal(wolf,frame,previous);
      const popped=wolf.reached!.pop()!;
      if (!wolf.blocked) {
        prependRoute(wolf,popped,false);
        onEvent?.({type:'path-rewind',frame,wolf:wolf.index,key:popped});
      }
      return;
    }
    // Monster.returnMove computes crossed points in local coordinates.
    // If history runs out, giveWay/startMove returns before writing subPos.
    let fromX = wolf.subX!, fromY = wolf.subY!;
    while (wolf.reached!.length) {
      const key = wolf.reached!.at(-1)!, [x,y] = position(key);
      const dx = toSub(x)-fromX, dy = toSub(y)-fromY;
      const gap = Math.sqrt(dx*dx+dy*dy);
      if (gap >= amount) {
        step(wolf,x,y,amount,fromX,fromY);
        return;
      }
      amount -= gap;
      fromX = toSub(x); fromY = toSub(y);
      wolf.reached!.pop();
      // popReachedPathPoint re-inserts the reached node without charging charm.
      prependRoute(wolf,key,false);
      onEvent?.({type:'path-rewind',frame,wolf:wolf.index,key});
    }
    wolf.frightenedUntil = frame;
    restart(wolf,frame,'fear');
  }

  function restart(wolf: DynamicWolf, frame: number, reason: string) {
    clear(wolf, frame, reason);
    plan(wolf, frame, reason);
  }

  function nearestGround(wolf: DynamicWolf) {
    return geometry.nearestLanding([wolf.x,wolf.y],
      (x,y)=>floor.edges.has(cellKey(x,y)) && x>=0 && y>=0 && x<board.width && y<board.height,
      (x,y)=>portals.has(cellKey(x,y)));
  }

  function addShift(wolf: DynamicWolf, dx: number, dy: number, frames: number, reason: string) {
    const shift = wolf.shift ??= {dx:0,dy:0,frames:0,reason};
    shift.dx += dx;
    shift.dy += dy;
    shift.frames = Math.max(shift.frames,frames);
  }

  function jostle(wolf: DynamicWolf, frame: number, restartMovement = false): boolean {
    const nearest = nearestGround(wolf);
    if (!nearest) return false;
    const dx=board.terrain ? toSub(nearest.sub[0])-wolf.subX! : nearest.sub[0]-wolf.x;
    const dy=board.terrain ? toSub(nearest.sub[1])-wolf.subY! : nearest.sub[1]-wolf.y;
    if (restartMovement) {
      const shift=wolf.shift;
      restart(wolf,frame,'land');
      wolf.shift=shift;
    }
    const frames=Math.trunc(Math.sqrt(dx*dx+dy*dy)/motionScale*framesPerSecond);
    if (frames>0) {
      addShift(wolf,dx,dy,frames,'jostle');
      onEvent?.({type:'jostle',frame,wolf:wolf.index,from:[wolf.x,wolf.y],target:nearest.sub,frames});
    }
    return true;
  }

  function offsetSub(wolf: DynamicWolf, dx: number, dy: number, origin: GridPosition = [wolf.subX!,wolf.subY!]): GridPosition | null {
    for (let scale=1;scale>=.25;scale/=2) {
      const x=Math.max(0,Math.min((board.width-1)*1000,origin[0]+dx*scale));
      const y=Math.max(0,Math.min((board.height-1)*1000,origin[1]+dy*scale));
      const key=grid(Math.trunc(x)/1000,Math.trunc(y)/1000);
      if (!portals.has(key) && !floor.exits.includes(key) && (wolf.bottom>0 || floor.edges.has(key))) return [x,y];
    }
    return null;
  }

  function offset(wolf: DynamicWolf, dx: number, dy: number, origin: GridPosition = [wolf.x, wolf.y]): GridPosition | null {
    if (board.terrain) return (offsetSub(wolf,dx*1000,dy*1000,origin.map(toSub) as GridPosition)?.map(v=>Math.trunc(v)/1000) as GridPosition | undefined) ?? null;
    for (let scale = 1; scale >= .25; scale /= 2) {
      const x = Math.max(0, Math.min(board.width - 1, origin[0] + dx * scale));
      const y = Math.max(0, Math.min(board.height - 1, origin[1] + dy * scale));
      const key = grid(x, y);
      if (!portals.has(key) && !floor.exits.includes(key) && (wolf.bottom > 0 || floor.edges.has(key))) return [x, y];
    }
    return null;
  }

  function knockback(wolf: DynamicWolf, angle: number, amount: number): boolean {
    const target = board.terrain
      ? offsetSub(wolf,Math.cos(angle)*amount*1000,Math.sin(angle)*amount*1000)
      : offset(wolf,Math.cos(angle)*amount,Math.sin(angle)*amount);
    if (!target) return false;
    addShift(wolf,target[0]-(board.terrain?wolf.subX!:wolf.x),target[1]-(board.terrain?wolf.subY!:wolf.y),toFrames(.2),'knockback');
    return true;
  }

  function displace(wolf: DynamicWolf & { shift: PathShift }, frame: number) {
    const shift = wolf.shift;
    const dx = shift.dx / shift.frames, dy = shift.dy / shift.frames;
    const key = grid(wolf.x, wolf.y);
    const check = floor.edges.has(key) && !portals.has(key) && !floor.exits.includes(key);
    // Position.gridToVector takes int coordinates. The direct branch on
    // blocked cells instead applies the untruncated displacement.
    let next: GridPosition | null;
    if (board.terrain) {
      const ix=Math.trunc(dx),iy=Math.trunc(dy),angle=Math.atan2(iy,ix),len=Math.sqrt(ix*ix+iy*iy);
      next=check ? offsetSub(wolf,Math.cos(angle)*len,Math.sin(angle)*len) : [wolf.subX!+dx,wolf.subY!+dy];
      if (next) setSubPosition(wolf,...next);
    } else {
      next=check ? offset(wolf,Math.trunc(dx*1000)/1000,Math.trunc(dy*1000)/1000) : [wolf.x+dx,wolf.y+dy];
      if (next) setPosition(wolf,...next);
    }
    shift.dx -= dx;
    shift.dy -= dy;
    if (!next || --shift.frames === 0) restart(wolf, frame, shift.reason);
  }

  function finish(frame: number) {
    ledger.assertSettled();
    const residual = ledger.snapshot();
    if (residual.size) onEvent?.({type:'path-cost-residual',frame,costs:Object.fromEntries(residual)});
  }
  return { plan, clear, forward, retreat, restart, offset, knockback, displace, finish, airbornePoint, jostle, atExit };
}
