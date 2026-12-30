import BattleData from '../data/data.js';
import { addShift, createShiftMotion } from './shift-motion.ts';
import { dynamicPaths } from './dynamic-paths.ts';
import { directions, cellKey, position, distance, toSub, bodyDistance, towerDistance, faces, outside } from './grid-geometry.ts';
import { terrainAt, canBuild, canWalk, canFly, terrainLandmarks } from './terrain.ts';
import { routeLayer, shortestRoute, manualRoute, groundGraph, routeGraph, findRoutes, findRoute, walkSegments } from './route-graph.ts';
import { towers, supports, towerTypes, wallCost, towerCost, budget, inAura, gemEffects, availableGems, piercingLanes, prepareTowerRoster } from './tower-attributes.ts';
import { framesPerSecond, hardFrameLimit, toFrames, poly, statusInterval } from './simulation-math.ts';
import { createWolfLifecycle } from './wolf-lifecycle.ts';
import { fireVolcanoes } from './volcano-effects.ts';
import { createWolfSkills, isWolfSkill } from './wolf-skills.ts';
import { canFocus, createTowerCombat } from './tower-combat.ts';
import { createProjectiles } from './projectiles.ts';
import { pathFromPoint, landingCells, terrainAirborneRoute, terrainRebirthRoute, routeAfterShift } from './battle-path-helpers.ts';
import type { StaticJostle } from './battle-path-helpers.ts';
import { progressSnapshot, hasProgress } from './battle-progress.ts';
import { createDamageSystem, interruptCasting, shieldAt, frostSlow } from './damage-status.ts';
import type { GridPosition } from './grid-geometry.ts';
import type { ManualBoard } from './terrain.ts';
import type { Route, Routes, RouteLayer } from './route-graph.ts';
import type { Building, TowerCell } from './tower-attributes.ts';
import type { MirrorSpawn } from './wolf-skills.ts';
import type { PathShift } from './dynamic-paths.ts';
import type { ProgressSnapshot } from './battle-progress.ts';
import type { BattleBoard, BattlePlan, BattleConfig, BattleFrame, BattleFocus, BattleResult,
  BattleLimitReason, BattleWolf, InitialBattleWolf, DynamicBattleWolf, BattleTower, BattleCloudTower, WolfData } from './battle-contracts.ts';
export type { BattleBoard, BattlePlan, BattleConfig, BattleFrame, BattleFocus, BattleResult, BattleTarget, BattlePoint, BattleEvent } from './battle-contracts.ts';

type SpawnChild = Partial<MirrorSpawn<BattleWolf>> & {
  point?: GridPosition; route?: Route | null; progress?: number; approach?: boolean;
  blocked?: boolean; jostle?: StaticJostle;
  boss: boolean; multiplier?: number; parent?: number; reincarnateJostle?: boolean;
};
function assertPositioned(wolf: InitialBattleWolf): asserts wolf is BattleWolf {
  if (!wolf.route || typeof wolf.x !== 'number' || typeof wolf.y !== 'number')
    throw Error('Wolf positioning did not initialize the combat state.');
}
function dynamicWolf(wolf: BattleWolf): DynamicBattleWolf {
  if (wolf.nextIndex === undefined || wolf.exitIndex === undefined || wolf.bookedFrom === undefined
      || wolf.pathStep === undefined || wolf.blocked === undefined || wolf.returning === undefined)
    throw Error('Dynamic wolf was not initialized by the path planner.');
  // The planner initializes these fields together; all remaining fields
  // are already part of BattleWolf. No defaults are injected into spawn.
  return wolf as DynamicBattleWolf;
}
function hasShift(wolf: DynamicBattleWolf): wolf is DynamicBattleWolf & { shift: PathShift } {
  return Boolean(wolf.shift);
}

// Generated JS widens skill discriminants and tuples. Verify the actual data
// once at the boundary, keeping the original shared catalog and object identity.
type GeneratedWolf = Omit<WolfData, 'events'> & { events?: readonly unknown[] };
function assertWolfCatalog(catalog: Record<string, GeneratedWolf>): asserts catalog is Record<string, WolfData> {
  for (const [id, wolf] of Object.entries(catalog)) {
    if (wolf.events !== undefined && (!Array.isArray(wolf.events) || !wolf.events.every(isWolfSkill)))
      throw Error('Invalid event skill data for wolf: ' + id);
  }
}
function typedWolfCatalog(catalog: Record<string, GeneratedWolf>): Record<string, WolfData> {
  assertWolfCatalog(catalog);
  return catalog;
}

const api = (() => {
  'use strict';

  const wolves = typedWolfCatalog(BattleData.wolves);
  const { maps } = BattleData;
  const timing = [
    { childAhead: .75 },
    { childAhead: 0, castStopExtra: 3 },
    { childAhead: .75, castTime: 40, castStopExtra: 3, burnShift: 4 },
    { childAhead: .75, castInterval: 272, castTime: 38, phase: 3, burnShift: 8 },
    { childAhead: .75, castOffset: 11, castInterval: 265, phase: 6, burnShift: 12 },
  ];
  const biqiuScores = [99, 98, 97, 96, 95, 90, 80, 70, 60, 50, 40, 30, 20, 10, 0];
  const difficultyLevels = [1.3, 1.2, 1.1, 1, .9, .8];
  const pathModes = Object.freeze(['static', 'dynamic']);
  const eventSkillPhase = 3;


  function prepare(board: BattleBoard, route: Route | Routes = findRoutes(board)): BattlePlan {
    const routes = Array.isArray(route) ? { ground: [route], air: [manualRoute(board as ManualBoard, true)] } : route;
    const { roster, inactiveTowers } = prepareTowerRoster(board);
    return { routes, roster, inactiveTowers, terrain: board.terrain, board };
  }


  function* battleFrames(plan: BattlePlan, order: readonly string[], config: BattleConfig, interactive: boolean): Generator<BattleFrame, BattleResult, number | undefined> {
    const { routes, roster, inactiveTowers, terrain, board } = plan;
    const {
      score, difficulty, spacing, intervalMs = spacing * 40, density = 1, soloEntrance,
      baseLevel = 18, scoreScale = 1.1,
      childAhead = .75, phase = 0, castOffset = 0, castTime = 37,
      castStopExtra = 0, castInterval = 250, burnShift = 0, entranceRule = 1, entranceRolls = [],
      combatSeed = 0x63da0b17, cannonLifetime, bossWave = false, randomBossIndex, onEvent, selectFocus,
      terminationPolicy = 'adaptive', traceInterval = 0, traceProjectiles = false, pathMode = 'static',
    } = config;
    if (!pathModes.includes(pathMode)) throw Error('无效的寻路模式。');
    const paths = pathMode === 'dynamic' ? dynamicPaths(board, onEvent, combatSeed ^ 0x782f45bf) : null;
    const entrances = routes.ground.length;
    const solo = entranceRule !== 0 && soloEntrance !== undefined;
    if (solo && (!Number.isInteger(soloEntrance) || soloEntrance < 0 || soloEntrance >= entrances)) {
      throw new Error('单口出狼需要有效的入口编号。');
    }
    if (!(density > 0 && Number.isFinite(density))) throw new Error('出狼密度须为有限正数。');
    const spawnInterval = density === 1 ? spacing : Math.max(1, Math.round(intervalMs / (40 * density)));
    const waveHP = density ** -.25 * (solo ? entrances ** -.25 : 1);
    // Monster.startReincarnate constructs (id, level). Its hpRate defaults to 1.
    // Wave.allRefreshLevel applies to the original queue, not children added to aliveList.
    const rebornRate = 1;
    const level = Math.sqrt(baseLevel + score * scoreScale);
    const activeTowers: BattleTower[] = roster.map((tower) => {
      const rate = tower.cooldownRate ?? 1;
      // Preserve the explicit frame override used by controlled diagnostic
      // fixtures, not by prepared production towers.
      const cooldownBudget = tower.cooldownRate !== undefined && tower.cooldown === Math.ceil(2500 / rate)
        ? 2500 : Math.max(0, Math.round(tower.cooldown * rate));
      return { combo: null, taunt: null, focus: null, ...tower, cooldownRate: rate, cooldownBudget, cooldownLeft: 0,
        ready: phase, target: null, extraShots: 0, cloudUntil: 0, slowf: null };
    });
    const cloudTargets: BattleCloudTower[] = inactiveTowers?.length
      ? [...activeTowers, ...inactiveTowers.map((tower) => ({ ...tower, cloudUntil: 0 }))] : activeTowers;
    const minimumAbility = cloudTargets.reduce((total, tower) => total + tower.ability, 0) / (2 * Math.max(1, cloudTargets.length));
    const activeWolves: BattleWolf[] = [];
    // Static no-route spawns consume a stable event/focus index, not an actor.
    const wolfSlots: (BattleWolf | undefined)[] = [];
    // Drop retired actors between frames, never during a traversal that can
    // append children. Keep reviving wolves in their original tie-break order.
    // Death callbacks, auras, projectiles and UI IDs hold separate references.
    function compactWolves() {
      let kept = 0;
      for (const wolf of activeWolves) {
        if (wolf.hp > 0 || wolf.awaitingRevive) activeWolves[kept++] = wolf;
      }
      activeWolves.length = kept;
    }
    const slowest = Math.min(wolves.xiaohuil.speed, ...order.map((id) => wolves[id].speed)) / 1000;
    const longestRoute = Math.max(...routes.ground.concat(routes.air).map((route) => route?.length ?? 0));
    const control = roster.some((tower) => tower.frostPower || tower.stunChance || tower.knockbackChance);
    const hasCurse = roster.some((tower) => tower.cursePower);
    const hasPoison = roster.some((tower) => tower.poison);
    const { volcanoes } = config;
    const hasThermal = volcanoes?.burn || roster.some((tower) => tower.firePower || tower.frostPower);
    let hasCasters = false;
    // Estimated travel time is a soft budget, not a game loss condition.
    // Keep the existing absolute safety bound, and extend only unresolved
    // battles near the soft limit. Legacy is a diagnostic comparison policy.
    if (!['adaptive', 'legacy'].includes(terminationPolicy)) throw new Error('无效的仿真终止策略。');
    const initialFrameLimit = Math.min(hardFrameLimit, Math.max(3300,
      Math.ceil(order.length * spawnInterval + (control ? 8 : 2) * longestRoute / slowest + 300)));
    const progressWindow = 1000;
    const idleWindowLimit = 3;
    let frameLimit = initialFrameLimit;
    let idleWindows = 0;
    const probeStart = terminationPolicy === 'adaptive' && initialFrameLimit < hardFrameLimit
      ? Math.max(0, initialFrameLimit - progressWindow) : -1;
    const burnFrame = (10 + burnShift) % framesPerSecond;
    let alive = 0;
    let leaks = 0;
    let leakHP = 0;
    let bossLeaks = 0;
    let summonedCount = 0;
    let defeated = 0;
    let minMargin = Infinity;
    let randomState = combatSeed;
    let landingRandom = (combatSeed ^ 0x367a8eb5) >>> 0;
    function nextLandingRandom() {
      landingRandom = (Math.imul(landingRandom, 1664525) + 1013904223) >>> 0;
      return landingRandom / 4294967296;
    }
    let groundLayer: RouteLayer | undefined, airLayer: RouteLayer | undefined;
    const staticMotion = !paths && board.terrain && roster.some(t => t.knockbackChance)
      ? createShiftMotion(board, (x, y, flying) => {
          const tile = terrainAt(board, x, y);
          return tile !== 32 && tile !== 41 && tile !== 43 && tile !== 45 && (flying || canWalk(board, x, y));
        }) : null;
    const auraWolves: BattleWolf[] = [];
    const { dying, die, discardClone, clearDependents, sealTower, settleDeaths } = createWolfLifecycle<BattleWolf>({
      cloudTargets, paths, onEvent,
      removeAlive: () => { alive--; },
      recordDefeat(wolf) {
        defeated++;
        minMargin = Math.min(minMargin, wolf.finish - wolf.progress);
      },
      spawnReborn(wolf, frame) {
        spawnNear(wolf, wolf.data.reborn!, rebornRate, frame, false, undefined, true);
      },
    });
    const { useSkill, updateSkills, canCast, legacySummon } = createWolfSkills<BattleWolf, BattleCloudTower>({
      activeWolves, activeTowers, cloudTargets, minimumAbility, terrain,
      paths: paths && { forward: (wolf, frame, amount, blink) => paths.forward(dynamicWolf(wolf), frame, amount, blink),
        clear: paths.clear, offset: (wolf, dx, dy) => paths.offset(dynamicWolf(wolf), dx, dy) },
      locate, spawnNear, spawn,
      discardClone, clearDependents, sealTower, removeAlive: () => { alive--; },
      childAhead, castTime, castStopExtra, castInterval, onEvent,
    });
    const { attack, takeDamage, settleWolfStatuses } = createDamageSystem<BattleWolf>({
      activeWolves, roll, die, interrupt, locate,
      paths: paths ?? staticMotion, onEvent,
    });
    const { fire, launchPiercing, moveBullets, movePiercingBullets } = createProjectiles<BattleWolf, BattleTower>({
      board, activeWolves, attack, dynamic: Boolean(paths), traceProjectiles, cannonLifetime, onEvent,
    });
    const { fireTowers, focusWolf } = createTowerCombat<BattleWolf, BattleTower>({
      activeWolves, activeTowers, attack, fire, launchPiercing, roll, decaySlowf, onEvent,
      getWolf: index => wolfSlots[index],
      // Terrain displacement is scheduled for a later movement step. On a
      // manual board knockback can change positions between two tower shots.
      grid: terrain ? board : undefined,
    });

    function roll(chance: number): boolean {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 4294967296 < chance;
    }

    const protectedTiles = terrain?.some(row => row.includes(21)) ? terrain : undefined;
    function locate(wolf: InitialBattleWolf): void {
      const route = wolf.route!;
      if (wolf.blocked || wolf.jostle || route.length < 2) return;
      let segment = Math.floor(wolf.progress);
      let a = route[segment], b = route[segment + 1];
      if ((segment > 0 || !wolf.approach) && Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) > 1) {
        wolf.progress = Math.min(segment + 1, wolf.finish - .001);
        segment = Math.floor(wolf.progress);
        a = route[segment];
        b = route[segment + 1];
      }
      const fraction = wolf.progress - segment;
      wolf.x = a[0] + (b[0] - a[0]) * fraction;
      wolf.y = a[1] + (b[1] - a[1]) * fraction;
      wolf.invincible = protectedTiles?.[Math.round(wolf.y)]?.[Math.round(wolf.x)] === 21;
    }

    function spawn(id: string, entrance: number, progress: number, frame: number, summoned = false, child?: SpawnChild, initialBoss = false, queueIndex?: number): BattleWolf | undefined {
      const data = wolves[id];
      const flying = data.movement === '飞行';
      let pointOnMap = child?.point;
      let route = paths ? null : child ? child.route : (flying ? routes.air : routes.ground)[entrance];
      const descending = Boolean(data.airborne && !child?.cloneOf);
      if (descending && !child && !paths) {
        const [, minimum, maximum] = data.airborne!;
        const layer = groundLayer ??= routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined);
        if (board.terrain) {
          const drop = terrainAirborneRoute(board, layer, routes.ground, minimum, maximum, nextLandingRandom);
          route = drop.route;
          onEvent?.({ frame, type: 'airborne-placement', wolf: wolfSlots.length, ...drop.placement });
        } else {
          // Manual boards have exterior approaches, not map exit tiles.
          const cache = plan.landings ??= new Map<string, GridPosition[]>();
          const key = minimum + ':' + maximum;
          if (!cache.has(key)) cache.set(key, landingCells(board, minimum, maximum));
          const choices = cache.get(key)!;
          if (choices.length) {
            const point = choices[Math.floor(nextLandingRandom() * choices.length)];
            route = shortestRoute(point, layer);
            if (!board.terrain && route) {
              for (let step = 1; step <= board.exit.length; step++) route.push(outside(board.exit, step));
            }
          }
        }
      }
      const bottom = child?.cloneOf?.bottom ?? (descending ? 2 : flying ? (data.flightHeight ?? 1100) / 1000 : 0);
      const descent = descending ? -data.airborne![0] : child?.cloneOf?.descent ?? 0;
      const airborne = flying || bottom > 0;
      const boss = child ? child.boss : initialBoss || (bossWave && !summoned && data.pop >= 100);
      const multiplier = child?.multiplier ?? (summoned ? .5 : waveHP * (bossWave ? (boss ? 1 : .8) : difficulty));
      const maxHP = child?.maxHP ?? Math.max(1, Math.floor(poly(data.hp_factor, level) * multiplier));
      const hp = child?.hp ?? maxHP;
      if (summoned) summonedCount++;
      if (!paths && (!route || (route.length < 2 && !child?.reincarnateJostle))) {
        if (child?.cloneOf) return;
        leaks++;
        leakHP += hp;
        if (boss) bossLeaks++;
        onEvent?.({ frame, type: 'spawn', wolf: wolfSlots.length, id, entrance, hp, maxHP, boss, multiplier,
          queueIndex, parent: child?.parent, summoned, airborne, routeLength: route?.length ?? 0 });
        onEvent?.({ frame, type: 'leak', wolf: wolfSlots.length, hp, boss, reason: 'no-route' });
        wolfSlots.push(undefined);
        return;
      }
      const wolf: InitialBattleWolf = {
        id, index: wolfSlots.length, data, flying, airborne, descent, route: route ?? null, entrance, finish: route ? route.length - 1 - .2 : 0,
        progress, hp, maxHP, boss, multiplier, approach: child?.approach,
        speed: 0, speedSub: 0, velocity: data.speed / 1000,
        radius: data.width / 3000, height: data.height / 1000, poison: [], burn: 0,
        bottom, descentHeight: Math.round(bottom * 1000),
        stopped: 0, stunnedUntil: 0, silencedUntil: 0, curse: null,
        frightenedUntil: 0, nextCast: frame + 125 + castOffset, castAt: -1,
        invisibleUntil: 0, sprintUntil: 0, sprintRate: 1, tauntUntil: 0,
        events: child?.cloneOf ? undefined : data.events?.map((skill) => ({ skill, warmupTicks: 0, cooldownTicks: 0 })),
        casting: null, castStatusTime: 0, skillRandom: (combatSeed ^ Math.imul(wolfSlots.length + 1, 0x9e3779b9)) >>> 0,
        revives: data.revive?.[0] ?? 0,
        cloneOf: child?.cloneOf, cloneUntil: child?.cloneUntil,
        // Keep the same fields on live actors across displacement, links,
        // shields, splitting and revival. These are also read in hot loops.
        shift: null, subX: undefined, subY: undefined, blocked: undefined, jostle: undefined,
        awaitingRevive: false, awayAim: false, clones: undefined,
        shields: null, soulLink: null, linkGeneration: undefined,
      };
      if (paths) {
        const landing = descending && !child ? paths.airbornePoint(wolf, nextLandingRandom, frame) : null;
        if (landing) {
          pointOnMap = landing.point;
          wolf.placementUnresolved = landing.method === 'unresolved';
          onEvent?.({ frame, type: 'airborne-placement', wolf: wolf.index, ...landing });
        }
        paths.plan(wolf, frame, 'spawn', pointOnMap, landing?.method === 'unresolved', child?.reincarnateJostle);
      } else if (child?.reincarnateJostle && child.point) {
        [wolf.x, wolf.y] = child.point;
        wolf.invincible = terrain?.[Math.round(wolf.y)]?.[Math.round(wolf.x)] === 21;
        wolf.jostle = child.jostle;
        wolf.blocked = child.blocked;
        if (wolf.blocked) wolf.finish = 1;
      } else {
        wolf.progress = Math.min(wolf.progress, wolf.finish - .05);
        locate(wolf);
      }
      assertPositioned(wolf);
      hasCasters ||= data.summon || Boolean(wolf.events?.length);
      wolfSlots.push(wolf);
      activeWolves.push(wolf);
      if (data.slowf) auraWolves.push(wolf);
      alive++;
      onEvent?.({ frame, type: 'spawn', wolf: wolf.index, id, entrance, hp, maxHP, x: wolf.x, y: wolf.y,
        airborne, bottom, boss, cloneOf: wolf.cloneOf?.index, parent: child?.parent, summoned,
        queueIndex, multiplier, progress: wolf.progress, finish: wolf.finish, route: wolf.route.map(point => [...point]) });
      // Reincarnation calls jostle before initMonster assigns HP. A missing
      // landing cannot kill the initialized child (injured returns at hp <= 0).
      if (paths && terrain && child?.reincarnateJostle) paths.jostle(dynamicWolf(wolf),frame);
      if (wolf.jostle) onEvent?.({type:'jostle',frame,wolf:wolf.index,from:[wolf.x,wolf.y],
        target:[...wolf.jostle.target],frames:wolf.jostle.frames});
      return wolf;
    }

    function spawnNear(wolf: BattleWolf, ids: readonly string[], multiplier: number, frame: number, summoned: boolean, clone?: MirrorSpawn<BattleWolf>, reincarnate = false): void {
      const origin: GridPosition = [wolf.x, wolf.y];
      // A stranded ground form can still morph back into a flying unit.
      // A one-point route has no tangent. Keep offsets at the actual origin.
      const segment = Math.floor(wolf.progress);
      const route = paths ? undefined : wolf.route;
      const start = route?.[segment] ?? origin;
      const [x, y] = start;
      const [nx, ny] = route?.[segment + 1] ?? start;
      const [dx, dy] = wolf.direction ?? (paths || !clone ? [1,0] : [Math.sign(nx-x),Math.sign(ny-y)]);
      let body = -1;
      if (clone) {
        wolf.skillRandom = (Math.imul(wolf.skillRandom, 1664525) + 1013904223) >>> 0;
        body = Math.floor(wolf.skillRandom / 4294967296 * (ids.length + 1));
      }
      const count = ids.length + Number(body >= 0);
      // MirrorSkill.DEFAULT_DISTANCE = 750 sub-grid units. Both the real
      // body and copies occupy slots along the current movement direction.
      const mirrorLayer = clone && !paths ? (wolf.flying
        ? (airLayer ??= routeLayer(board, true, board.terrain ? terrainLandmarks(board) : undefined))
        : (groundLayer ??= routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined))) : null;
      if (clone) onEvent?.({type:'mirror',frame,wolf:wolf.index,body,count,origin:[...origin],direction:[dx,dy]});
      for (let index = 0; index < count; index++) {
        const id = ids[index] ?? wolf.id;
        const reincarnateJostle = Boolean(reincarnate && wolf.flying && wolves[id].movement !== '飞行');
        const offset = .75 * (paths && summoned ? (1 + Math.floor(index / 2)) * (index % 2 ? -1 : 1)
          : index - (count - 1) / 2);
        let child: Omit<SpawnChild, 'boss'> & { progress: number };
        if (paths) {
          const point = paths.offset(dynamicWolf(wolf), dx * offset, dy * offset, origin) ?? origin;
          if (index === body) {
            paths.plan(wolf, frame, 'mirror', point);
            continue;
          }
          child = { point, progress: 0, reincarnateJostle };
        } else if (board.terrain && reincarnateJostle) {
          const layer = groundLayer ??= routeLayer(board, false, terrainLandmarks(board));
          const point: GridPosition = [origin[0] + dx * offset, origin[1] + dy * offset];
          child = { ...terrainRebirthRoute(board, layer, point), reincarnateJostle };
        } else if (clone) {
          // Static mode uses its own route representation. Retry shorter
          // offsets at blocked cells/teleports/exits, then the saved origin.
          let point = origin;
          for (let scale=1;scale>=.25;scale/=2) {
            const px=Math.max(0,Math.min(board.width-1,origin[0]+dx*offset*scale));
            const py=Math.max(0,Math.min(board.height-1,origin[1]+dy*offset*scale));
            const gx=Math.round(px),gy=Math.round(py),tile=terrainAt(board,gx,gy);
            if (!mirrorLayer!.exits.has(cellKey(gx,gy)) && !(tile !== undefined && [41,42,43,44,45,46].includes(tile))
                && mirrorLayer!.isOpen(gx,gy)) { point=[px,py]; break; }
          }
          child = pathFromPoint(board,mirrorLayer!,...point);
          if (index === body) {
            if (child.route && child.route.length >= 2) {
              wolf.route=child.route;
              wolf.finish=child.route.length-1-.2;
              wolf.progress=Math.min(child.progress,wolf.finish-.05);
              wolf.approach=child.approach;
              locate(wolf);
            }
            continue;
          }
        } else {
          const step = distance(x, y, nx, ny) || 1;
          const layer = wolves[id].movement === '飞行'
            ? (airLayer ??= routeLayer(board, true, board.terrain ? terrainLandmarks(board) : undefined))
            : (groundLayer ??= routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined));
          child = pathFromPoint(board, layer, origin[0] - (ny - y) / step * offset, origin[1] + (nx - x) / step * offset);
        }
        const spawned = spawn(id, wolf.entrance, child.progress, frame, summoned,
          { ...child, ...clone, multiplier, parent: wolf.index, boss: !clone && !summoned && wolf.boss && index === 0 });
        if (clone && spawned) {
          spawned.awayAim = true;
          (wolf.clones ??= []).push(spawned);
        }
      }
    }

    function interrupt(wolf: BattleWolf, frame: number): void {
      interruptCasting(wolf, frame, onEvent);
    }




    // Monster.startSlowf runs before ordinary movement and does not replace
    // an already applied tower status. Acquisition uses Monster.distance;
    // expiry uses Tower.distance and occurs after checkFire on status frames.
    function startSlowf(wolf: BattleWolf, frame: number): void {
      const [resist, range] = wolf.data.slowf!;
      for (const tower of activeTowers) {
        if (tower.slowf !== null) continue;
        const edge = bodyDistance(tower.x, tower.y, wolf, range);
        if (edge > range) continue;
        tower.slowf = 1 - resist;
        onEvent?.({ type: 'slowf-start', frame, tower: tower.key, wolf: wolf.index, factor: tower.slowf });
      }
    }

    function decaySlowf(tower: BattleTower, frame: number): void {
      if (tower.slowf === null || frame % statusInterval !== 0) return;
      const retained = auraWolves.some(wolf => (wolf.hp > 0 || dying.some(state => state.wolf === wolf))
        && towerDistance(wolf.x, wolf.y, tower) <= wolf.data.slowf![1]);
      if (retained) return;
      tower.slowf = null;
      onEvent?.({ type: 'slowf-end', frame, tower: tower.key });
    }

    function moveStaticShift(wolf: BattleWolf, shift: PathShift, frame: number) {
      if (wolf.jostle) {
        const { target, frames } = wolf.jostle;
        addShift(wolf, toSub(target[0]) - toSub(wolf.x), toSub(target[1]) - toSub(wolf.y), frames, 'jostle');
        wolf.jostle = undefined;
      }
      if (!staticMotion || !board.terrain || !staticMotion.advanceShift(wolf, shift)) return;
      wolf.shift = null;
      wolf.speed = wolf.speedSub = 0;
      const layer = wolf.flying
        ? (airLayer ??= routeLayer(board, true, terrainLandmarks(board)))
        : (groundLayer ??= routeLayer(board, false, terrainLandmarks(board)));
      const next = routeAfterShift(layer, wolf.x, wolf.y);
      wolf.route = next.route ?? [[wolf.x, wolf.y]];
      wolf.blocked = !next.route;
      wolf.progress = next.progress;
      wolf.approach = next.approach;
      wolf.finish = next.route ? Math.max(.001, next.route.length - 1 - .2) : 1;
      onEvent?.({ type: 'shift-end', frame, wolf: wolf.index, x: wolf.x, y: wolf.y, blocked: wolf.blocked });
    }

    function moveWolf(wolf: BattleWolf, frame: number): void {
      if (wolf.hp <= 0) return;
      if (wolf.cloneOf && frame >= wolf.cloneUntil!) {
        discardClone(wolf, frame);
        return;
      }
      // Monster.stepMove executes the scheduled cast callback before checking
      // the movement lock. Clear the callback before dispatch (morph may kill
      // the current form, and a later interrupt must not cancel it twice).
      if (wolf.casting && frame >= wolf.casting.end) {
        const { skill, cloudTarget } = wolf.casting;
        wolf.casting = null;
        useSkill(wolf, skill, frame, cloudTarget);
        if (wolf.hp <= 0) return;
      }
      if (wolf.descentHeight > 0 && wolf.descent > 0) {
        wolf.descentHeight = Math.max(0, wolf.descentHeight - wolf.descent);
        wolf.bottom = wolf.descentHeight / 1000;
        if (!wolf.descentHeight) {
          wolf.airborne = wolf.flying;
          onEvent?.({ frame, type: 'land', wolf: wolf.index, x: wolf.x, y: wolf.y });
          if (paths && terrain && !wolf.placementUnresolved) {
            if (!paths.jostle(dynamicWolf(wolf), frame, true)) {
              takeDamage(wolf,wolf.hp,frame,undefined,'jostle');
              return;
            }
          } else if (!staticMotion || !wolf.shift) return;
        } else {
          if (staticMotion && wolf.shift) moveStaticShift(wolf, wolf.shift, frame);
          else if (paths && terrain && wolf.shift) {
            const unit = dynamicWolf(wolf);
            if (hasShift(unit)) paths.displace(unit,frame);
          }
          return;
        }
      }
      if (wolf.data.slowf) startSlowf(wolf, frame);
      if (staticMotion && wolf.shift) {
        moveStaticShift(wolf, wolf.shift, frame);
        return;
      }
      if (paths && wolf.shift) {
        const unit = dynamicWolf(wolf);
        if (hasShift(unit)) paths.displace(unit, frame);
        return;
      }
      if (wolf.jostle) {
        const { target, frames } = wolf.jostle;
        wolf.x += (target[0] - wolf.x) / frames;
        wolf.y += (target[1] - wolf.y) / frames;
        wolf.invincible = terrain?.[Math.round(wolf.y)]?.[Math.round(wolf.x)] === 21;
        if (--wolf.jostle.frames === 0) wolf.jostle = undefined;
        return;
      }
      if (!paths && wolf.blocked) return;
      if (wolf.stopped > frame || wolf.castStatusTime > 0 || frame < wolf.stunnedUntil || frame < wolf.tauntUntil) return;
      const frightened = frame < wolf.frightenedUntil;
      if (!paths && frightened) {
        wolf.progress = Math.max(0, wolf.progress - wolf.velocity);
        locate(wolf);
        return;
      }
      let arrived = false;
      if (paths) {
        if (wolf.returning && !frightened) {
          if (terrain) wolf.returning = false;
          else paths.restart(dynamicWolf(wolf), frame, 'fear');
        }
        if (wolf.blocked) return;
        const unit = dynamicWolf(wolf);
        if (!frightened && ++unit.pathStep >= 2500) {
          paths.plan(wolf, frame, 'refind');
          if (wolf.blocked) return;
        }
        arrived = !frightened && paths.atExit(dynamicWolf(wolf));
      }
      if (!arrived) {
        const sprint = frame < wolf.sprintUntil ? wolf.sprintRate : 1;
        if (paths && terrain) {
          wolf.speedSub=Math.max(1,wolf.data.speed*Math.max(0,1-frostSlow(wolf))*sprint*.1+wolf.speedSub*.9);
          wolf.speed=wolf.speedSub/1000;
        } else wolf.speed = Math.max(.001, wolf.speed * .9 + wolf.velocity * Math.max(0, 1 - frostSlow(wolf)) * sprint * .1);
        if (frightened && paths) { paths.retreat(dynamicWolf(wolf), frame); return; }
        if (paths) arrived = paths.forward(dynamicWolf(wolf), frame, wolf.speed);
        else {
          wolf.progress += wolf.speed;
          arrived = wolf.progress >= wolf.finish;
          if (!arrived) locate(wolf);
        }
      }
      if (arrived) {
        if (wolf.cloneOf) {
          discardClone(wolf, frame);
          return;
        }
        paths?.clear(wolf, frame, 'exit');
        leaks++;
        leakHP += wolf.hp;
        if (wolf.boss) bossLeaks++;
        onEvent?.({ frame, type: 'leak', wolf: wolf.index, hp: wolf.hp, boss: wolf.boss,
          reason: 'exit', progress: wolf.progress, finish: wolf.finish, lastX: wolf.x, lastY: wolf.y });
        clearDependents(wolf, frame);
        wolf.hp = 0;
        alive--;
      }
    }

    function stepWolves(frame: number): void {
      const poisonTick = hasPoison && frame % framesPerSecond === 0;
      const thermalTick = hasThermal && frame % framesPerSecond === burnFrame;
      const skillTick = hasCasters && frame % statusInterval === eventSkillPhase;
      const decayTick = frame % statusInterval === 0;
      // MapTimer.action processes one wolf's movement and then its status or
      // event skill, before proceeding to the next aliveList entry. Preserve
      // the model's insertion-order traversal (including appended children).
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0) {
          // Revivable corpses remain eligible for counter-only event checks.
          if (skillTick && wolf.awaitingRevive && !(wolf.descent && wolf.descentHeight > 0)) updateSkills(wolf, frame, true);
          continue;
        }
        if (hasCasters) legacySummon(wolf, frame);
        moveWolf(wolf, frame);
        if (wolf.hp <= 0) continue;
        if ((hasCurse && wolf.curse && wolf.curse.until <= frame) || thermalTick
            || (decayTick && (wolf.castStatusTime > 0 || wolf.poison.length > 0))) {
          settleWolfStatuses(wolf, frame, poisonTick, thermalTick);
        }
        if (skillTick && !wolf.cloneOf && !(wolf.descent && wolf.descentHeight > 0)
            && (wolf.hp > 0 || wolf.awaitingRevive)) {
          updateSkills(wolf, frame, wolf.hp <= 0 || wolf.stopped > frame || !canCast(wolf, frame));
        }
      }
    }


    function battleView(frame: number, focus?: BattleFocus): BattleFrame {
      const targets = activeWolves.filter((wolf) => wolf.hp > 0).map((wolf) => ({
        index: wolf.index, id: wolf.id, x: wolf.x, y: wolf.y, hp: wolf.hp, maxHP: wolf.maxHP,
        boss: wolf.boss, airborne: wolf.airborne, visible: frame >= wolf.invisibleUntil,
        remaining: wolf.finish - wolf.progress,
        focused: activeTowers.some((tower) => tower.focus === wolf && canFocus(tower, wolf, frame)),
      }));
      return { frame, targets, focus, spawned, defeated, leaks, bossLeaks };
    }



    let spawned = 0;
    let focus: BattleFocus | undefined;
    const simultaneous = entranceRule === 0 ? entrances : 1;
    function snapshotProgress() {
      return progressSnapshot(activeWolves, Boolean(paths), { spawned, defeated, leaks });
    }

    let previousProgress: ProgressSnapshot | undefined;
    // Pause interactive battles only between movement and firing. Both
    // drivers share all mutations and read the adaptive limit each turn.
    function advance(frame: number): boolean {
      if (frame === probeStart) previousProgress = snapshotProgress();
      if (spawned < order.length && frame % spawnInterval === 0) {
        for (let index = 0; index < simultaneous && spawned < order.length; index++) {
          const entrance = solo ? soloEntrance! : entranceRule === 0 ? index : entranceRule < 0
            ? Math.floor((entranceRolls[spawned] ?? 0) * entrances)
            : Math.floor(spawned / entranceRule) % entrances;
          spawn(order[spawned], entrance, 0, frame, false, undefined, spawned === randomBossIndex, spawned);
          spawned++;
        }
      }
      if (alive === 0 && spawned === order.length) return false;
      if (dying.length && frame % statusInterval === 0) settleDeaths(frame);
      if (alive === 0 && spawned === order.length) return false;
      if (activeWolves.length > alive) compactWolves();
      stepWolves(frame);
      return true;
    }

    function resolve(frame: number, selected?: number): void {
      if (selected !== undefined) focus = { index: selected, towers: focusWolf(selected, frame) };
      // Terrain attacks defer displacement to movement. The current slots
      // and cells remain valid for impacts, but deaths apply immediately.
      const near = fireTowers(frame);
      if (volcanoes) fireVolcanoes(frame, volcanoes, activeWolves, cloudTargets, onEvent);
      moveBullets(frame, near);
      movePiercingBullets(frame);
      if (onEvent && traceInterval > 0 && frame % traceInterval === 0) {
        for (const wolf of activeWolves) {
          if (wolf.hp <= 0) continue;
          onEvent({ frame, type: 'state', wolf: wolf.index, hp: wolf.hp, x: wolf.x, y: wolf.y,
            progress: wolf.progress, finish: wolf.finish, speed: wolf.speed, bottom: wolf.bottom,
            airborne: wolf.airborne, invincible: wolf.invincible, burn: wolf.burn,
            poison: wolf.poison.map(effect => ({ ...effect })), shield: shieldAt(wolf, frame),
            casting: wolf.casting?.skill.kind, castLocked: wolf.castStatusTime > 0,
            stoppedUntil: wolf.stopped, stunnedUntil: wolf.stunnedUntil,
            silencedUntil: wolf.silencedUntil, frightenedUntil: wolf.frightenedUntil,
            invisibleUntil: wolf.invisibleUntil, sprintUntil: wolf.sprintUntil, tauntUntil: wolf.tauntUntil });
        }
      }
      if (terminationPolicy === 'adaptive' && frame + 1 === frameLimit && frameLimit < hardFrameLimit
          && (alive > 0 || spawned < order.length)) {
        const current = snapshotProgress();
        // Never call an explicitly scheduled future spawn/death settlement a
        // stall. Hard cap still bounds pathological spawning and skill loops.
        const nextSpawn = (Math.floor(frame / spawnInterval) + 1) * spawnInterval;
        const scheduled = (spawned < order.length && nextSpawn < hardFrameLimit)
          || dying.some(state => Math.min(state.burstAt, state.rebornAt, state.reviveAt) < hardFrameLimit)
          || activeWolves.some(wolf => wolf.hp > 0 && !wolf.cloneOf && (
            (wolf.castAt > frame && wolf.castAt < hardFrameLimit)
            || (wolf.casting && wolf.casting.end > frame && wolf.casting.end < hardFrameLimit)));
        idleWindows = scheduled || hasProgress(previousProgress!, current) ? 0 : idleWindows + 1;
        previousProgress = current;
        if (idleWindows < idleWindowLimit) frameLimit = Math.min(hardFrameLimit, frameLimit + progressWindow);
      }
    }

    // Keep the noninteractive hot loop outside the generator's yield path.
    function simulateFrames(): number {
      let frame = 0;
      for (; frame < frameLimit && advance(frame); frame++) resolve(frame, selectFocus?.(battleView(frame)));
      return frame;
    }
    let frame = 0;
    if (interactive) {
      for (; frame < frameLimit && advance(frame); frame++) {
        resolve(frame, yield battleView(frame, focus));
      }
    } else frame = simulateFrames();
    const limitReason: BattleLimitReason = idleWindows >= idleWindowLimit ? 'no-progress'
      : terminationPolicy === 'legacy' ? 'legacy-estimate' : 'hard-cap';
    const pending = alive + order.length - spawned;
    // Unresolved remains distinct from a leak or a completed victory. Residual threat counts
    // actual non-clone units, not the number of unfinished waves. A corpse
    // with a scheduled revive or rebirth contributes its next form; a
    // burst-only corpse cannot leak and contributes no remaining HP.
    let pendingUnits = 0, pendingBosses = 0, pendingHP = 0, pendingProgress = 0;
    const account = (hp: number, boss: boolean, progress = 0) => {
      pendingUnits++;
      pendingBosses += Number(Boolean(boss));
      pendingHP += hp;
      pendingProgress += Math.max(0, Math.min(1, progress));
    };
    if (pending) {
      if (onEvent) {
        for (const wolf of activeWolves) {
          if (wolf.hp > 0 && !wolf.cloneOf) onEvent({ frame, type: 'pending', wolf: wolf.index,
            id: wolf.id, boss: wolf.boss, reason: wolf.blocked ? 'no-route' : 'alive',
            hp: wolf.hp, progress: wolf.progress, finish: wolf.finish });
        }
        for (const { wolf, burstAt, rebornAt, reviveAt } of dying) onEvent({ frame, type: 'pending',
          wolf: wolf.index, id: wolf.id, boss: wolf.boss, reason: 'death-settlement',
          burstAt, rebornAt, reviveAt });
        for (let index = spawned; index < order.length; index++) onEvent({ frame, type: 'pending',
          queueIndex: index, id: order[index], reason: 'not-spawned',
          boss: index === randomBossIndex || (bossWave && wolves[order[index]].pop >= 100) });
      }
      for (const wolf of activeWolves) {
        if (wolf.hp > 0 && !wolf.cloneOf) account(wolf.hp, wolf.boss, wolf.progress / wolf.finish);
      }
      for (const { wolf, rebornAt, reviveAt } of dying) {
        const progress = wolf.progress / wolf.finish;
        if (rebornAt !== Infinity && rebornAt <= reviveAt) {
          wolf.data.reborn!.forEach((id, index) => account(
            Math.max(1, Math.floor(poly(wolves[id].hp_factor, level) * rebornRate)),
            wolf.boss && index === 0, progress));
        } else if (reviveAt !== Infinity) {
          account(Math.max(1, Math.floor(wolf.maxHP * wolf.data.revive![1])), wolf.boss, progress);
        }
      }
      for (let index = spawned; index < order.length; index++) {
        const data = wolves[order[index]];
        const boss = index === randomBossIndex || (bossWave && data.pop >= 100);
        const multiplier = waveHP * (bossWave ? (boss ? 1 : .8) : difficulty);
        account(Math.max(1, Math.floor(poly(data.hp_factor, level) * multiplier)), boss);
      }
    }
    if (paths) {
      if (pending) for (const wolf of activeWolves) paths.clear(wolf, frame, 'pending');
      paths.finish(frame);
    }
    return {
      leaks, leakHP, pending, pendingUnits, pendingBosses, pendingHP, pendingProgress,
      termination: pending ? (limitReason === 'no-progress' ? 'no-progress' : 'frame-limit') : 'complete',
      limitReason: pending ? limitReason : null, initialFrameLimit, frameLimit,
      extendedFrames: Math.max(0, frame - initialFrameLimit), minMargin, frames: frame,
      summoned: summonedCount, defeated,
      ...(bossWave || randomBossIndex !== undefined ? { bossLeaks } : {}),
    };
  }

  function simulate(plan: BattlePlan, order: readonly string[], config: BattleConfig): BattleResult {
    const result = battleFrames(plan, order, config, false).next();
    if (!result.done) throw Error('Noninteractive battle unexpectedly yielded.');
    return result.value;
  }

  function playBattle(plan: BattlePlan, order: readonly string[], config: BattleConfig): Generator<BattleFrame, BattleResult, number | undefined> {
    return battleFrames(plan, order, config, true);
  }

  function enumerateWaves(pool: readonly string[], limit: number, cap = 12000): string[][] {
    const counts = [1];
    let total = 0;
    for (let population = 1; population <= limit; population++) {
      const count = pool.reduce((sum, id) => sum + (counts[population - wolves[id].pop] ?? 0), 0);
      counts.push(count);
      total += count;
      if (total > cap) throw new Error('出场顺序超过 12,000 种。请降低人口上限或缩小狼池。');
    }
    const result: string[][] = [];
    function enumerate(remaining: number, order: string[]): void {
      if (remaining === 0) {
        result.push([...order]);
        return;
      }
      for (const id of pool) {
        const rest = remaining - wolves[id].pop;
        if (!counts[rest]) continue;
        order.push(id);
        enumerate(rest, order);
        order.pop();
      }
    }
    for (let population = 1; population <= limit; population++) {
      if (counts[population]) enumerate(population, []);
    }
    return result;
  }

  function preset() {
    const cells: Record<string, Building> = Object.fromEntries(['A2', 'C2', 'E2', 'D3', 'F4', 'D5', 'A6']
      .map((cell) => [cell, { type: 'wall' as const }]));
    Object.assign(cells, {
      B2: { type: 'shaota', level: 50, gem: 'lv2' },
      D2: { type: 'xiangqianta', level: 1, gem: 'hong1' },
      B4: { type: 'shaota', level: 27, gem: '' },
      C5: { type: 'xiangqianta', level: 1, gem: 'hong1' },
      E5: { type: 'shaota', level: 13, gem: '' },
    });
    const baseline = structuredClone(cells);
    (baseline.B2 as TowerCell).level = 35;
    (baseline.B4 as TowerCell).level = 7;
    (baseline.E5 as TowerCell).level = 1;
    return {
      width: 6, height: 6, entry: { cell: 'A1', dir: 'north' as const, length: 2 },
      exit: { cell: 'F5', dir: 'east' as const, length: 1 }, cells, baseline,
      scenario: {
        map: 'm2', mode: 'single', score: 99, difficulty: 1.3, spacing: 60, timingIndex: 0,
        population: 11, pool: maps.m2.wolves.join(' '), wave: '大灰狼 大灰狼 法师狼 法师狼 大灰狼 大灰狼',
      },
    };
  }

  const api = {
    towers, supports, wolves, maps, towerTypes, directions, timing, biqiuScores, difficultyLevels,
    cellKey, position, faces, outside, canBuild, canWalk, canFly, findRoute, findRoutes, groundGraph, walkSegments, piercingLanes,
    towerCost, wallCost, inAura, gemEffects, availableGems,
    budget, prepare, simulate, playBattle, enumerateWaves, preset, pathModes,
  };
  return api;
})();
export { api as default, api as Battle, api as 'module.exports' };
