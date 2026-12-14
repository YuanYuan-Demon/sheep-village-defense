(() => {
  'use strict';

  const isCommonJS = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const BattleData = isCommonJS ? require('../data/data.js') : globalThis.BattleData;
  const { towers, wolves, maps, gemColors, gemSkills, projectiles } = BattleData;
  const supports = Object.assign(Object.create(null), BattleData.supports);
  const towerTypes = ['shaota', 'paota', 'sandanta', 'xiangqianta', 'bodongta'];
  const directions = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
  const terrainDirections = Object.values(directions);
  const manualDirections = ['east', 'south', 'west', 'north'].map((direction) => directions[direction]);
  const { terrainTypes, conveyerSpeed } = BattleData;
  const conveyerDirections = {71:[1,0],72:[-1,0],73:[0,-1],74:[0,1]};
  const conveyerStep = (conveyerSpeed > 0 ? conveyerSpeed : 10) / 1000;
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
  const wallCost = 10;
  const framesPerSecond = 25;
  const statusInterval = 5;
  const eventSkillPhase = 3;
  const statusTime = .2; // Flash BaseUnit.STATUS_TIME (seconds per decay)
  const projectileGuideFrames = 50; // Flash MAX_LIFE_FRAME
  const unlimitedRange = 0x7fffffff / 1000; // AS3 int.MAX_VALUE in grid units
  const projectileMaxHeight = 5;
  const projectileFallThreshold = -.007;
  const toFrames = (seconds) => Math.round(seconds * framesPerSecond);
  const statusFrame = (frame, seconds) => Math.ceil((frame + toFrames(seconds)) / statusInterval) * statusInterval;

  const cellKey = (x, y) => String.fromCharCode(65 + x) + (y + 1);
  const position = (key) => [key.charCodeAt(0) - 65, Number(key.slice(1)) - 1];
  const poly = ({ a, b, c }, level) => a + b * level + c * level * level;
  const distance = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const terrainAt = (board, x, y) => board.terrain?.[y]?.[x];
  const inside = (board, x, y) => x >= 0 && y >= 0 && x < board.width && y < board.height;
  const terrainAllows = (board, x, y, flag) => inside(board, x, y)
    && (!board.terrain || terrainTypes[terrainAt(board, x, y)]?.[flag] === true);
  // Site eligibility, not vacancy: the editor and candidate validator also
  // call this for existing buildings. Original GameMap.canBuild checks both.
  const canBuild = (board, x, y) => !board.barrierCells?.includes(cellKey(x, y))
    && (board.terrain ? terrainTypes[terrainAt(board, x, y)]?.canBuild === true
      : ![board.entry.cell, board.exit.cell].includes(cellKey(x, y)));
  const groundOpen = (board, x, y, isBarrier) => terrainAllows(board, x, y, 'canWalk')
    && !isBarrier(cellKey(x, y)) && !board.cells?.[cellKey(x, y)];
  const canWalk = (board, x, y) => groundOpen(board, x, y, key => board.barrierCells?.includes(key));
  const canFly = (board, x, y) => terrainAllows(board, x, y, 'canFly');

  function faces(x, y, width, height) {
    return Object.keys(directions).filter((direction) => {
      const [dx, dy] = directions[direction];
      return x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height;
    });
  }

  function outside(endpoint, length = endpoint.length) {
    const [x, y] = position(endpoint.cell);
    const [dx, dy] = directions[endpoint.dir];
    return [x + dx * length, y + dy * length];
  }

  function terrainLandmarks({ terrain, width, height }) {
    const entrances = [];
    const exits = new Set();
    const portals = new Map();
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
  function fixedBarrierCells(board) {
    if (board.barrierCells === undefined) return new Set();
    if (!Array.isArray(board.barrierCells)) throw new Error('Invalid barrierCells');
    const blocked = new Set();
    for (const key of board.barrierCells) {
      if (typeof key !== 'string' || !/^[A-Z][1-9][0-9]*$/.test(key) || blocked.has(key))
        throw new Error('Invalid or duplicate barrier cell: ' + key);
      const [x, y] = position(key);
      const tile = terrainAt(board, x, y);
      if (x < 0 || y < 0 || x >= board.width || y >= board.height ||
          !terrainAllows(board, x, y, 'canWalk') || [31, 32, 41, 42, 43, 44, 45, 46].includes(tile) ||
          key === board.entry?.cell || key === board.exit?.cell || board.cells[key])
        throw new Error('Invalid or overlapping barrier cell: ' + key);
      blocked.add(key);
    }
    return blocked;
  }

  function routeLayer(board, flying, landmarks) {
    const { terrain } = board;
    const barriers = fixedBarrierCells(board);
    const { entrances, exits, portals } = landmarks ?? {
      entrances: [position(board.entry.cell)], exits: new Set([board.exit.cell]),
    };
    const steps = terrain ? terrainDirections : manualDirections;
    const isOpen = (x, y) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key));
    function visitNeighbors(x, y, visit) {
      const portal = portals?.get(terrainAt(board, x, y));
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

  function shortestRoute(entrance, { exits, visitNeighbors }) {
    const queue = [entrance];
    const seen = new Map([[cellKey(...entrance), null]]);
    for (let index = 0; index < queue.length; index++) {
      const [x, y] = queue[index];
      const key = cellKey(x, y);
      if (exits.has(key)) {
        const path = [];
        for (let previous = key; previous !== null; previous = seen.get(previous)) path.push(position(previous));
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

  function manualRoute(board, flying = false) {
    const { entry, exit, cells } = board;
    if (cells[entry.cell] || cells[exit.cell]) return null;
    const layer = routeLayer(board, flying);
    const route = shortestRoute(layer.entrances[0], layer);
    if (!route) return null;
    const approach = Array.from({ length: entry.length }, (_, index) => outside(entry, entry.length - index));
    const departure = Array.from({ length: exit.length }, (_, index) => outside(exit, index + 1));
    return [...approach, ...route, ...departure];
  }

  function groundGraph(board) {
    return routeGraph(board, routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined));
  }

  function routeGraph(board, layer, traverseExits = false) {
    const edges = new Map();
    for (let x = 0; x < board.width; x++) {
      for (let y = 0; y < board.height; y++) {
        if (!layer.isOpen(x, y)) continue;
        const key = cellKey(x, y);
        const adjacent = [];
        if (traverseExits || !layer.exits.has(key)) layer.visitNeighbors(x, y, (nx, ny) => adjacent.push(cellKey(nx, ny)));
        edges.set(key, adjacent);
      }
    }
    return { edges, entrances: layer.entrances.map((entry) => cellKey(...entry)), exits: [...layer.exits] };
  }

  function findRoutes(board) {
    if (!board.terrain) return { ground: [manualRoute(board)], air: [manualRoute(board, true)] };
    const landmarks = terrainLandmarks(board);
    const groundLayer = routeLayer(board, false, landmarks);
    const airLayer = routeLayer(board, true, landmarks);
    return {
      ground: landmarks.entrances.map((entry) => shortestRoute(entry, groundLayer)),
      air: landmarks.entrances.map((entry) => shortestRoute(entry, airLayer)),
    };
  }

  function findRoute(board) {
    const { ground: routes } = findRoutes(board);
    return routes.length && routes.every(Boolean) ? routes[0] : null;
  }

  function walkSegments(path) {
    const result = [];
    for (let index = 1; index < path.length; index++) {
      const [x, y] = path[index - 1];
      const dx = path[index][0] - x;
      const dy = path[index][1] - y;
      if (Math.abs(dx) + Math.abs(dy) === 1) result.push([x, y, dx, dy]);
    }
    return result;
  }

  function piercingLanes(board, x, y, range = -towers.bodongta.range) {
    const approaches = new Set();
    if (!board.terrain) {
      for (const gate of [board.entry, board.exit]) {
        for (let step = 1; step <= gate.length; step++) {
          approaches.add(cellKey(...outside(gate, step)));
        }
      }
    }
    return Object.values(directions).map(([dx, dy]) => {
      for (let step = 1; step <= range; step++) {
        const nx = x + dx * step;
        const ny = y + dy * step;
        const key = cellKey(nx, ny);
        if ((!canWalk(board, nx, ny) && !approaches.has(key)) || board.cells[key]) {
          return { dx, dy, length: step - .5 };
        }
      }
      return { dx, dy, length: range - .5 };
    });
  }

  function towerCost(type, from, to) {
    const tower = towers[type];
    let price = from === 0 ? tower.price : 0;
    for (let level = Math.max(2, from + 1); level <= to; level++) {
      price += Math.round(poly(tower.build_cost, level));
    }
    return price;
  }

  function budget(cells, baseline = {}) {
    const gems = {};
    const supportCounts = {};
    let total = 0;
    let panelCost = 0;
    let incremental = 0;
    for (const [key, cell] of Object.entries(cells)) {
      const old = baseline[key];
      const support = supports[cell.type];
      if (cell.type === 'wall') {
        total += wallCost;
        if (old?.type !== 'wall') incremental += wallCost;
      } else if (support) {
        total += support.price;
        if (old?.type !== cell.type) incremental += support.price;
        supportCounts[cell.type] = (supportCounts[cell.type] ?? 0) + 1;
      } else {
        const cost = towerCost(cell.type, 0, cell.level);
        total += cost;
        panelCost += cost;
        incremental += towerCost(cell.type, old?.type === cell.type ? old.level : 0, cell.level);
        if (cell.gem) gems[cell.gem] = (gems[cell.gem] ?? 0) + 1;
      }
    }
    // The clearance panel counts towers only; resource limits use total.
    return { total, panelCost, incremental, gems, supports: supportCounts };
  }

  function inAura(support, x, y, towerX, towerY) {
    const dx = Math.abs(x - towerX);
    const dy = Math.abs(y - towerY);
    return Boolean(support.kind && (dx === 0 || dy === 0) && dx + dy > 0 && dx + dy <= support.range);
  }

  function gemEffects(type, level, gem, tile) {
    const stat = towers[type];
    const skill = gemSkills[gem]?.[type];
    const skillLevel = skill?.level ?? 0;
    const thermal = (skill?.BC?.[0] ?? 0) * skillLevel * (1 + stat.buffEffect * level);
    const splash = skill?.AoeAP ?? stat.effects.AoeAP;
    const guide = skill?.GuidedBul ?? stat.effects.GuidedBul;
    const [groundRate, airRate] = stat.effects.AttackRate ?? [1, 1];
    const projectile = projectiles[skill?.Bultype?.[0] ?? stat.projectile];
    return {
      firePower: thermal > 0 ? Math.floor(thermal ** 2) : 0,
      frostPower: thermal < 0 ? Math.ceil(thermal ** 2) : 0,
      fearChance: skill?.Intimidate ? Math.max(0, .05 + skill.Intimidate[0] * skillLevel) : 0,
      fearTime: toFrames(skill?.Intimidate?.[1] ?? 0),
      poison: (skill?.Poison?.[0] ?? 0) * skillLevel * (tile === 60 ? 2 : 1),
      poisonTime: toFrames(skill?.Poison?.[1] ?? 0),
      critChance: skill?.Crit ? .1 + skill.Crit[0] * skillLevel : 0,
      critBonus: skill?.Crit ? .5 + skill.Crit[1] * skillLevel : 0,
      critEffect: skill?.Crit ? 1.1 + skill.Crit[2] * skillLevel : 1,
      stunChance: (skill?.Vertigo?.[0] ?? 0) * skillLevel,
      stunTime: (skill?.Vertigo?.[1] ?? 0) * 25,
      knockbackChance: (skill?.Beat?.[0] ?? 0) * skillLevel,
      knockbackDistance: (skill?.Beat?.[1] ?? 0) / 1000,
      cursePower: Math.round((skill?.Cuss?.[0] ?? 0) * skillLevel * level),
      curseTime: (skill?.Cuss?.[1] ?? 0) * 25,
      comboChance: skill?.ComAP?.[0] ?? 0,
      comboShots: Math.round((skill?.ComAP?.[1] ?? 0) * skillLevel),
      scatterShots: Math.round((skill?.ScaAP?.[0] ?? 0) * skillLevel),
      extraTargets: Math.floor(.5 + (stat.effects.DivAP?.[0] ?? 0) * stat.effects.level),
      groundRate, airRate, guide,
      lightning: skill?.Bultype?.[0] === 'bullet100',
      bounceCount: Math.round((skill?.BouAP?.[0] ?? 0) * skillLevel),
      bounceRate: skill?.BouAP ? Math.min(1, .35 + skill.BouAP[1] * skillLevel) : 0,
      flash: Boolean(skill?.ALLAP),
      rangeRate: 1 + (skill?.ChangeRange?.[1] ?? 0) * skillLevel,
      minRange: skill?.ALLAP ? 0 : Math.max(.35, (skill?.ChangeRange?.[3] ?? 0) / 1000),
      rateMultiplier: skill?.ChangeRate ? skill.ChangeRate[0] + skill.ChangeRate[1] * skillLevel + 1 : 1,
      splashRadius: (splash?.[0] ?? 0) / 1000,
      splashMultiplier: Math.min(1, splash?.[1] ?? 0),
      projectileRadius: (projectile?.radii ?? 0) / 1000,
      arc: (projectile?.fallAcc ?? 0) / 1000,
    };
  }

  function towerAbility({ type, level, gem }) {
    const tier = Number(gem?.slice(-1)) || 0;
    if (type === 'xiangqianta') return tier ? level * (8 + 2 * tier) / 5 : 0;
    return level * (10 + tier) / 10;
  }

  function availableGems(stock) {
    return Object.keys(gemColors).map((color) => {
      for (let tier = 5; tier >= 1; tier--) {
        const gem = color + tier;
        if (stock[gem] > 0) return gem;
      }
      return '';
    }).filter(Boolean);
  }

  function prepare(board, route = findRoutes(board)) {
    const routes = Array.isArray(route) ? { ground: [route], air: [manualRoute(board, true)] } : route;
    const cells = Object.entries(board.cells);
    const auras = cells.filter(([, cell]) => supports[cell.type]?.kind)
      .map(([key, cell]) => ({ spot: position(key), support: supports[cell.type] }));
    const towerCells = cells.filter(([, cell]) => Object.hasOwn(towers, cell.type));
    const inactiveTowers = towerCells.filter(([, cell]) => cell.type === 'xiangqianta' && !cell.gem)
      .map(([key]) => {
        const [x, y] = position(key);
        return { key, x, y, ability: 0 };
      });
    const roster = towerCells.filter(([, cell]) => cell.type !== 'xiangqianta' || cell.gem)
      .sort(([first], [second]) => {
        const [ax, ay] = position(first);
        const [bx, by] = position(second);
        return ay - by || ax - bx;
      })
      .map(([key, cell]) => {
        const { type, level, gem } = cell;
        const stat = towers[type];
        const [x, y] = position(key);
        const modelTier = Math.min(6, Math.trunc(level / stat.lev_max * 5) + 2);
        const heightScale = modelTier === 4 ? 1.2 : modelTier >= 5 ? 1.4 : 1;
        const cannon = type === 'paota';
        const guided = type === 'sandanta';
        const piercing = Boolean(stat.pierceHits);
        const aura = { damage: 1, rate: 1, range: 1 };
        for (const { spot, support } of auras) {
          if (inAura(support, ...spot, x, y)) {
            aura[support.kind] = Math.max(aura[support.kind], support.multiplier);
          }
        }
        const effect = gemEffects(type, level, gem, terrainAt(board, x, y));
        const range = piercing ? Math.floor(stat.range * aura.range) : Math.ceil(stat.range * aura.range * effect.rangeRate);
        const shift = gemSkills[gem]?.[type];
        const change = shift?.ChangeDam;
        const baseDamage = poly(stat.damage, level);
        const damage = change
          ? Math.round((change[2] + change[3] * level + change[4] * level ** 2) * (1 + change[1] * shift.level)
            + change[0] * shift.level)
          : Math.round(baseDamage);
        // BuildingData rounds the configured rate*10. Tower.rate applies
        // ChangeRate (optionally replacing base), rounds, then ceils wall aura.
        const baseRate = Math.round(stat.rate * 10);
        const changeRate = shift?.ChangeRate;
        const gemRate = changeRate
          ? Math.round((changeRate[2] || baseRate) * effect.rateMultiplier) : baseRate;
        const rate = Math.ceil(gemRate * aura.rate);
        return {
          key, x, y, cannon, guided, magic: type === 'xiangqianta', range: range / 1000,
          ability: towerAbility(cell),
          lanes: piercing ? piercingLanes(board, x, y, -range) : null,
          pierceRadius: stat.pierceRadius, pierceHits: stat.pierceHits,
          damage: Math.ceil(damage * aura.damage),
          height: stat.bHeight * heightScale / 1000,
          ...effect,
          cooldownRate: rate, cooldown: Math.ceil(2500 / rate), speed: stat.bSpeed / 1000,
        };
      });
    return { routes, roster, inactiveTowers, terrain: board.terrain, board };
  }

  function pathFromPoint(board, layer, x, y) {
    const spots = [];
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

  // Each battle owns its graphs, portal counters and shared ground/air costs.
  function dynamicPaths(board, onEvent, seed) {
    const node = isCommonJS;
    const { bestExit } = node ? require('./flash-astar.js') : globalThis.FlashAStar;
    const Ledger = node ? require('./path-reservations.js').PathReservations : globalThis.PathReservations;
    const geometry = node ? require('./flash-airborne-geometry.js') : globalThis.FlashAirborneGeometry;
    const landmarks = board.terrain ? terrainLandmarks(board) : undefined;
    const floor = routeGraph(board, routeLayer(board, false, landmarks), Boolean(board.terrain));
    const air = routeGraph(board, routeLayer(board, true, landmarks), Boolean(board.terrain));
    const ledger = new Ledger(Array.from({ length: board.width * board.height },
      (_, i) => cellKey(i % board.width, Math.floor(i / board.width))));
    const mapPortalRule = maps[board.scenario?.map]?.teleportRule ?? 0;
    let portalRule = mapPortalRule;
    const portals = new Map();
    // BaseUnit.subPosX/Y are AS3 int fields. Preserve exact n/1000 round trips.
    const toSub = v => {
      const n = Math.round(v * 1000);
      return v === n / 1000 ? n : Math.trunc(v * 1000);
    };
    const grid = (x, y) => cellKey(Math.round(x), Math.round(y));
    const motionScale = board.terrain ? 1000 : 1;
    function gapTo(wolf, x, y) {
      if (!board.terrain) return distance(wolf.x, wolf.y, x, y);
      const dx = toSub(x) - wolf.subX, dy = toSub(y) - wolf.subY;
      return Math.sqrt(dx*dx + dy*dy);
    }
    const atExit = wolf => gapTo(wolf, ...wolf.route.at(-1)) < .2 * motionScale;

    // Flash Teleport.nextEndPos picks an actual destination. getEndPos(false)
    // is a separate, lazy cached lookup used by OptimizeAStar.getArounds.
    function nextPortalExit(portal, advance, rule = portalRule) {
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

    function searchPortalExit(portal, rule = portalRule) {
      return portal.cached ??= nextPortalExit(portal, false, rule);
    }

    function search(graph, start, costMap, rule = portalRule) {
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
          ? [searchPortalExit(portals.get(key), rule)] : edges.get(key) : undefined });
    }

    if (landmarks?.portals.size) {
      for (const key of floor.edges.keys()) {
        const tile = terrainAt(board, ...position(key));
        if (!landmarks.portals.has(tile)) continue;
        const ends = [...floor.edges.keys()].filter(k => terrainAt(board, ...position(k)) === tile + 1);
        const portal = { ends, count: 0, cached: null };
        portals.set(key, portal);
      }
    }

    function clear(wolf, frame, reason) {
      const count = ledger.clear(wolf);
      wolf.speed = wolf.speedSub = 0;
      wolf.shift = null;
      if (count) onEvent?.({ type: 'path-clear', frame, wolf: wolf.index, reason, count });
    }

    function setSubPosition(wolf, x, y) {
      wolf.subX = Math.trunc(x); wolf.subY = Math.trunc(y);
      wolf.x = wolf.subX / 1000; wolf.y = wolf.subY / 1000;
      wolf.invincible = terrainAt(board, Math.round(wolf.x), Math.round(wolf.y)) === 21;
    }

    function setPosition(wolf, x, y) {
      if (board.terrain) return setSubPosition(wolf, toSub(x), toSub(y));
      wolf.x = x;
      wolf.y = y;
      wolf.invincible = terrainAt(board, Math.round(x), Math.round(y)) === 21;
    }

    // The original samples terrain before checking structures or reachability.
    function airbornePoint(wolf, random, frame) {
      const [, minimum, maximum] = wolf.data.airborne;
      const graph = wolf.flying ? air : floor;
      const exits = floor.exits.map(position);
      const ring = geometry.chooseRing({ width: board.width, height: board.height, exits, minimum, maximum,
        isEffective: (x,y) => !board.terrain || terrainTypes[terrainAt(board,x,y)]?.isBlackHole === false, random });
      if (ring) {
        const raw = geometry.perturb(ring, random);
        const landing = geometry.nearestLanding(raw, (x,y) => x >= 0 && y >= 0
          && x < board.width && y < board.height && floor.edges.has(cellKey(x,y)),
          (x,y) => portals.has(cellKey(x,y)));
        if (landing && search(graph, cellKey(...landing.grid), ledger.snapshot()))
          return { point: board.terrain ? landing.sub.map(v=>toSub(v)/1000) : landing.sub, method: 'ring', ring, raw, grid: landing.grid };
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
          return { point: board.terrain ? point.map(v=>toSub(v)/1000) : point, method: 'path-fallback', ring, grid: position(key), index };
        }
      }
      // No evidenced valid fallback: keep an explicitly blocked unit, not
      // a fabricated normal entrance route or a premature leak.
      return { method: 'unresolved', ring };
    }

    function plan(wolf, frame, reason, point, forceBlocked = false, preservePoint = false) {
      const graph = wolf.flying ? air : floor;
      const { charm } = wolf.data;
      const entry = reason === 'spawn' && !point;
      let [x, y] = point ?? (entry ? position(graph.entrances[wolf.entrance]) : [wolf.x, wolf.y]);
      if (board.terrain) [x,y] = [toSub(x)/1000,toSub(y)/1000];
      let current = grid(x, y);
      wolf.speed = wolf.speedSub = wolf.pathStep = 0;
      wolf.returning = false;
      // Manual boards have extra approach/departure segments outside the grid.
      const prefix = [];
      if (!board.terrain && (entry || !graph.edges.has(current) && !point)) {
        if (!entry && wolf.nextIndex > wolf.exitIndex) return;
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
    function step(wolf, x, y, amount, fromX = wolf.subX, fromY = wolf.subY) {
      if (board.terrain) {
        const dx=toSub(x)-fromX, dy=toSub(y)-fromY;
        let sx, sy, dir;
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

    function consume(wolf, frame) {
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
    function convey(wolf, frame) {
      if (wolf.flying || wolf.nextIndex >= wolf.route.length) return;
      const tile = terrainAt(board, Math.round(wolf.x), Math.round(wolf.y));
      const direction = conveyerDirections[tile];
      if (!direction) return;
      const [dx,dy] = direction, [nx,ny] = wolf.route[wolf.nextIndex];
      const gap = dx ? (toSub(nx)-wolf.subX)*dx : (toSub(ny)-wolf.subY)*dy;
      const amount = Math.round(conveyerStep*1000);
      if (!(gap > 0 && gap < amount)) return;
      const x = wolf.x, y = wolf.y, key = cellKey(nx,ny);
      consume(wolf, frame);
      setSubPosition(wolf,wolf.subX+dx*amount,wolf.subY+dy*amount);
      onEvent?.({type:'conveyer',frame,wolf:wolf.index,tile,key,from:[x,y],to:[wolf.x,wolf.y]});
    }

    function prependRoute(wolf,key,charged) {
      if (charged) ledger.prependCharged(wolf,key,wolf.data.charm);
      else ledger.prependReached(wolf,key,wolf.data.charm);
      wolf.route.splice(wolf.nextIndex,0,position(key));
      wolf.exitIndex++;
      wolf.finish++;
    }

    function relocatePortal(wolf, frame, destination) {
      const previous = grid(wolf.x,wolf.y);
      setPosition(wolf, ...position(destination));
      if (mapPortalRule !== 0) {
        // Monster.teleport tests GameMapData's rule, not the mutable A* rule.
        // Push the old position, charge/prepend the actual exit to anchor
        // findPath, then charge/prepend it again before the caller shifts.
        wolf.reached.push(previous);
        ledger.prependCharged(wolf,destination,wolf.data.charm);
        const count=ledger.remaining(wolf).length;
        onEvent?.({type:'path-clear',frame,wolf:wolf.index,reason:'teleport',count});
        plan(wolf,frame,'teleport');
        if (!wolf.blocked) prependRoute(wolf,destination,true);
      }
    }

    function teleport(wolf, frame, portal) {
      relocatePortal(wolf,frame,nextPortalExit(portal,true));
      // DEFAULT: the head is still the entrance, not the exit.
      // Non-DEFAULT: the head is the newly prepended actual exit.
      if (!wolf.blocked) consume(wolf,frame);
    }

    // A path-local progress index resets during replanning. Count newly
    // visited forward positions instead, at 10 sub-grid units per bin.
    // The finite spatial coverage cannot grow merely by retracing old ground.
    // Quantization affects the stall heuristic only, not movement or collision.
    function forward(wolf, frame, amount, blink = false) {
      const x = wolf.x, y = wolf.y;
      const arrived = advance(wolf, frame, board.terrain ? (blink ? amount*1000 : wolf.speedSub) : amount, blink);
      if (!wolf.cloneOf && (wolf.x !== x || wolf.y !== y)) {
        const seen = wolf.forwardPositions ??= new Set();
        seen.add(Math.round(x * 100) + ':' + Math.round(y * 100));
        seen.add(Math.round(wolf.x * 100) + ':' + Math.round(wolf.y * 100));
      }
      return arrived;
    }

    function advance(wolf, frame, amount, blink) {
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

    function retreat(wolf, frame) {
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

    function retreatReached(wolf, frame) {
      wolf.returning = true;
      let amount = wolf.speedSub;
      // returnMove checks reverse teleport before the history-pop loop.
      const last = wolf.reached.at(-1), previous = wolf.reached.at(-2);
      if (last && previous && grid(wolf.x,wolf.y)===last && portals.get(previous)?.ends.includes(last)
          && gapTo(wolf,...position(last)) < amount) {
        relocatePortal(wolf,frame,previous);
        const popped=wolf.reached.pop();
        if (!wolf.blocked) {
          prependRoute(wolf,popped,false);
          onEvent?.({type:'path-rewind',frame,wolf:wolf.index,key:popped});
        }
        return;
      }
      // Monster.returnMove computes crossed points in local coordinates.
      // If history runs out, giveWay/startMove returns before writing subPos.
      let fromX = wolf.subX, fromY = wolf.subY;
      while (wolf.reached.length) {
        const key = wolf.reached.at(-1), [x,y] = position(key);
        const dx = toSub(x)-fromX, dy = toSub(y)-fromY;
        const gap = Math.sqrt(dx*dx+dy*dy);
        if (gap >= amount) {
          step(wolf,x,y,amount,fromX,fromY);
          return;
        }
        amount -= gap;
        fromX = toSub(x); fromY = toSub(y);
        wolf.reached.pop();
        // popReachedPathPoint re-inserts the reached node without charging charm.
        prependRoute(wolf,key,false);
        onEvent?.({type:'path-rewind',frame,wolf:wolf.index,key});
      }
      wolf.frightenedUntil = frame;
      restart(wolf,frame,'fear');
    }

    function restart(wolf, frame, reason) {
      clear(wolf, frame, reason);
      plan(wolf, frame, reason);
    }

    function nearestGround(wolf) {
      return geometry.nearestLanding([wolf.x,wolf.y],
        (x,y)=>floor.edges.has(cellKey(x,y)) && x>=0 && y>=0 && x<board.width && y<board.height,
        (x,y)=>portals.has(cellKey(x,y)));
    }

    function addShift(wolf, dx, dy, frames, reason) {
      const shift = wolf.shift ??= {dx:0,dy:0,frames:0,reason};
      shift.dx += dx;
      shift.dy += dy;
      shift.frames = Math.max(shift.frames,frames);
    }

    function jostle(wolf, frame, restartMovement = false) {
      const nearest = nearestGround(wolf);
      if (!nearest) return false;
      const dx=board.terrain ? toSub(nearest.sub[0])-wolf.subX : nearest.sub[0]-wolf.x;
      const dy=board.terrain ? toSub(nearest.sub[1])-wolf.subY : nearest.sub[1]-wolf.y;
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

    function offsetSub(wolf, dx, dy, origin = [wolf.subX,wolf.subY]) {
      for (let scale=1;scale>=.25;scale/=2) {
        const x=Math.max(0,Math.min((board.width-1)*1000,origin[0]+dx*scale));
        const y=Math.max(0,Math.min((board.height-1)*1000,origin[1]+dy*scale));
        const key=grid(Math.trunc(x)/1000,Math.trunc(y)/1000);
        if (!portals.has(key) && !floor.exits.includes(key) && (wolf.bottom>0 || floor.edges.has(key))) return [x,y];
      }
      return null;
    }

    function offset(wolf, dx, dy, origin = [wolf.x, wolf.y]) {
      if (board.terrain) return offsetSub(wolf,dx*1000,dy*1000,origin.map(toSub))?.map(v=>Math.trunc(v)/1000) ?? null;
      for (let scale = 1; scale >= .25; scale /= 2) {
        const x = Math.max(0, Math.min(board.width - 1, origin[0] + dx * scale));
        const y = Math.max(0, Math.min(board.height - 1, origin[1] + dy * scale));
        const key = grid(x, y);
        if (!portals.has(key) && !floor.exits.includes(key) && (wolf.bottom > 0 || floor.edges.has(key))) return [x, y];
      }
      return null;
    }

    function knockback(wolf, angle, amount) {
      const target = board.terrain
        ? offsetSub(wolf,Math.cos(angle)*amount*1000,Math.sin(angle)*amount*1000)
        : offset(wolf,Math.cos(angle)*amount,Math.sin(angle)*amount);
      if (!target) return false;
      addShift(wolf,target[0]-(board.terrain?wolf.subX:wolf.x),target[1]-(board.terrain?wolf.subY:wolf.y),toFrames(.2),'knockback');
      return true;
    }

    function displace(wolf, frame) {
      const shift = wolf.shift;
      const dx = shift.dx / shift.frames, dy = shift.dy / shift.frames;
      const key = grid(wolf.x, wolf.y);
      const check = floor.edges.has(key) && !portals.has(key) && !floor.exits.includes(key);
      // Position.gridToVector takes int coordinates. The direct branch on
      // blocked cells instead applies the untruncated displacement.
      let next;
      if (board.terrain) {
        const ix=Math.trunc(dx),iy=Math.trunc(dy),angle=Math.atan2(iy,ix),len=Math.sqrt(ix*ix+iy*iy);
        next=check ? offsetSub(wolf,Math.cos(angle)*len,Math.sin(angle)*len) : [wolf.subX+dx,wolf.subY+dy];
        if (next) setSubPosition(wolf,...next);
      } else {
        next=check ? offset(wolf,Math.trunc(dx*1000)/1000,Math.trunc(dy*1000)/1000) : [wolf.x+dx,wolf.y+dy];
        if (next) setPosition(wolf,...next);
      }
      shift.dx -= dx;
      shift.dy -= dy;
      if (!next || --shift.frames === 0) restart(wolf, frame, shift.reason);
    }

    function finish(frame) {
      ledger.assertSettled();
      const residual = ledger.snapshot();
      if (residual.size) onEvent?.({type:'path-cost-residual',frame,costs:Object.fromEntries(residual)});
    }
    return { plan, clear, forward, retreat, restart, offset, knockback, displace, finish, airbornePoint, jostle, atExit };
  }

  function landingCells(board, minimum, maximum) {
    const { edges, exits } = groundGraph(board);
    const incoming = new Map([...edges.keys()].map((key) => [key, []]));
    for (const [key, neighbors] of edges) {
      for (const neighbor of neighbors) incoming.get(neighbor).push(key);
    }
    const steps = new Map(exits.map((key) => [key, 0]));
    const queue = [...exits];
    let bestGap = Infinity;
    const choices = [];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      const distance = steps.get(key);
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

  function* battleFrames(plan, order, config, interactive) {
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
    const level = Math.sqrt(baseLevel + score * scoreScale);
    const activeTowers = roster.map((tower) => {
      const rate = tower.cooldownRate ?? 1;
      // Preserve the explicit frame override used by controlled diagnostic
      // fixtures, not by prepared production towers.
      const cooldownBudget = tower.cooldownRate !== undefined && tower.cooldown === Math.ceil(2500 / rate)
        ? 2500 : Math.max(0, Math.round(tower.cooldown * rate));
      return { ...tower, cooldownRate: rate, cooldownBudget, cooldownLeft: 0,
        ready: phase, target: null, extraShots: 0, cloudUntil: 0, slowf: null };
    });
    const cloudTargets = inactiveTowers?.length
      ? activeTowers.concat(inactiveTowers.map((tower) => ({ ...tower, cloudUntil: 0 }))) : activeTowers;
    const minimumAbility = cloudTargets.reduce((total, tower) => total + tower.ability, 0) / (2 * Math.max(1, cloudTargets.length));
    const activeWolves = [];
    const dying = [];
    const bullets = [];
    let projectileId = 0;
    const piercingBullets = [];
    const slowest = Math.min(wolves.xiaohuil.speed, ...order.map((id) => wolves[id].speed)) / 1000;
    const longestRoute = Math.max(...routes.ground.concat(routes.air).map((route) => route?.length ?? 0));
    const control = roster.some((tower) => tower.frostPower || tower.stunChance || tower.knockbackChance);
    const hasCurse = roster.some((tower) => tower.cursePower);
    const hasPoison = roster.some((tower) => tower.poison);
    const hasThermal = roster.some((tower) => tower.firePower || tower.frostPower);
    let hasCasters = false;
    // Estimated travel time is a soft budget, not a game loss condition.
    // Keep the existing absolute safety bound, and extend only unresolved
    // battles near the soft limit. Legacy is a diagnostic comparison policy.
    if (!['adaptive', 'legacy'].includes(terminationPolicy)) throw new Error('无效的仿真终止策略。');
    const hardFrameLimit = 100000;
    const initialFrameLimit = Math.min(hardFrameLimit, Math.max(3300,
      Math.ceil(order.length * spawnInterval + (control ? 8 : 2) * longestRoute / slowest + 300)));
    const progressWindow = 1000;
    const idleWindowLimit = 3;
    let frameLimit = initialFrameLimit;
    let idleWindows = 0;
    let limitReason = terminationPolicy === 'legacy' ? 'legacy-estimate' : 'hard-cap';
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
    let groundLayer, airLayer;
    const auraWolves = [];

    function roll(chance) {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 4294967296 < chance;
    }

    function locate(wolf) {
      let segment = Math.floor(wolf.progress);
      let [x, y] = wolf.route[segment];
      let [nextX, nextY] = wolf.route[segment + 1];
      if ((segment > 0 || !wolf.approach) && Math.abs(nextX - x) + Math.abs(nextY - y) > 1) {
        wolf.progress = Math.min(segment + 1, wolf.finish - .001);
        segment = Math.floor(wolf.progress);
        [x, y] = wolf.route[segment];
        [nextX, nextY] = wolf.route[segment + 1];
      }
      const fraction = wolf.progress - segment;
      wolf.x = x + (nextX - x) * fraction;
      wolf.y = y + (nextY - y) * fraction;
      wolf.invincible = terrain?.[Math.round(wolf.y)]?.[Math.round(wolf.x)] === 21;
    }

    function spawn(id, entrance, progress, frame, summoned = false, child, initialBoss = false, queueIndex) {
      const data = wolves[id];
      const flying = data.movement === '飞行';
      let pointOnMap = child?.point;
      let route = paths ? null : child ? child.route : (flying ? routes.air : routes.ground)[entrance];
      const descending = Boolean(data.airborne && !child?.cloneOf);
      if (descending && !child && !paths) {
        const [, minimum, maximum] = data.airborne;
        const cache = plan.landings ??= new Map();
        const key = minimum + ':' + maximum;
        if (!cache.has(key)) cache.set(key, landingCells(board, minimum, maximum));
        const choices = cache.get(key);
        if (choices.length) {
          landingRandom = (Math.imul(landingRandom, 1664525) + 1013904223) >>> 0;
          const point = choices[Math.floor(landingRandom / 4294967296 * choices.length)];
          if (paths) pointOnMap = point;
          else {
            const layer = groundLayer ??= routeLayer(board, false, terrain ? terrainLandmarks(board) : undefined);
            route = shortestRoute(point, layer);
            if (!terrain) {
              for (let step = 1; step <= board.exit.length; step++) route.push(outside(board.exit, step));
            }
          }
        }
      }
      const bottom = child?.cloneOf?.bottom ?? (descending ? 2 : flying ? (data.flightHeight ?? 1100) / 1000 : 0);
      const descent = descending ? -data.airborne[0] : child?.cloneOf?.descent ?? 0;
      const airborne = flying || bottom > 0;
      const boss = child ? child.boss : initialBoss || (bossWave && !summoned && data.pop >= 100);
      const multiplier = child?.multiplier ?? (summoned ? .5 : waveHP * (bossWave ? (boss ? 1 : .8) : difficulty));
      const maxHP = child?.maxHP ?? Math.max(1, Math.floor(poly(data.hp_factor, level) * multiplier));
      const hp = child?.hp ?? maxHP;
      if (summoned) summonedCount++;
      if (!paths && (!route || route.length < 2)) {
        if (child?.cloneOf) return;
        leaks++;
        leakHP += hp;
        if (boss) bossLeaks++;
        onEvent?.({ frame, type: 'spawn', wolf: activeWolves.length, id, entrance, hp, maxHP, boss, multiplier,
          queueIndex, parent: child?.parent, summoned, airborne, routeLength: route?.length ?? 0 });
        onEvent?.({ frame, type: 'leak', wolf: activeWolves.length, hp, boss, reason: 'no-route' });
        activeWolves.push({ hp: 0 });
        return;
      }
      const wolf = {
        id, index: activeWolves.length, data, flying, airborne, descent, route, entrance, finish: route ? route.length - 1 - .2 : 0,
        progress, hp, maxHP, boss, multiplier, approach: child?.approach,
        speed: 0, speedSub: 0, velocity: data.speed / 1000,
        radius: data.width / 3000, height: data.height / 1000, poison: [], burn: 0,
        bottom, descentHeight: Math.round(bottom * 1000),
        stopped: 0, stunnedUntil: 0, silencedUntil: 0, curse: null,
        frightenedUntil: 0, nextCast: frame + 125 + castOffset, castAt: -1,
        invisibleUntil: 0, sprintUntil: 0, sprintRate: 1, tauntUntil: 0,
        events: child?.cloneOf ? undefined : data.events?.map((skill) => ({ skill, warmupTicks: 0, cooldownTicks: 0 })),
        casting: null, castStatusTime: 0, skillRandom: (combatSeed ^ Math.imul(activeWolves.length + 1, 0x9e3779b9)) >>> 0,
        revives: data.revive?.[0] ?? 0,
        cloneOf: child?.cloneOf, cloneUntil: child?.cloneUntil,
      };
      if (paths) {
        const landing = descending && !child ? paths.airbornePoint(wolf, nextLandingRandom, frame) : null;
        if (landing) {
          pointOnMap = landing.point;
          wolf.placementUnresolved = landing.method === 'unresolved';
          onEvent?.({ frame, type: 'airborne-placement', wolf: wolf.index, ...landing });
        }
        paths.plan(wolf, frame, 'spawn', pointOnMap, landing?.method === 'unresolved', child?.reincarnateJostle);
      } else {
        wolf.progress = Math.min(wolf.progress, wolf.finish - .05);
        locate(wolf);
      }
      hasCasters ||= data.summon || Boolean(wolf.events?.length);
      activeWolves.push(wolf);
      if (data.slowf) auraWolves.push(wolf);
      alive++;
      onEvent?.({ frame, type: 'spawn', wolf: wolf.index, id, entrance, hp, maxHP, x: wolf.x, y: wolf.y,
        airborne, bottom, boss, cloneOf: wolf.cloneOf?.index, parent: child?.parent, summoned,
        queueIndex, multiplier, progress: wolf.progress, finish: wolf.finish, route: wolf.route.map(point => [...point]) });
      if (paths && terrain && child?.reincarnateJostle && !paths.jostle(wolf,frame))
        takeDamage(wolf,wolf.hp,frame,undefined,'jostle');
      return wolf;
    }

    function spawnNear(wolf, ids, multiplier, frame, summoned, clone, reincarnate = false) {
      const origin = [wolf.x, wolf.y];
      const segment = clone && !paths ? Math.floor(wolf.progress) : 0;
      const [x,y] = clone && !paths ? wolf.route[segment] : [0,0];
      const [nx,ny] = clone && !paths ? wolf.route[segment+1] : [0,0];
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
        ? (airLayer ??= routeLayer(board, true, terrain ? terrainLandmarks(board) : undefined))
        : (groundLayer ??= routeLayer(board, false, terrain ? terrainLandmarks(board) : undefined))) : null;
      if (clone) onEvent?.({type:'mirror',frame,wolf:wolf.index,body,count,origin:[...origin],direction:[dx,dy]});
      for (let index = 0; index < count; index++) {
        const id = ids[index] ?? wolf.id;
        const offset = .75 * (paths && summoned ? (1 + Math.floor(index / 2)) * (index % 2 ? -1 : 1)
          : index - (count - 1) / 2);
        let child;
        if (paths) {
          const point = paths.offset(wolf, dx * offset, dy * offset, origin) ?? origin;
          if (index === body) {
            paths.plan(wolf, frame, 'mirror', point);
            continue;
          }
          child = { point, progress: 0,
            reincarnateJostle: Boolean(reincarnate && wolf.flying && wolves[id].movement !== '飞行') };
        } else if (clone) {
          // Static mode uses its own route representation. Retry shorter
          // offsets at blocked cells/teleports/exits, then the saved origin.
          let point = origin;
          for (let scale=1;scale>=.25;scale/=2) {
            const px=Math.max(0,Math.min(board.width-1,origin[0]+dx*offset*scale));
            const py=Math.max(0,Math.min(board.height-1,origin[1]+dy*offset*scale));
            const gx=Math.round(px),gy=Math.round(py),tile=terrainAt(board,gx,gy);
            if (!mirrorLayer.exits.has(cellKey(gx,gy)) && ![41,42,43,44,45,46].includes(tile)
                && mirrorLayer.isOpen(gx,gy)) { point=[px,py]; break; }
          }
          child = pathFromPoint(board,mirrorLayer,...point);
          if (index === body) {
            if (child.route?.length >= 2) {
              wolf.route=child.route;
              wolf.finish=child.route.length-1-.2;
              wolf.progress=Math.min(child.progress,wolf.finish-.05);
              wolf.approach=child.approach;
              locate(wolf);
            }
            continue;
          }
        } else {
          const segment = Math.floor(wolf.progress);
          const [x, y] = wolf.route[segment];
          const [nextX, nextY] = wolf.route[segment + 1];
          const step = distance(x, y, nextX, nextY) || 1;
          const layer = wolves[id].movement === '飞行'
            ? (airLayer ??= routeLayer(board, true, terrain ? terrainLandmarks(board) : undefined))
            : (groundLayer ??= routeLayer(board, false, terrain ? terrainLandmarks(board) : undefined));
          child = pathFromPoint(board, layer, wolf.x - (nextY - y) / step * offset, wolf.y + (nextX - x) / step * offset);
        }
        const spawned = spawn(id, wolf.entrance, child.progress, frame, summoned,
          { ...child, ...clone, multiplier, parent: wolf.index, boss: !clone && !summoned && wolf.boss && index === 0 });
        if (clone && spawned) {
          spawned.awayAim = true;
          (wolf.clones ??= []).push(spawned);
        }
      }
    }

    function interrupt(wolf, frame) {
      if (wolf.casting) onEvent?.({ frame, type: 'interrupt', wolf: wolf.index, skill: wolf.casting.skill.kind });
      wolf.casting = null;
      wolf.castStatusTime = 0;
      wolf.castAt = -1;
      wolf.stopped = 0;
    }

    function defeat(wolf, frame) {
      alive--;
      defeated++;
      minMargin = Math.min(minMargin, wolf.finish - wolf.progress);
      onEvent?.({ frame, type: 'defeat', wolf: wolf.index, id: wolf.id, boss: wolf.boss, progress: wolf.progress, finish: wolf.finish });
    }

    function discardClone(wolf, frame) {
      paths?.clear(wolf, frame, 'clone-end');
      wolf.hp = 0;
      alive--;
      onEvent?.({ frame, type: 'clone-end', wolf: wolf.index });
    }

    function clearDependents(wolf, frame) {
      wolf.linkGeneration = (wolf.linkGeneration ?? 0) + 1;
      for (const clone of wolf.clones ?? []) if (clone.hp > 0) discardClone(clone, frame);
    }

    function die(wolf, frame) {
      if (wolf.cloneOf) {
        discardClone(wolf, frame);
        return;
      }
      paths?.clear(wolf, frame, 'death');
      clearDependents(wolf, frame);
      const { burst, reborn, revive } = wolf.data;
      if (!burst && !reborn && !wolf.revives) {
        defeat(wolf, frame);
        return;
      }
      wolf.awaitingRevive = Boolean(revive && wolf.revives && !reborn);
      dying.push({ wolf, burstAt: burst ? statusFrame(frame, .5) : Infinity,
        rebornAt: reborn ? statusFrame(frame, 5) : Infinity,
        reviveAt: revive && wolf.revives ? statusFrame(frame, 8) : Infinity });
      onEvent?.({ frame, type: 'death', wolf: wolf.index, x: wolf.x, y: wolf.y });
    }

    function sealTower(tower, wolf, frame, duration) {
      tower.cloudUntil = Math.max(tower.cloudUntil, frame + toFrames(duration));
      // BaseUnit.addStatus(CLOUD) calls Tower.rest, which clears castEvent.
      tower.combo = null;
      onEvent?.({ frame, type: 'cloud', wolf: wolf.index, tower: tower.key, until: tower.cloudUntil });
    }

    function settleDeaths(frame) {
      for (let index = 0; index < dying.length;) {
        const state = dying[index];
        const { wolf, rebornAt, reviveAt } = state;
        if (frame === state.burstAt) {
          const [radius, duration] = wolf.data.burst;
          onEvent?.({ frame, type: 'burst', wolf: wolf.index });
          for (const tower of cloudTargets) {
            if (distance(wolf.x, wolf.y, tower.x, tower.y) <= radius / 1000) sealTower(tower, wolf, frame, duration);
          }
          state.burstAt = Infinity;
          if (rebornAt === Infinity && reviveAt === Infinity) {
            defeat(wolf, frame);
            dying.splice(index, 1);
            continue;
          }
        }
        if (frame === rebornAt) {
          onEvent?.({ frame, type: 'reborn', wolf: wolf.index });
          defeat(wolf, frame);
          spawnNear(wolf, wolf.data.reborn, wolf.multiplier, frame, false, undefined, true);
        } else if (frame === reviveAt) {
          wolf.revives--;
          wolf.awaitingRevive = false;
          wolf.hp = Math.max(1, Math.floor(wolf.maxHP * wolf.data.revive[1]));
          wolf.speed = wolf.speedSub = 0;
          wolf.poison.length = 0;
          wolf.burn = 0;
          wolf.curse = null;
          wolf.stopped = 0;
          wolf.stunnedUntil = wolf.silencedUntil = wolf.frightenedUntil = 0;
          wolf.castAt = -1;
          wolf.casting = null;
          wolf.castStatusTime = 0;
          wolf.invisibleUntil = wolf.sprintUntil = wolf.tauntUntil = 0;
          wolf.shields = wolf.soulLink = null;
          paths?.plan(wolf, frame, 'revive');
          onEvent?.({ frame, type: 'revive', wolf: wolf.index, hp: wolf.hp });
        } else {
          index++;
          continue;
        }
        dying.splice(index, 1);
      }
    }

    function shieldAt(wolf, frame) {
      let reduction = 0;
      for (const { until, rate } of wolf.shields ?? []) if (frame < until) reduction = Math.max(rate, reduction);
      return reduction;
    }

    function addShield(wolf, rate, until, frame) {
      wolf.shields = (wolf.shields ?? []).filter((shield) => shield.until > frame);
      wolf.shields.push({ rate, until });
    }

    // Wave.getMonsterList(..., int.MIN_VALUE, true): no height filter,
    // hidden wolves remain eligible, invincible wolves do not; strict
    // Monster.isInternally range using the target's integer body-edge distance.
    function inFriendlySkillRange(caster, target, range) {
      if (target.hp <= 0 || target.invincible) return false;
      const edge = Math.trunc(Math.trunc(distance(caster.x, caster.y, target.x, target.y) * 1000)
        - target.data.width / 3);
      return edge < range;
    }

    function liveLink(wolf, frame) {
      const link = wolf.soulLink;
      if (link && frame < link.until && link.caster.linkGeneration === link.generation) return link;
    }

    function takeDamage(wolf, hit, frame, tower, source) {
      wolf.hp -= hit;
      onEvent?.({ frame, type: 'damage', wolf: wolf.index, tower: tower?.key, source, damage: hit, hp: Math.max(0, wolf.hp),
        x: wolf.x, y: wolf.y, progress: wolf.progress, burn: wolf.burn });
      if (wolf.hp <= 0) die(wolf, frame);
    }

    // Flash BaseUnit.statusDecay applies resistance before converting to int.
    // Sub-unit ticks do not call Monster.injured. Keep the current terrain
    // immunity policy until status/terrain interactions are reconstructed.
    function periodicDamage(wolf, amount, susceptibility, frame, source) {
      const hit = Math.floor(amount * susceptibility);
      if (hit >= 1 && wolf.hp > 0 && !wolf.invincible) takeDamage(wolf, hit, frame, undefined, source);
    }

    function attack(wolf, damage, frame, tower, multiplier = 1, source = 'direct', angle, groundAttack = false) {
      if (wolf.hp <= 0 || wolf.invincible || damage <= 0) return;
      if (tower?.lightning && wolf.data.isolation) return;
      multiplier *= tower ? (groundAttack ? tower.groundRate : (wolf.airborne ? tower.airRate : tower.groundRate)) : 1;
      if (tower?.flash) multiplier *= wolf.data.light ?? 1;
      if (multiplier <= 0) return;
      const critical = tower?.critChance && roll(tower.critChance * (wolf.data.crit ?? 1));
      // Flash Monster.defense starts at 1 and is modified by combat statuses.
      const defense = tower ? 1 / (1 - shieldAt(wolf, frame)) : 1;
      // Monster.hit truncates the base damage before applying the critical multiplier.
      const baseHit = Math.trunc(damage * multiplier / defense);
      let damageAfterCrit = critical ? Math.ceil(baseHit * (1 + tower.critBonus)) : baseHit;
      // Monster.hit applies STRSMOOTH after critical damage and before soul links.
      const smooth = tower && wolf.data.strsmooth;
      if (smooth && smooth[1] > 0) {
        const [rate, cap] = smooth;
        damageAfterCrit -= Math.min(Math.max(Math.floor(damageAfterCrit * rate), 1), cap);
      }
      const hit = damageAfterCrit;
      const link = tower && !tower.lightning && !tower.flash && liveLink(wolf, frame);
      // Monster.hit transfers first; each injured call independently clamps to one.
      const transferred = link ? Math.max(1, Math.floor(hit * link.ratio)) : 0;
      if (transferred && link.caster.hp > 0) takeDamage(link.caster, transferred, frame, tower, 'soul-link');
      if (wolf.hp > 0) takeDamage(wolf, Math.max(1, hit - transferred), frame, tower, source);
      if (wolf.hp <= 0) return;
      if (critical) multiplier *= tower.critEffect;
      if (tower?.firePower || tower?.frostPower) {
        wolf.burn += (tower.firePower - tower.frostPower) * multiplier;
        if (tower.frostPower && wolf.burn < -4) {
          const factor=Math.max(0,1-frostSlow(wolf));
          wolf.speed *= factor;
          wolf.speedSub *= factor;
        }
      }
      if (tower?.fearChance && roll(tower.fearChance)) {
        const duration = Math.round(tower.fearTime * (wolf.data.intimidate ?? 1));
        if (duration > 0) {
          wolf.frightenedUntil = Math.max(wolf.frightenedUntil, frame + duration);
          interrupt(wolf, frame);
        }
      }
      if (tower?.stunChance) {
        const susceptibility = wolf.data.vertigo ?? 1;
        const duration = Math.round(tower.stunTime * susceptibility);
        if (duration > 0 && roll(tower.stunChance * susceptibility * multiplier)) {
          wolf.stunnedUntil = Math.max(wolf.stunnedUntil, frame + duration);
          interrupt(wolf, frame);
        }
      }
      if (tower?.knockbackChance) {
        const susceptibility = wolf.data.beat ?? 1;
        if (roll(tower.knockbackChance * susceptibility * multiplier)) {
          const amount = tower.knockbackDistance * susceptibility * multiplier;
          if (!paths || !paths.knockback(wolf, angle ?? Math.atan2(wolf.y - tower.y, wolf.x - tower.x), amount)) {
            wolf.stunnedUntil = Math.max(wolf.stunnedUntil, frame + 5);
            interrupt(wolf, frame);
            if (!paths) {
              wolf.progress = Math.max(0, wolf.progress - amount);
              wolf.speed = wolf.speedSub = 0;
              locate(wolf);
            }
          }
        }
      }
      if (tower) {
        if (tower.cursePower && !wolf.curse) wolf.curse = { power: 0, damage: 0, until: frame + tower.curseTime };
        if (wolf.curse) {
          wolf.curse.power = Math.max(wolf.curse.power, tower.cursePower);
          wolf.curse.damage += wolf.curse.power;
        }
      }
      if (tower?.poison) {
        const amount = Math.round(damage * multiplier * tower.poison);
        const current = wolf.poison.find((effect) => effect.damage === amount);
        const until = Math.ceil((frame + tower.poisonTime) / statusInterval) * statusInterval;
        if (current) current.until = until;
        else wolf.poison.push({ damage: amount, until });
      }
    }

    function frostSlow(wolf) {
      // Keep the fourth root on the IEEE-754 square-root path. Fractional
      // exponentiation differed by one ULP between Node 22 and 24 and could
      // change movement, projectile contacts and the final leak outcome.
      return wolf.burn < -4 ? Math.sqrt(Math.sqrt(-wolf.burn)) * .03 * (wolf.data.frost ?? 1) : 0;
    }

    function blink(wolf, amount, frame) {
      if (wolf.blocked || wolf.returning) return;
      const start = wolf.progress;
      if (paths) {
        paths.forward(wolf, frame, amount, true);
        onEvent?.({ frame, type: 'blink', wolf: wolf.index, distance: wolf.progress - start, x: wolf.x, y: wolf.y });
        return;
      }
      let end = Math.min(start + amount, wolf.finish - .001);
      for (let index = Math.floor(start) + 1; terrain && index <= end; index++) {
        const [x, y] = wolf.route[index];
        if ([41, 43, 45].includes(terrain[y]?.[x])) {
          end = index - .001;
          break;
        }
      }
      wolf.progress = Math.max(start, end);
      locate(wolf);
      onEvent?.({ frame, type: 'blink', wolf: wolf.index, distance: wolf.progress - start, x: wolf.x, y: wolf.y });
    }

    function useSkill(wolf, skill, frame, cloudTarget) {
      const [first, second, third] = skill.params;
      onEvent?.({ frame, type: 'cast', wolf: wolf.index, skill: skill.kind });
      switch (skill.kind) {
        case 'invisible':
          wolf.invisibleUntil = frame + toFrames(skill.duration);
          break;
        case 'sprint':
          wolf.sprintUntil = frame + toFrames(skill.duration);
          wolf.sprintRate = 1 + first;
          break;
        case 'blink':
          blink(wolf, first / 1000, frame);
          break;
        case 'summon':
          spawnNear(wolf, Array(second).fill(first), third, frame, true);
          break;
        case 'divide': {
          wolf.poison.length = 0;
          wolf.burn = 0;
          wolf.curse = null;
          wolf.shields = wolf.soulLink = null;
          wolf.invisibleUntil = wolf.sprintUntil = wolf.tauntUntil = 0;
          wolf.speed = wolf.speedSub = 0;
          // Original clearAllMirror precedes construction even if the prior
          // generation is alive. Do not clear soul-link generation here.
          for (const copy of wolf.clones ?? []) if (copy.hp > 0) discardClone(copy, frame);
          wolf.clones = [];
          wolf.awayAim = true;
          spawnNear(wolf, Array(first).fill(wolf.id), wolf.multiplier, frame, false, {
            cloneOf: wolf, cloneUntil: frame + Math.trunc(skill.duration * 1000 / 40),
            maxHP: Math.max(1, Math.floor(wolf.maxHP * second)),
            hp: Math.max(1, Math.floor(wolf.hp * second)),
          });
          // Only aim at the split body is invalidated; unrelated targets stay locked.
          for (const tower of activeTowers) if (tower.focus === wolf) tower.focus = null;
          break;
        }
        case 'morph':
          paths?.clear(wolf, frame, 'morph');
          clearDependents(wolf, frame);
          wolf.hp = 0;
          alive--;
          spawnNear(wolf, [first], 1, frame, false);
          break;
        case 'taunt':
          wolf.tauntUntil = frame + toFrames(skill.duration);
          wolf.speed = wolf.speedSub = 0;
          addShield(wolf, second, wolf.tauntUntil, frame);
          for (const tower of activeTowers) {
            if (distance(wolf.x, wolf.y, tower.x, tower.y) <= first / 1000) tower.taunt = wolf;
          }
          break;
        case 'links': {
          const link = { caster: wolf, generation: wolf.linkGeneration, ratio: second,
            until: frame + toFrames(skill.duration * 5) };
          for (const target of activeWolves) {
            // The original excludes link-skill owners and already linked targets.
            if (target === wolf || !inFriendlySkillRange(wolf, target, first)
                || target.data.events?.some(skill => skill.kind === 'links') || liveLink(target, frame)) continue;
            target.soulLink = link;
            onEvent?.({ frame, type: 'link', wolf: target.index, caster: wolf.index, until: link.until });
          }
          break;
        }
        case 'massTreatment':
          for (const target of activeWolves) {
            if (!inFriendlySkillRange(wolf, target, first) || target.hp >= target.maxHP) continue;
            // Monster.cure receives an int and enforces a minimum of one.
            const recovery = Math.min(target.maxHP - target.hp, Math.max(1, Math.trunc(target.maxHP * second)));
            if (recovery <= 0) continue;
            target.hp += recovery;
            onEvent?.({ frame, type: 'heal', wolf: target.index, caster: wolf.index, recovery, hp: target.hp });
          }
          break;
        case 'cloud':
          if (cloudTarget) sealTower(cloudTarget, wolf, frame, second);
          break;
        case 'shield': {
          let selected;
          if (first > 0) for (const target of activeWolves) {
            if (!inFriendlySkillRange(wolf, target, first)
                || target.shields?.some(shield => shield.until > frame)) continue;
            if (!selected || target.hp / target.maxHP < selected.hp / selected.maxHP) selected = target;
          }
          selected ??= wolf;
          addShield(selected, third, frame + toFrames(second), frame);
          break;
        }
      }
    }

    // Monster.eventSkill selects a cloud target before checkEvent. Tower.distance
    // truncates center distance in sub-grid units, then subtracts half its width (350).
    // Preserve the model's tower enumeration and ability calculation for now.
    function selectCloudTarget(wolf, skill, frame) {
      let closest = skill.params[0];
      let selected;
      for (const tower of cloudTargets) {
        if (frame < tower.cloudUntil || tower.ability < minimumAbility) continue;
        const range = Math.trunc(Math.trunc(distance(wolf.x, wolf.y, tower.x, tower.y) * 1000) - 350);
        if (range > closest || (selected && range === closest)) continue;
        closest = range;
        selected = tower;
      }
      return selected;
    }

    // MonsterEventSkill.warmupAndCooldown: increment/decrement and return
    // false on the same tick, even when the counter reaches its threshold.
    // Warmup is compared to a Number; cooldown is stored in an AS3 int.
    function advanceSkillClock(state) {
      if (state.warmupTicks < state.skill.warmup * 5) {
        state.warmupTicks++;
        return false;
      }
      if (state.cooldownTicks > 0) {
        state.cooldownTicks--;
        return false;
      }
      return true;
    }

    function updateSkills(wolf, frame, blocked = false) {
      if (!wolf.events) return;
      // Original eventSkill walks the skill dictionary, ticking each entry
      // even while casting/stunned/silenced. Keep the model's array order and
      // seeded RNG; exact dictionary enumeration and target gates are pending.
      for (const state of wolf.events) {
        const { skill } = state;
        const castBlocked = blocked || wolf.hp <= 0 || wolf.casting || wolf.castStatusTime > 0;
        // Monster.eventSkill bypasses checkEvent entirely for a blink without
        // a nonempty Path. General cast blocking still advances its clock.
        if (!castBlocked && skill.kind === 'blink'
            && (wolf.blocked || (paths && wolf.nextIndex >= wolf.route.length))) continue;
        const ready = advanceSkillClock(state);
        if (!ready || castBlocked) continue;
        const cloudTarget = skill.kind === 'cloud' ? selectCloudTarget(wolf, skill, frame) : undefined;
        if (skill.kind === 'cloud' && !cloudTarget) continue;
        // Monster.hpType compares Number ratios against BloodSlot thresholds.
        const ratio = wolf.hp / wolf.maxHP;
        const health = ratio === 1 ? 4 : ratio > 2 / 3 ? 3 : ratio > 1 / 3 ? 2 : 1;
        if (!skill.health.includes(health)) continue;
        wolf.skillRandom = (Math.imul(wolf.skillRandom, 1664525) + 1013904223) >>> 0;
        if (wolf.skillRandom / 4294967296 > skill.chance) continue;
        state.cooldownTicks = Math.trunc(skill.cooldown * 5);
        if (['summon', 'cloud', 'massTreatment', 'shield', 'morph'].includes(skill.kind)) {
          // Monster.startCast stores duration * .9 in logical frames.
          // stepMove first checks the remaining count, then decrements it.
          const end = frame + Math.ceil(skill.duration * .9 * 1000 / 40) + 1;
          wolf.casting = { skill, end, cloudTarget };
          wolf.castStatusTime = skill.duration;
          onEvent?.({ frame, type: 'cast-start', wolf: wolf.index, skill: skill.kind, end,
            ...(cloudTarget ? { tower: cloudTarget.key } : {}) });
        } else useSkill(wolf, skill, frame);
      }
    }

    function settleWolfStatuses(wolf, frame, poisonTick, thermalTick) {
      if (wolf.hp <= 0) return;
      if (wolf.curse?.until <= frame) {
        const { damage } = wolf.curse;
        wolf.curse = null;
        attack(wolf, damage, frame, undefined, 1, 'curse');
        for (const other of activeWolves) {
          if (other.hp <= 0 || other.invincible || wolf.airborne !== other.airborne
              || distance(wolf.x, wolf.y, other.x, other.y) > 1) continue;
          const duration = Math.round(50 * (other.data.silence ?? 1));
          if (duration <= 0) continue;
          other.silencedUntil = Math.max(other.silencedUntil, frame + duration);
          interrupt(other, frame);
        }
        if (wolf.hp <= 0) return;
      }
      if (poisonTick && wolf.poison.length) {
        wolf.poison = wolf.poison.filter((effect) => effect.until > frame);
        if (wolf.poison.length) {
          const amount = Math.max(...wolf.poison.map((effect) => effect.damage));
          periodicDamage(wolf, amount, wolf.data.poison, frame, 'poison');
        }
      }
      if (wolf.hp <= 0) return;
      if (thermalTick && Math.abs(wolf.burn) > 4) {
        if (wolf.burn > 0) periodicDamage(wolf, Math.sqrt(wolf.burn), wolf.data.fire, frame, 'burn');
        wolf.burn *= .5;
      }
      // A cast callback may already have fired; STATUS_CAST independently
      // holds movement until the subsequent 200 ms decay ticks release it.
      if (frame % statusInterval === 0 && wolf.castStatusTime > 0) {
        wolf.castStatusTime = Math.max(0, wolf.castStatusTime - statusTime);
      }
    }

    function canCast(wolf, frame) {
      return frame >= wolf.frightenedUntil && frame >= wolf.stunnedUntil && frame >= wolf.silencedUntil;
    }

    // The legacy small-wolf summon path is still separately calibrated.
    // Keep its absolute frame timers until its original skill is reconstructed.
    function legacySummon(wolf, frame) {
      if (!wolf.data.summon || wolf.cloneOf || (wolf.descent && wolf.descentHeight > 0)) return;
      if (wolf.castAt === frame) {
        if (paths) {
          const [dx, dy] = wolf.direction ?? [1, 0];
          const point = paths.offset(wolf, dx * childAhead, dy * childAhead) ?? [wolf.x, wolf.y];
          spawn('xiaohuil', wolf.entrance, 0, frame, true, { point, parent: wolf.index, boss: false });
        } else spawn('xiaohuil', wolf.entrance, wolf.progress + childAhead, frame, true);
      }
      if (!canCast(wolf, frame)) return;
      if (frame >= wolf.nextCast) {
        wolf.castAt = frame + castTime;
        wolf.stopped = wolf.castAt + castStopExtra;
        wolf.nextCast = frame + castInterval;
      }
    }

    // Monster.startSlowf runs before ordinary movement and does not replace
    // an already applied tower status. Acquisition uses Monster.distance;
    // expiry uses Tower.distance and occurs after checkFire on status frames.
    function startSlowf(wolf, frame) {
      const [resist, range] = wolf.data.slowf;
      for (const tower of activeTowers) {
        if (tower.slowf !== null) continue;
        const edge = Math.trunc(Math.trunc(distance(wolf.x, wolf.y, tower.x, tower.y) * 1000) - wolf.data.width / 3);
        if (edge > range) continue;
        tower.slowf = 1 - resist;
        onEvent?.({ type: 'slowf-start', frame, tower: tower.key, wolf: wolf.index, factor: tower.slowf });
      }
    }

    function decaySlowf(tower, frame) {
      if (tower.slowf === null || frame % statusInterval !== 0) return;
      const retained = auraWolves.some(wolf => (wolf.hp > 0 || dying.some(state => state.wolf === wolf))
        && Math.trunc(Math.trunc(distance(wolf.x, wolf.y, tower.x, tower.y) * 1000) - 350) <= wolf.data.slowf[1]);
      if (retained) return;
      tower.slowf = null;
      onEvent?.({ type: 'slowf-end', frame, tower: tower.key });
    }

    function moveWolf(wolf, frame) {
      if (wolf.hp <= 0) return;
      if (wolf.cloneOf && frame >= wolf.cloneUntil) {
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
            if (!paths.jostle(wolf, frame, true)) {
              takeDamage(wolf,wolf.hp,frame,undefined,'jostle');
              return;
            }
          } else return;
        } else {
          if (paths && terrain && wolf.shift) paths.displace(wolf,frame);
          return;
        }
      }
      if (wolf.data.slowf) startSlowf(wolf, frame);
      if (paths && wolf.shift) return paths.displace(wolf, frame);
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
          else paths.restart(wolf, frame, 'fear');
        }
        if (wolf.blocked) return;
        if (!frightened && ++wolf.pathStep >= 2500) {
          paths.plan(wolf, frame, 'refind');
          if (wolf.blocked) return;
        }
        arrived = !frightened && paths.atExit(wolf);
      }
      if (!arrived) {
        const sprint = frame < wolf.sprintUntil ? wolf.sprintRate : 1;
        if (paths && terrain) {
          wolf.speedSub=Math.max(1,wolf.data.speed*Math.max(0,1-frostSlow(wolf))*sprint*.1+wolf.speedSub*.9);
          wolf.speed=wolf.speedSub/1000;
        } else wolf.speed = Math.max(.001, wolf.speed * .9 + wolf.velocity * Math.max(0, 1 - frostSlow(wolf)) * sprint * .1);
        if (frightened) return paths.retreat(wolf, frame);
        if (paths) arrived = paths.forward(wolf, frame, wolf.speed);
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

    function stepWolves(frame) {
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
        if (hasCurse || poisonTick || thermalTick || decayTick && wolf.castStatusTime > 0) {
          settleWolfStatuses(wolf, frame, poisonTick, thermalTick);
        }
        if (skillTick && !wolf.cloneOf && !(wolf.descent && wolf.descentHeight > 0)
            && (wolf.hp > 0 || wolf.awaitingRevive)) {
          updateSkills(wolf, frame, wolf.hp <= 0 || wolf.stopped > frame || !canCast(wolf, frame));
        }
      }
    }

    function fire(tower, wolf, spread = 0) {
      const length = distance(tower.x, tower.y, wolf.x, wolf.y);
      const angle = Math.atan2(wolf.y - tower.y, wolf.x - tower.x) + spread;
      // Bullet.sourceSubPos: steep trajectories start at the center.
      const offset = tower.arc < projectileFallThreshold ? 0 : tower.magic ? .175 : .35;
      const speed = tower.speed * Math.min(1, length / 2) * (1 + (tower.guide?.[1] ?? 0));
      const ticks = Math.max(.001, length / speed);
      // Tower.fire limits upward speed before initBullet offsets the origin.
      const vz = Math.min((wolf.bottom + wolf.height / 2 - tower.height - .5 * tower.arc * ticks * ticks) / ticks,
        -tower.arc * projectileGuideFrames);
      bullets.push({
        tower, wolf, x: tower.x + Math.cos(angle) * offset, y: tower.y + Math.sin(angle) * offset,
        z: tower.height, vz, active: true, id: traceProjectiles ? ++projectileId : undefined,
        angle, speed, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0,
      });
    }

    function strike(tower, target, frame) {
      let wolf = target;
      let multiplier = 1;
      attack(wolf, tower.damage, frame, tower);
      if (!tower.bounceCount) return;
      const hit = new Set([wolf]);
      for (let bounce = 0; bounce < tower.bounceCount; bounce++) {
        let nearest = 3;
        let next;
        for (const other of activeWolves) {
          if (other.hp <= 0 || other.invincible || other.data.isolation || frame < other.invisibleUntil || hit.has(other)) continue;
          const range = distance(wolf.x, wolf.y, other.x, other.y);
          if (range > nearest) continue;
          nearest = range;
          next = other;
        }
        if (!next) break;
        wolf = next;
        hit.add(wolf);
        multiplier *= tower.bounceRate;
        attack(wolf, tower.damage, frame, tower, multiplier);
      }
    }

    // ComboAttackSkill.DEFAULT_RATE=.08 s: secondToFrame -> int 2,
    // Tower.startCast rounds half to 1; checkFire decrements once, then calls.
    const comboInterval = 2;

    function afterOrdinaryShot(tower, target, frame) {
      tower.cooldownLeft = tower.cooldownBudget;
      if (!tower.flash && !tower.extraTargets && tower.comboChance && roll(tower.comboChance) && tower.comboShots > 0)
        tower.combo = { target, remaining: tower.comboShots, due: frame + comboInterval };
    }

    function fireCombo(tower, frame) {
      const combo = tower.combo;
      if (!combo || frame < combo.due) return;
      // Positive range uses the saved Monster. Negative range Tower.fire
      // calls getDir on the current tower.target, not on its argument.
      let fired = true;
      if (tower.lanes) fired = firePiercingShot(tower, tower.target, frame, true);
      else {
        onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: combo.target.index, combo: true });
        fire(tower, combo.target);
      }
      if (--combo.remaining > 0) combo.due = frame + comboInterval;
      else tower.combo = null;
      // Only a successful shot resets the counter; checkTowerFire subtracts
      // the integer rate (with slowf) on this same callback frame.
      if (fired) tower.cooldownLeft = tower.cooldownBudget;
    }

    function targetRange(tower, wolf, frame, retained = false) {
      if (retained && wolf.awayAim) return Infinity;
      if (wolf.hp <= 0 || wolf.invincible || !(wolf.airborne ? tower.airRate : tower.groundRate)
          || (!tower.flash && frame < wolf.invisibleUntil)
          || (tower.lightning && wolf.data.isolation)) return Infinity;
      // Monster.distance: integer sub-grid body-edge distance. New single
      // targets include the maximum; list queries and retained targets do not.
      const range = Math.trunc(Math.trunc(distance(wolf.x, wolf.y, tower.x, tower.y) * 1000) - wolf.data.width / 3);
      const maximum = Math.round(tower.range * 1000), minimum = Math.round(tower.minRange * 1000);
      const strictMax = retained || tower.flash || tower.extraTargets;
      if (strictMax ? range >= maximum : range > maximum) return Infinity;
      if (!tower.flash && (retained ? minimum !== 0 && range < minimum : range <= minimum)) return Infinity;
      return range;
    }

    // Wave.getNearestGridMonster compares rounded grid positions, not the
    // projectile radius. Directional radii stop at the first blocked cell.
    function piercingDirection(tower, wolf) {
      if (!wolf) return null;
      const x = Math.round(wolf.x) - Math.round(tower.x);
      const y = Math.round(wolf.y) - Math.round(tower.y);
      if ((!x && !y) || (x && y)) return null;
      return tower.lanes.find(lane => lane.dx === Math.sign(x) && lane.dy === Math.sign(y)) ?? null;
    }

    function piercingGridDistance(tower, wolf, frame, retained = false) {
      // Acquisition passes allowHide=true; the retained-target closure
      // passes false. Floor attack filters isFly, not descent height.
      if (!wolf || wolf.hp <= 0 || wolf.invincible || wolf.flying
          || !tower.groundRate || (retained && (frame < wolf.invisibleUntil || wolf.awayAim))) return Infinity;
      const x = Math.round(wolf.x) - Math.round(tower.x);
      const y = Math.round(wolf.y) - Math.round(tower.y);
      const gap = Math.abs(x) + Math.abs(y);
      if (!gap) return 0;
      const lane = piercingDirection(tower, wolf);
      // prepare stores all ranges /1000, including the original negative
      // grid-count range (bodongta -6 -> -.006).
      if (!lane || gap >= Math.round(Math.abs(tower.range) * 1000)) return Infinity;
      // Existing projectile lanes end half a grid before the first blocked
      // cell or range boundary. Acquisition excludes that cell; retained
      // isInternally/checkThrough checks only intervening cells.
      const limit = Math.floor(lane.length + .5);
      if (retained ? gap > limit : gap >= limit) return Infinity;
      return gap;
    }

    function canFocus(tower, wolf, frame) {
      if (tower.lanes) return Number.isFinite(piercingGridDistance(tower, wolf, frame, true));
      return !tower.flash && Number.isFinite(targetRange(tower, wolf, frame));
    }

    function focusWolf(index, frame) {
      const wolf = activeWolves[index];
      if (!wolf || wolf.hp <= 0) return 0;
      // Monster.mouseClick explicitly clears isAwayAim before allTowerAiming.
      wolf.awayAim = false;
      const focused = [];
      for (const tower of activeTowers) {
        if (!canFocus(tower, wolf, frame)) continue;
        tower.focus = wolf;
        focused.push(tower.key);
      }
      onEvent?.({ frame, type: 'focus', wolf: index, towers: focused });
      return focused.length;
    }

    function battleView(frame, focus) {
      const targets = activeWolves.filter((wolf) => wolf.hp > 0).map((wolf) => ({
        index: wolf.index, id: wolf.id, x: wolf.x, y: wolf.y, hp: wolf.hp, maxHP: wolf.maxHP,
        boss: wolf.boss, airborne: wolf.airborne, visible: frame >= wolf.invisibleUntil,
        remaining: wolf.finish - wolf.progress,
        focused: activeTowers.some((tower) => tower.focus === wolf),
      }));
      return { frame, targets, focus, spawned, defeated, leaks, bossLeaks };
    }

    function firePiercingShot(tower, target, frame, combo = false) {
      const aim = piercingDirection(tower, target);
      // Tower.getDir returns -1 for the same grid or diagonal grids.
      // Tower.fire exits before resetting the cooldown.
      if (!aim) return false;
      onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: target.index,
        ...(combo ? { combo: true } : {}), direction: [aim.dx, aim.dy] });
      // Negative-range Tower.fire bypasses initBullet/sourceSubPos; this projectile
      // follows the separately calibrated center-origin wave lifecycle.
      piercingBullets.push({ tower, wolf: target, dx: aim.dx, dy: aim.dy,
        x: tower.x, y: tower.y, z: tower.height, vz: 0, travelSub: 0,
        age: 0, active: true, id: traceProjectiles ? ++projectileId : undefined, hit: new Set() });
      return true;
    }

    function firePiercing(tower, frame) {
      if (!Number.isFinite(piercingGridDistance(tower, tower.target, frame, true))) {
        let nearest = Infinity;
        tower.target = null;
        for (const wolf of activeWolves) {
          const gap = piercingGridDistance(tower, wolf, frame);
          if (gap < nearest) {
            nearest = gap;
            tower.target = wolf;
          }
        }
      }
      if (tower.taunt && (tower.taunt.tauntUntil <= frame || !canFocus(tower, tower.taunt, frame))) tower.taunt = null;
      tower.target = tower.taunt ?? tower.focus ?? tower.target;
      if (!tower.target) return;
      const fired = firePiercingShot(tower, tower.target, frame);
      // checkFire rolls the combo after calling fire even if getDir returned
      // -1. Only a successful fire resets the ordinary cooldown.
      const cooldownLeft = tower.cooldownLeft;
      afterOrdinaryShot(tower, tower.target, frame);
      if (!fired) tower.cooldownLeft = cooldownLeft;
    }

    function checkTowerFire(tower, frame) {
        if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;
        if (frame < tower.cloudUntil) {
          // Tower.rest disables checkFire, including callback and subtraction.
          if (frame > 0 && frame - 1 < tower.ready) tower.ready++;
          return;
        }
        fireCombo(tower, frame);
        // AS3 int assignment truncates the remaining counter after subtraction,
        // not the rate first. An exhausted counter stays at zero while idle.
        tower.cooldownLeft = Math.max(0, Math.trunc(tower.cooldownLeft - tower.cooldownRate * (tower.slowf ?? 1)));
        if (frame < tower.ready || tower.cooldownLeft > 0) return;
        if (tower.lanes) {
          firePiercing(tower, frame);
          return;
        }
        let comboTarget;
        const targets = [];
        for (const wolf of activeWolves) {
          const range = targetRange(tower, wolf, frame);
          if (Number.isFinite(range)) targets.push({ wolf, range });
        }
        if (tower.flash) {
          if (!targets.length) return;
          onEvent?.({ frame, type: 'fire', tower: tower.key });
          for (const { wolf } of targets) attack(wolf, tower.damage, frame, tower);
        } else {
          targets.sort((a, b) => a.range - b.range);
          if (!tower.target || !Number.isFinite(targetRange(tower, tower.target, frame, true))) tower.target = targets[0]?.wolf ?? null;
          if (tower.taunt && (tower.taunt.tauntUntil <= frame || !targets.some(({ wolf }) => wolf === tower.taunt))) {
            tower.taunt = null;
          }
          const primary = tower.taunt ?? tower.focus ?? tower.target;
          if (!primary) return;
          onEvent?.({ frame, type: 'fire', tower: tower.key, wolf: primary.index });
          comboTarget = primary;
          if (tower.lightning) {
            strike(tower, primary, frame);
            if (tower.extraTargets) {
              for (const { wolf } of targets.filter(({ wolf }) => wolf !== primary).slice(0, tower.extraTargets)) {
                strike(tower, wolf, frame);
              }
            }
          } else {
            fire(tower, primary);
            if (tower.scatterShots) {
              for (let extra = 1; extra <= tower.scatterShots; extra++) {
                fire(tower, primary, extra * 2 * Math.PI / (1 + tower.scatterShots));
              }
            } else if (tower.extraTargets) {
              for (const { wolf } of targets.filter(({ wolf }) => wolf !== primary).slice(0, tower.extraTargets)) fire(tower, wolf);
            }
          }
        }
        afterOrdinaryShot(tower, comboTarget, frame);
    }

    function fireTowers(frame) {
      for (const tower of activeTowers) {
        checkTowerFire(tower, frame);
        decaySlowf(tower, frame);
      }
    }

    function splash(bullet, frame, directHit) {
      const { tower, x, y, z } = bullet;
      // Wave.getMonsterList allows hidden wolves and uses the actual vertical interval.
      // Monster.isInternally uses a strict upper radius, unlike direct collision.
      const radius = Math.round(tower.splashRadius * 1000);
      const targets = activeWolves.filter((wolf) => {
        if (wolf === directHit || wolf.hp <= 0 || wolf.invincible
            || z < wolf.bottom || z > wolf.bottom + wolf.height) return false;
        const range = Math.trunc(Math.trunc(distance(x, y, wolf.x, wolf.y) * 1000) - wolf.data.width / 3);
        return range < radius;
      });
      for (const wolf of targets) attack(wolf, tower.damage, frame, tower, tower.splashMultiplier, 'splash', bullet.angle);
    }

    function steer(bullet) {
      const { tower, wolf } = bullet;
      const [ratio, , acceleration] = tower.guide;
      // stepMove accelerates even if updateDir returns early.
      bullet.speed += acceleration / 1000;
      if (ratio >= 1) {
        bullet.angle = Math.atan2(wolf.y - bullet.y, wolf.x - bullet.x);
      } else if (ratio !== 0) {
        if (wolf.hp <= 0) {
          // updateDir 205–228: finite range returns with the old heading.
          // Only the int.MAX_VALUE branch disables direct hits.
          if (tower.range < unlimitedRange) return;
          bullet.active = false;
        }
        const dx = wolf.x - bullet.x, dy = wolf.y - bullet.y;
        let turn = Math.atan2(dy, dx) - bullet.angle;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;
        bullet.angle += ratio * turn;
        if (bullet.age <= projectileGuideFrames) {
          const range = Math.max(.001, Math.hypot(dx, dy));
          bullet.z += (wolf.bottom + wolf.height / 2 - bullet.z) * Math.min(ratio / range, 1);
          bullet.vz *= ratio;
        }
      }
    }

    function traceBullet(bullet, frame) {
      onEvent?.({ frame, type: 'projectile-state', tower: bullet.tower.key,
        projectile: bullet.id, target: bullet.wolf.index, x: bullet.x, y: bullet.y,
        z: bullet.z, vz: bullet.vz, age: bullet.age, active: bullet.active });
    }

    function endBullet(bullet, frame, type, hit) {
      const event = { frame, type, tower: bullet.tower.key, x: bullet.x, y: bullet.y, age: bullet.age };
      if (hit) event.wolf = hit.index;
      if (traceProjectiles) event.projectile = bullet.id;
      onEvent(event);
    }

    function moveBullets(frame) {
      for (let index = bullets.length - 1; index >= 0; index--) {
        const bullet = bullets[index];
        const { tower } = bullet;
        bullet.age++;
        const fromTower = distance(bullet.x, bullet.y, tower.x, tower.y);
        if (tower.range > 0 && fromTower > tower.range) bullet.vz += projectileFallThreshold * 2 * fromTower / tower.range;
        if (bullet.age > projectileGuideFrames && !bullet.active) bullet.vz += projectileFallThreshold;
        bullet.vz += tower.arc;
        bullet.z += bullet.vz;
        if (bullet.z > projectileMaxHeight) {
          bullet.z = projectileMaxHeight;
          bullet.vz = 0;
        }
        if (bullet.z <= 0) {
          bullet.z = 0;
          if (traceProjectiles) traceBullet(bullet, frame);
          if (onEvent) endBullet(bullet, frame, 'impact');
          if (tower.cannon) splash(bullet, frame);
          bullets.splice(index, 1);
          continue;
        }
        if (tower.guide) {
          steer(bullet);
          bullet.vx = Math.cos(bullet.angle) * bullet.speed;
          bullet.vy = Math.sin(bullet.angle) * bullet.speed;
        }
        bullet.x += bullet.vx;
        bullet.y += bullet.vy;
        if (traceProjectiles) traceBullet(bullet, frame);
        let hit = null;
        let nearest = Infinity;
        if (bullet.active) for (const candidate of activeWolves) {
          if (candidate.hp <= 0 || candidate.invincible || frame < candidate.invisibleUntil
              || !(candidate.airborne ? tower.airRate : tower.groundRate)
              || candidate.bottom > bullet.z || candidate.bottom + candidate.height < bullet.z) continue;
          // Monster.distance: truncate the center distance in sub-grid units,
          // then subtract width / 3 and truncate again. Equal distances keep
          // the first eligible wolf, as in Wave.getNearestMonster.
          const range = Math.trunc(Math.trunc(distance(bullet.x, bullet.y, candidate.x, candidate.y) * 1000) - candidate.data.width / 3);
          if (range < nearest) {
            nearest = range;
            hit = candidate;
          }
        }
        // BulletData.radii is an integer in the original sub-grid units.
        if (hit && nearest <= Math.round(tower.projectileRadius * 1000)) {
          if (onEvent) endBullet(bullet, frame, 'impact', hit);
          attack(hit, tower.damage, frame, tower, 1, 'direct', bullet.angle);
          if (tower.cannon) splash(bullet, frame, hit);
          bullets.splice(index, 1);
        } else if (tower.cannon && cannonLifetime !== undefined && bullet.age >= cannonLifetime) {
          // Explicit legacy diagnostic override; not a default game rule.
          if (onEvent) endBullet(bullet, frame, 'projectile-expired');
          bullets.splice(index, 1);
        }
      }
    }

    function movePiercingBullets(frame) {
      for (let index = piercingBullets.length - 1; index >= 0; index--) {
        const bullet = piercingBullets[index];
        const { tower, dx, dy, hit } = bullet;
        bullet.age++;
        // Bullet.fall checks the current cell and range before movement. The
        // frame that enters a blocked cell or crosses the limit still checks hits.
        const x = Math.round(bullet.x), y = Math.round(bullet.y);
        const maximumSub = Math.round(-tower.range * 1000) * 1000 - 500;
        if (bullet.travelSub > maximumSub ||
            ((x !== tower.x || y !== tower.y) && !canWalk(board, x, y))) {
          bullet.active = false;
          if (traceProjectiles) traceBullet(bullet, frame);
          if (onEvent) endBullet(bullet, frame, 'projectile-expired');
          piercingBullets.splice(index, 1);
          continue;
        }
        bullet.travelSub += Math.round(tower.speed * 1000);
        bullet.x = tower.x + dx * bullet.travelSub / 1000;
        bullet.y = tower.y + dy * bullet.travelSub / 1000;
        if (traceProjectiles) traceBullet(bullet, frame);
        // One nearest-target query at the new position: no swept segment,
        // no same-frame multi-hit loop, and no projectile-height check.
        // "airborne" includes descent; only true "flying" wolves are excluded.
        let nearest = Infinity, target = null;
        for (const wolf of activeWolves) {
          if (wolf.hp <= 0 || wolf.invincible || wolf.flying || !tower.groundRate || hit.has(wolf)) continue;
          const gap = Math.trunc(Math.trunc(distance(bullet.x, bullet.y, wolf.x, wolf.y) * 1000) - wolf.data.width / 3);
          if (gap < nearest) {
            nearest = gap;
            target = wolf;
          }
        }
        if (!target || nearest > Math.round(tower.projectileRadius * 1000)) continue;
        if (onEvent) endBullet(bullet, frame, 'impact', target);
        attack(target, tower.damage, frame, tower, 1, 'direct', paths ? Math.atan2(dy, dx) : undefined, true);
        hit.add(target);
        if (hit.size >= tower.pierceHits) piercingBullets.splice(index, 1);
      }
    }

    let spawned = 0;
    let frame = 0;
    let focus;
    const simultaneous = entranceRule === 0 ? entrances : 1;
    // Only inspect live, leak-capable wolves close to the estimated limit.
    // HP and static progress are net changes over a window. Dynamic progress
    // is the count of newly visited forward positions, retained across replans.
    // Replanning, retreating, and revisiting the same covered positions alone
    // do not reset the idle-window counter.
    function progressSnapshot() {
      const live = new Map();
      for (const wolf of activeWolves) if (wolf.hp > 0 && !wolf.cloneOf) {
        live.set(wolf.index, { hp: wolf.hp,
          progress: paths ? (wolf.forwardPositions?.size ?? 0) : wolf.progress,
          descent: wolf.descentHeight });
      }
      return { live, spawned, defeated, leaks };
    }

    function hasProgress(before, after) {
      if (after.spawned > before.spawned || after.defeated > before.defeated || after.leaks > before.leaks) return true;
      for (const [index, wolf] of after.live) {
        const prior = before.live.get(index);
        if (!prior || wolf.hp < prior.hp || wolf.progress > prior.progress + .01
            || wolf.descent < prior.descent) return true;
      }
      return false;
    }

    let previousProgress;
    for (; frame < frameLimit; frame++) {
      if (frame === probeStart) previousProgress = progressSnapshot();
      if (spawned < order.length && frame % spawnInterval === 0) {
        for (let index = 0; index < simultaneous && spawned < order.length; index++) {
          const entrance = solo ? soloEntrance : entranceRule === 0 ? index : entranceRule < 0
            ? Math.floor((entranceRolls[spawned] ?? 0) * entrances)
            : Math.floor(spawned / entranceRule) % entrances;
          spawn(order[spawned], entrance, 0, frame, false, undefined, spawned === randomBossIndex, spawned);
          spawned++;
        }
      }
      if (alive === 0 && spawned === order.length) break;
      if (dying.length && frame % statusInterval === 0) settleDeaths(frame);
      if (alive === 0 && spawned === order.length) break;
      stepWolves(frame);
      const selected = interactive ? yield battleView(frame, focus)
        : selectFocus?.(battleView(frame));
      if (selected !== undefined) focus = { index: selected, towers: focusWolf(selected, frame) };
      fireTowers(frame);
      moveBullets(frame);
      if (piercingBullets.length) movePiercingBullets(frame);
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
        const current = progressSnapshot();
        // Never call an explicitly scheduled future spawn/death settlement a
        // stall. Hard cap still bounds pathological spawning and skill loops.
        const nextSpawn = (Math.floor(frame / spawnInterval) + 1) * spawnInterval;
        const scheduled = (spawned < order.length && nextSpawn < hardFrameLimit)
          || dying.some(state => Math.min(state.burstAt, state.rebornAt, state.reviveAt) < hardFrameLimit)
          || activeWolves.some(wolf => wolf.hp > 0 && !wolf.cloneOf && (
            (wolf.castAt > frame && wolf.castAt < hardFrameLimit)
            || (wolf.casting?.end > frame && wolf.casting.end < hardFrameLimit)));
        idleWindows = scheduled || hasProgress(previousProgress, current) ? 0 : idleWindows + 1;
        previousProgress = current;
        if (idleWindows >= idleWindowLimit) limitReason = 'no-progress';
        else frameLimit = Math.min(hardFrameLimit, frameLimit + progressWindow);
      }
    }
    const pending = alive + order.length - spawned;
    // Unresolved remains distinct from a leak or a completed victory. Residual threat counts
    // actual non-clone units, not the number of unfinished waves. A corpse
    // with a scheduled revive or rebirth contributes its next form; a
    // burst-only corpse cannot leak and contributes no remaining HP.
    let pendingUnits = 0, pendingBosses = 0, pendingHP = 0, pendingProgress = 0;
    const account = (hp, boss, progress = 0) => {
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
          wolf.data.reborn.forEach((id, index) => account(
            Math.max(1, Math.floor(poly(wolves[id].hp_factor, level) * wolf.multiplier)),
            wolf.boss && index === 0, progress));
        } else if (reviveAt !== Infinity) {
          account(Math.max(1, Math.floor(wolf.maxHP * wolf.data.revive[1])), wolf.boss, progress);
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

  function simulate(plan, order, config) {
    return battleFrames(plan, order, config, false).next().value;
  }

  function playBattle(plan, order, config) {
    return battleFrames(plan, order, config, true);
  }

  function enumerateWaves(pool, limit, cap = 12000) {
    const counts = [1];
    let total = 0;
    for (let population = 1; population <= limit; population++) {
      const count = pool.reduce((sum, id) => sum + (counts[population - wolves[id].pop] ?? 0), 0);
      counts.push(count);
      total += count;
      if (total > cap) throw new Error('出场顺序超过 12,000 种。请降低人口上限或缩小狼池。');
    }
    const result = [];
    function enumerate(remaining, order) {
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
    const cells = Object.fromEntries(['A2', 'C2', 'E2', 'D3', 'F4', 'D5', 'A6']
      .map((cell) => [cell, { type: 'wall' }]));
    Object.assign(cells, {
      B2: { type: 'shaota', level: 50, gem: 'lv2' },
      D2: { type: 'xiangqianta', level: 1, gem: 'hong1' },
      B4: { type: 'shaota', level: 27, gem: '' },
      C5: { type: 'xiangqianta', level: 1, gem: 'hong1' },
      E5: { type: 'shaota', level: 13, gem: '' },
    });
    const baseline = structuredClone(cells);
    baseline.B2.level = 35;
    baseline.B4.level = 7;
    baseline.E5.level = 1;
    return {
      width: 6, height: 6, entry: { cell: 'A1', dir: 'north', length: 2 },
      exit: { cell: 'F5', dir: 'east', length: 1 }, cells, baseline,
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
  if (isCommonJS) module.exports = api;
  globalThis.Battle = api;
})();
