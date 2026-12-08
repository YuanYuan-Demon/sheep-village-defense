(() => {
  'use strict';

  const { towers, wolves, maps, gemColors, gemSkills, projectiles } = globalThis.BattleData;
  const supports = Object.assign(Object.create(null), globalThis.BattleData.supports);
  const towerTypes = ['shaota', 'paota', 'sandanta', 'xiangqianta', 'bodongta'];
  const directions = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
  const terrainDirections = Object.values(directions);
  const manualDirections = ['east', 'south', 'west', 'north'].map((direction) => directions[direction]);
  const buildable = new Set([10, 11, 12, 13, 51, 60]);
  const ground = new Set([10, 11, 12, 14, 15, 16, 21, 31, 32, 41, 42, 43, 44, 45, 46, 50, 51, 52, 60, 61, 71, 72, 73, 74]);
  const aerial = new Set([10, 11, 13, 14, 15, 17, 18, 21, 31, 32, 41, 42, 43, 44, 45, 46, 50, 51, 52, 60, 61, 71, 72, 73, 74]);
  const timing = [
    { childAhead: .75 },
    { childAhead: 0, castStopExtra: 3 },
    { childAhead: .75, castTime: 40, castStopExtra: 3, burnShift: 4 },
    { childAhead: .75, castInterval: 272, castTime: 38, phase: 3, burnShift: 8 },
    { childAhead: .75, castOffset: 11, castInterval: 265, phase: 6, burnShift: 12 },
  ];
  const biqiuScores = [99, 98, 97, 96, 95, 90, 80, 70, 60, 50, 40, 30, 20, 10, 0];
  const difficultyLevels = [1.3, 1.2, 1.1, 1, .9, .8];
  const wallCost = 10;
  const framesPerSecond = 25;
  const statusInterval = 5;
  const projectileLifetime = 50;
  const toFrames = (seconds) => Math.round(seconds * framesPerSecond);
  const statusFrame = (frame, seconds) => Math.ceil((frame + toFrames(seconds)) / statusInterval) * statusInterval;

  const cellKey = (x, y) => String.fromCharCode(65 + x) + (y + 1);
  const position = (key) => [key.charCodeAt(0) - 65, Number(key.slice(1)) - 1];
  const poly = ({ a, b, c }, level) => a + b * level + c * level * level;
  const distance = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const terrainAt = (board, x, y) => board.terrain?.[y]?.[x];
  const canBuild = (board, x, y) => board.terrain ? buildable.has(terrainAt(board, x, y))
    : ![board.entry.cell, board.exit.cell].includes(cellKey(x, y));
  const canWalk = (board, x, y) => board.terrain ? ground.has(terrainAt(board, x, y))
    : x >= 0 && y >= 0 && x < board.width && y < board.height;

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

  function routeLayer(board, flying, landmarks) {
    const { terrain, cells } = board;
    const { entrances, exits, portals } = landmarks ?? {
      entrances: [position(board.entry.cell)], exits: new Set([board.exit.cell]),
    };
    const tiles = flying ? aerial : ground;
    const steps = terrain ? terrainDirections : manualDirections;
    const isOpen = (x, y) => (terrain ? tiles.has(terrainAt(board, x, y)) : canWalk(board, x, y))
      && (flying || !cells[cellKey(x, y)]);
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
    const layer = routeLayer(board, false, board.terrain ? terrainLandmarks(board) : undefined);
    const edges = new Map();
    for (let x = 0; x < board.width; x++) {
      for (let y = 0; y < board.height; y++) {
        if (!layer.isOpen(x, y)) continue;
        const key = cellKey(x, y);
        const adjacent = [];
        if (!layer.exits.has(key)) layer.visitNeighbors(x, y, (nx, ny) => adjacent.push(cellKey(nx, ny)));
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
        total += towerCost(cell.type, 0, cell.level);
        incremental += towerCost(cell.type, old?.type === cell.type ? old.level : 0, cell.level);
        if (cell.gem) gems[cell.gem] = (gems[cell.gem] ?? 0) + 1;
      }
    }
    return { total, incremental, gems, supports: supportCounts };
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
      rateMultiplier: skill?.ChangeRate ? 1 + skill.ChangeRate[0] + skill.ChangeRate[1] * skillLevel : 1,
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
        const rate = Math.ceil(stat.rate * 10 * aura.rate * effect.rateMultiplier);
        return {
          key, x, y, cannon, guided, range: range / 1000,
          ability: towerAbility(cell),
          lanes: piercing ? piercingLanes(board, x, y, -range) : null,
          pierceRadius: stat.pierceRadius, pierceHits: stat.pierceHits,
          damage: Math.ceil(damage * aura.damage),
          height: stat.bHeight * heightScale / 1000,
          ...effect,
          cooldown: Math.ceil(2500 / rate), speed: stat.bSpeed / 1000,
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

  function simulate(plan, order, config) {
    const { routes, roster, inactiveTowers, terrain, board } = plan;
    const {
      score, difficulty, spacing, baseLevel = 18, scoreScale = 1.1,
      childAhead = .75, phase = 0, castOffset = 0, castTime = 37,
      castStopExtra = 0, castInterval = 250, burnShift = 0, entranceRule = 1, entranceRolls = [],
      combatSeed = 0x63da0b17, cannonLifetime = 100, bossWave = false, onEvent,
    } = config;
    const level = Math.sqrt(baseLevel + score * scoreScale);
    const activeTowers = roster.map((tower) => ({ ...tower, ready: phase, target: null, extraShots: 0, cloudUntil: 0 }));
    const cloudTargets = inactiveTowers?.length
      ? activeTowers.concat(inactiveTowers.map((tower) => ({ ...tower, cloudUntil: 0 }))) : activeTowers;
    const minimumAbility = cloudTargets.reduce((total, tower) => total + tower.ability, 0) / (2 * Math.max(1, cloudTargets.length));
    const activeWolves = [];
    const dying = [];
    const bullets = [];
    const piercingBullets = [];
    const slowest = Math.min(wolves.xiaohuil.speed, ...order.map((id) => wolves[id].speed)) / 1000;
    const longestRoute = Math.max(...routes.ground.concat(routes.air).map((route) => route?.length ?? 0));
    const control = roster.some((tower) => tower.frostPower || tower.stunChance || tower.knockbackChance);
    const hasCurse = roster.some((tower) => tower.cursePower);
    const hasPoison = roster.some((tower) => tower.poison);
    const hasThermal = roster.some((tower) => tower.firePower || tower.frostPower);
    let hasCasters = false;
    const maxFrames = Math.min(100000, Math.max(3300,
      Math.ceil(order.length * spacing + (control ? 8 : 2) * longestRoute / slowest + 300)));
    const burnFrame = (10 + burnShift) % framesPerSecond;
    let alive = 0;
    let leaks = 0;
    let leakHP = 0;
    let bossLeaks = 0;
    let summonedCount = 0;
    let minMargin = Infinity;
    let randomState = combatSeed;
    let groundLayer, airLayer;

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

    function spawn(id, entrance, progress, frame, summoned = false, child) {
      const data = wolves[id];
      const airborne = data.movement === '飞行';
      const route = child ? child.route : (airborne ? routes.air : routes.ground)[entrance];
      const boss = child ? child.boss : bossWave && !summoned && data.pop >= 100;
      const multiplier = child?.multiplier ?? (summoned ? .5 : bossWave ? (boss ? 1 : .8) : difficulty);
      const hp = Math.max(1, Math.floor(poly(data.hp_factor, level) * multiplier));
      if (summoned) summonedCount++;
      if (!route || route.length < 2) {
        leaks++;
        leakHP += hp;
        if (boss) bossLeaks++;
        onEvent?.({ frame, type: 'spawn', wolf: activeWolves.length, id, entrance, hp });
        onEvent?.({ frame, type: 'leak', wolf: activeWolves.length, hp });
        activeWolves.push({ hp: 0 });
        return;
      }
      const wolf = {
        id, index: activeWolves.length, data, airborne, route, entrance, finish: route.length - 1 - .2,
        progress, hp, maxHP: hp, boss, multiplier, approach: child?.approach,
        defense: data.defense || 1, speed: 0, velocity: data.speed / 1000,
        radius: data.width / 3000, height: data.height / 1000, poison: [], burn: 0,
        bottom: airborne ? (data.flightHeight ?? 1100) / 1000 : 0,
        stopped: 0, stunnedUntil: 0, silencedUntil: 0, curse: null,
        frightenedUntil: 0, nextCast: frame + 125 + castOffset, castAt: -1,
        invisibleUntil: 0, sprintUntil: 0, sprintRate: 1, shieldUntil: 0, shield: 0,
        events: data.events?.map((skill) => ({ skill, ready: frame + toFrames(skill.warmup) })),
        casting: null, skillRandom: (combatSeed ^ Math.imul(activeWolves.length + 1, 0x9e3779b9)) >>> 0,
        revives: data.revive?.[0] ?? 0,
      };
      wolf.progress = Math.min(wolf.progress, wolf.finish - .05);
      locate(wolf);
      hasCasters ||= data.summon || Boolean(wolf.events?.length);
      activeWolves.push(wolf);
      alive++;
      onEvent?.({ frame, type: 'spawn', wolf: wolf.index, id, entrance, hp, x: wolf.x, y: wolf.y, airborne });
    }

    function spawnNear(wolf, ids, multiplier, frame, summoned) {
      const segment = Math.floor(wolf.progress);
      const [x, y] = wolf.route[segment];
      const [nextX, nextY] = wolf.route[segment + 1];
      const step = distance(x, y, nextX, nextY) || 1;
      for (let index = 0; index < ids.length; index++) {
        const id = ids[index];
        const offset = .75 * (index - (ids.length - 1) / 2);
        const layer = wolves[id].movement === '飞行'
          ? (airLayer ??= routeLayer(board, true, terrain ? terrainLandmarks(board) : undefined))
          : (groundLayer ??= routeLayer(board, false, terrain ? terrainLandmarks(board) : undefined));
        const child = pathFromPoint(board, layer, wolf.x - (nextY - y) / step * offset, wolf.y + (nextX - x) / step * offset);
        spawn(id, wolf.entrance, child.progress, frame, summoned,
          { ...child, multiplier, boss: !summoned && wolf.boss && index === 0 });
      }
    }

    function interrupt(wolf, frame) {
      if (wolf.casting) onEvent?.({ frame, type: 'interrupt', wolf: wolf.index, skill: wolf.casting.skill.kind });
      wolf.casting = null;
      wolf.castAt = -1;
      wolf.stopped = 0;
    }

    function defeat(wolf) {
      alive--;
      minMargin = Math.min(minMargin, wolf.finish - wolf.progress);
    }

    function die(wolf, frame) {
      const { burst, reborn, revive } = wolf.data;
      if (!burst && !reborn && !wolf.revives) {
        defeat(wolf);
        return;
      }
      dying.push({ wolf, burstAt: burst ? statusFrame(frame, .5) : Infinity,
        rebornAt: reborn ? statusFrame(frame, 5) : Infinity,
        reviveAt: revive && wolf.revives ? statusFrame(frame, 8) : Infinity });
      onEvent?.({ frame, type: 'death', wolf: wolf.index, x: wolf.x, y: wolf.y });
    }

    function sealTower(tower, wolf, frame, duration) {
      tower.cloudUntil = Math.max(tower.cloudUntil, frame + toFrames(duration));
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
            defeat(wolf);
            dying.splice(index, 1);
            continue;
          }
        }
        if (frame === rebornAt) {
          onEvent?.({ frame, type: 'reborn', wolf: wolf.index });
          defeat(wolf);
          spawnNear(wolf, wolf.data.reborn, wolf.multiplier, frame, false);
        } else if (frame === reviveAt) {
          wolf.revives--;
          wolf.hp = Math.max(1, Math.floor(wolf.maxHP * wolf.data.revive[1]));
          wolf.speed = 0;
          wolf.poison.length = 0;
          wolf.burn = 0;
          wolf.curse = null;
          wolf.stopped = 0;
          wolf.stunnedUntil = wolf.silencedUntil = wolf.frightenedUntil = 0;
          wolf.castAt = -1;
          wolf.casting = null;
          wolf.invisibleUntil = wolf.sprintUntil = wolf.shieldUntil = 0;
          onEvent?.({ frame, type: 'revive', wolf: wolf.index, hp: wolf.hp });
        } else {
          index++;
          continue;
        }
        dying.splice(index, 1);
      }
    }

    function attack(wolf, damage, frame, tower, multiplier = 1, source = 'direct') {
      if (wolf.hp <= 0 || wolf.invincible || damage <= 0) return;
      if (tower?.lightning && wolf.data.isolation) return;
      multiplier *= tower ? (wolf.airborne ? tower.airRate : tower.groundRate) : 1;
      if (tower?.flash) multiplier *= wolf.data.light ?? 1;
      if (multiplier <= 0) return;
      const critical = tower?.critChance && roll(tower.critChance * (wolf.data.crit ?? 1));
      const defense = tower ? Math.max(.1, wolf.defense / (1 - (frame < wolf.shieldUntil ? wolf.shield : 0))) : 1;
      const hit = Math.max(1, Math.floor(damage * multiplier * (critical ? 1 + tower.critBonus : 1) / defense));
      wolf.hp -= hit;
      onEvent?.({ frame, type: 'damage', wolf: wolf.index, tower: tower?.key, source, damage: hit, hp: Math.max(0, wolf.hp) });
      if (wolf.hp <= 0) {
        die(wolf, frame);
        return;
      }
      if (critical) multiplier *= tower.critEffect;
      if (tower?.firePower || tower?.frostPower) {
        wolf.burn += (tower.firePower - tower.frostPower) * multiplier;
        if (tower.frostPower && wolf.burn < -4) {
          wolf.speed *= Math.max(0, 1 - frostSlow(wolf));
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
          wolf.progress = Math.max(0, wolf.progress - tower.knockbackDistance * susceptibility * multiplier);
          wolf.stunnedUntil = Math.max(wolf.stunnedUntil, frame + 5);
          wolf.speed = 0;
          interrupt(wolf, frame);
          locate(wolf);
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
      return wolf.burn < -4 ? (-wolf.burn) ** .25 * .03 * (wolf.data.frost ?? 1) : 0;
    }

    function blink(wolf, amount, frame) {
      const start = wolf.progress;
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

    function useSkill(wolf, skill, frame) {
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
        case 'massTreatment':
          for (const target of activeWolves) {
            if (target.hp <= 0 || target.hp >= target.maxHP || distance(wolf.x, wolf.y, target.x, target.y) > first / 1000) continue;
            const recovery = Math.min(target.maxHP - target.hp, Math.floor(target.maxHP * second));
            if (recovery <= 0) continue;
            target.hp += recovery;
            onEvent?.({ frame, type: 'heal', wolf: target.index, caster: wolf.index, recovery, hp: target.hp });
          }
          break;
        case 'cloud': {
          let closest = first / 1000;
          let selected;
          for (const tower of cloudTargets) {
            if (frame < tower.cloudUntil || tower.ability < minimumAbility) continue;
            const range = distance(wolf.x, wolf.y, tower.x, tower.y);
            if (range > closest || (selected && range === closest)) continue;
            closest = range;
            selected = tower;
          }
          if (selected) sealTower(selected, wolf, frame, second);
          break;
        }
        case 'shield': {
          let selected;
          for (const target of activeWolves) {
            if (target.hp <= 0 || frame < target.shieldUntil || distance(wolf.x, wolf.y, target.x, target.y) > first / 1000) continue;
            if (!selected || target.hp / target.maxHP < selected.hp / selected.maxHP) selected = target;
          }
          selected ??= wolf;
          if (frame >= selected.shieldUntil || third > selected.shield) {
            selected.shield = third;
            selected.shieldUntil = frame + toFrames(second);
          }
          break;
        }
      }
    }

    function updateSkills(wolf, frame) {
      if (!wolf.events || frame % statusInterval !== 0) return;
      if (wolf.casting) {
        if (frame >= wolf.casting.end) {
          useSkill(wolf, wolf.casting.skill, frame);
          wolf.casting = null;
        }
        return;
      }
      const health = wolf.hp === wolf.maxHP ? 4 : wolf.hp * 3 < wolf.maxHP ? 1 : wolf.hp * 3 <= wolf.maxHP * 2 ? 2 : 3;
      for (const state of wolf.events) {
        const { skill } = state;
        if (frame < state.ready || !skill.health.includes(health)) continue;
        wolf.skillRandom = (Math.imul(wolf.skillRandom, 1664525) + 1013904223) >>> 0;
        if (wolf.skillRandom / 4294967296 >= skill.chance) continue;
        state.ready = frame + toFrames(skill.cooldown);
        if (skill.kind === 'invisible' || skill.kind === 'sprint' || skill.kind === 'blink') {
          useSkill(wolf, skill, frame);
        } else {
          const end = statusFrame(frame, skill.duration);
          wolf.casting = { skill, end };
          onEvent?.({ frame, type: 'cast-start', wolf: wolf.index, skill: skill.kind, end });
        }
        return;
      }
    }

    function settleStatuses(frame) {
      const poisonTick = hasPoison && frame % framesPerSecond === 0;
      const thermalTick = hasThermal && frame % framesPerSecond === burnFrame;
      if (!hasCurse && !poisonTick && !thermalTick) return;
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0) continue;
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
          if (wolf.hp <= 0) continue;
        }
        if (poisonTick && wolf.poison.length) {
          wolf.poison = wolf.poison.filter((effect) => effect.until > frame);
          if (wolf.poison.length) {
            const amount = Math.max(...wolf.poison.map((effect) => effect.damage));
            attack(wolf, amount * wolf.data.poison, frame, undefined, 1, 'poison');
          }
        }
        if (wolf.hp <= 0) continue;
        if (thermalTick && Math.abs(wolf.burn) > 4) {
          if (wolf.burn > 0) attack(wolf, Math.floor(Math.sqrt(wolf.burn)) * wolf.data.fire, frame, undefined, 1, 'burn');
          wolf.burn *= .5;
        }
      }
    }

    function canCast(wolf, frame) {
      return frame >= wolf.frightenedUntil && frame >= wolf.stunnedUntil && frame >= wolf.silencedUntil;
    }

    function castSkills(frame) {
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0) continue;
        if (wolf.castAt === frame) spawn('xiaohuil', wolf.entrance, wolf.progress + childAhead, frame, true);
        if (!canCast(wolf, frame)) continue;
        if (wolf.data.summon && frame >= wolf.nextCast) {
          wolf.castAt = frame + castTime;
          wolf.stopped = wolf.castAt + castStopExtra;
          wolf.nextCast = frame + castInterval;
        }
        if (wolf.stopped <= frame) updateSkills(wolf, frame);
      }
    }

    function moveWolves(frame) {
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0 || wolf.stopped > frame || wolf.casting || frame < wolf.stunnedUntil) continue;
        if (frame < wolf.frightenedUntil) {
          wolf.progress = Math.max(0, wolf.progress - wolf.velocity);
          locate(wolf);
          continue;
        }
        const sprint = frame < wolf.sprintUntil ? wolf.sprintRate : 1;
        wolf.speed = Math.max(.001, wolf.speed * .9 + wolf.velocity * Math.max(0, 1 - frostSlow(wolf)) * sprint * .1);
        wolf.progress += wolf.speed;
        if (wolf.progress >= wolf.finish) {
          leaks++;
          leakHP += wolf.hp;
          if (wolf.boss) bossLeaks++;
          onEvent?.({ frame, type: 'leak', wolf: wolf.index, hp: wolf.hp });
          wolf.hp = 0;
          alive--;
        } else {
          locate(wolf);
        }
      }
    }

    function fire(tower, wolf, spread = 0) {
      const length = distance(tower.x, tower.y, wolf.x, wolf.y);
      const angle = Math.atan2(wolf.y - tower.y, wolf.x - tower.x) + spread;
      const offset = tower.cannon ? 0 : .35;
      const speed = tower.speed * Math.min(1, length / 2) * (1 + (tower.guide?.[1] ?? 0));
      const ticks = length / speed;
      bullets.push({
        tower, wolf, x: tower.x + Math.cos(angle) * offset, y: tower.y + Math.sin(angle) * offset,
        z: tower.height, vz: (wolf.bottom + wolf.height / 2 - tower.height - .5 * tower.arc * ticks * ticks) / ticks,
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

    function afterShot(tower, frame) {
      if (tower.extraShots) tower.extraShots--;
      else if (tower.comboChance && roll(tower.comboChance)) tower.extraShots = tower.comboShots;
      tower.ready = frame + (tower.extraShots ? 1 : tower.cooldown);
    }

    function firePiercing(tower, frame) {
      let nearest = Infinity;
      let aim = null;
      for (const wolf of activeWolves) {
        if (wolf.hp <= 0 || wolf.invincible || wolf.airborne || frame < wolf.invisibleUntil) continue;
        const x = wolf.x - tower.x;
        const y = wolf.y - tower.y;
        const range = Math.hypot(x, y) - wolf.radius;
        if (range >= nearest || range <= .35) continue;
        for (const lane of tower.lanes) {
          const forward = x * lane.dx + y * lane.dy;
          const offset = x * lane.dy - y * lane.dx;
          if (forward <= .35 + wolf.radius || forward > lane.length
              || Math.abs(offset) > tower.pierceRadius + wolf.radius) continue;
          aim = lane;
          nearest = range;
          break;
        }
      }
      if (!aim) return;
      onEvent?.({ frame, type: 'fire', tower: tower.key });
      piercingBullets.push({ tower, ...aim, travel: .35, hit: new Set() });
      afterShot(tower, frame);
    }

    function fireTowers(frame) {
      for (const tower of activeTowers) {
        if (frame < tower.ready || frame < tower.cloudUntil) continue;
        if (tower.lanes) {
          firePiercing(tower, frame);
          continue;
        }
        const targets = [];
        for (const wolf of activeWolves) {
          if (wolf.hp <= 0 || wolf.invincible || !(wolf.airborne ? tower.airRate : tower.groundRate)
              || (!tower.flash && frame < wolf.invisibleUntil)
              || (tower.lightning && wolf.data.isolation)) continue;
          const range = distance(wolf.x, wolf.y, tower.x, tower.y) - wolf.radius;
          if ((tower.flash || range > tower.minRange) && range <= tower.range) targets.push({ wolf, range });
        }
        if (!targets.length) continue;
        onEvent?.({ frame, type: 'fire', tower: tower.key });
        if (tower.flash) {
          for (const { wolf } of targets) attack(wolf, tower.damage, frame, tower);
        } else {
          targets.sort((a, b) => a.range - b.range);
          if (!targets.some(({ wolf }) => wolf === tower.target)) tower.target = targets[0].wolf;
          if (tower.lightning) {
            strike(tower, tower.target, frame);
            if (tower.extraTargets) {
              for (const { wolf } of targets.filter(({ wolf }) => wolf !== tower.target).slice(0, tower.extraTargets)) {
                strike(tower, wolf, frame);
              }
            }
          } else {
            fire(tower, tower.target);
            if (tower.scatterShots) {
              for (let extra = 1; extra <= tower.scatterShots; extra++) {
                fire(tower, tower.target, extra * 2 * Math.PI / (1 + tower.scatterShots));
              }
            } else if (tower.extraTargets) {
              for (const { wolf } of targets.filter(({ wolf }) => wolf !== tower.target).slice(0, tower.extraTargets)) fire(tower, wolf);
            }
          }
        }
        afterShot(tower, frame);
      }
    }

    function splash(bullet, frame, directHit) {
      const { tower, x, y, z } = bullet;
      for (const wolf of activeWolves) {
        if (wolf === directHit || wolf.hp <= 0 || wolf.airborne || (directHit && wolf.height < z)) continue;
        if (distance(x, y, wolf.x, wolf.y) - wolf.radius <= tower.splashRadius) {
          attack(wolf, tower.damage, frame, tower, tower.splashMultiplier, 'splash');
        }
      }
    }

    function moveBullets(frame) {
      for (let index = bullets.length - 1; index >= 0; index--) {
        const bullet = bullets[index];
        const { tower, wolf } = bullet;
        bullet.age++;
        const fromTower = distance(bullet.x, bullet.y, tower.x, tower.y);
        if (fromTower > tower.range) bullet.vz -= .014 * fromTower / tower.range;
        bullet.vz += tower.arc;
        bullet.z += bullet.vz;
        if (bullet.z <= 0) {
          onEvent?.({ frame, type: 'impact', tower: tower.key, x: bullet.x, y: bullet.y, age: bullet.age });
          if (tower.cannon) splash(bullet, frame);
          bullets.splice(index, 1);
          continue;
        }
        if (tower.guide && wolf.hp > 0 && frame >= wolf.invisibleUntil) {
          bullet.speed += tower.guide[2] / 1000;
          let turn = Math.atan2(wolf.y - bullet.y, wolf.x - bullet.x) - bullet.angle;
          while (turn > Math.PI) turn -= 2 * Math.PI;
          while (turn < -Math.PI) turn += 2 * Math.PI;
          bullet.angle += tower.guide[0] * turn;
          if (bullet.age <= projectileLifetime) {
            const range = Math.max(.001, distance(bullet.x, bullet.y, wolf.x, wolf.y));
            bullet.z += (wolf.bottom + wolf.height / 2 - bullet.z) * Math.min(.3 / range, 1);
            bullet.vz *= .3;
          }
          bullet.vx = Math.cos(bullet.angle) * bullet.speed;
          bullet.vy = Math.sin(bullet.angle) * bullet.speed;
        }
        bullet.x += bullet.vx;
        bullet.y += bullet.vy;
        let hit = null;
        let nearest = Infinity;
        for (const candidate of activeWolves) {
          if (candidate.hp <= 0 || candidate.invincible || frame < candidate.invisibleUntil
              || !(candidate.airborne ? tower.airRate : tower.groundRate)
              || candidate.bottom > bullet.z || candidate.bottom + candidate.height < bullet.z) continue;
          const range = distance(bullet.x, bullet.y, candidate.x, candidate.y) - candidate.radius;
          if (range < nearest) {
            nearest = range;
            hit = candidate;
          }
        }
        if (hit && nearest <= tower.projectileRadius) {
          onEvent?.({ frame, type: 'impact', tower: tower.key, x: bullet.x, y: bullet.y, age: bullet.age, wolf: hit.index });
          attack(hit, tower.damage, frame, tower);
          if (tower.cannon) splash(bullet, frame, hit);
          bullets.splice(index, 1);
        } else if (bullet.age >= (tower.cannon ? cannonLifetime : projectileLifetime)) {
          onEvent?.({ frame, type: 'projectile-expired', tower: tower.key, x: bullet.x, y: bullet.y, age: bullet.age });
          bullets.splice(index, 1);
        }
      }
    }

    function movePiercingBullets(frame) {
      for (let index = piercingBullets.length - 1; index >= 0; index--) {
        const bullet = piercingBullets[index];
        const { tower, dx, dy, travel, length, hit } = bullet;
        const next = Math.min(length, travel + tower.speed);
        for (const wolf of activeWolves) {
          if (wolf.hp <= 0 || wolf.airborne || wolf.invincible || frame < wolf.invisibleUntil || wolf.height < tower.height || hit.has(wolf)) continue;
          const x = wolf.x - tower.x;
          const y = wolf.y - tower.y;
          const forward = x * dx + y * dy;
          if (forward <= 0 || forward > length) continue;
          const offset = x * dy - y * dx;
          if (Math.hypot(Math.max(0, travel - forward, forward - next), offset) > wolf.radius + tower.pierceRadius) continue;
          hit.add(wolf);
          attack(wolf, tower.damage, frame, tower);
          if (hit.size >= tower.pierceHits) break;
        }
        bullet.travel = next;
        if (next >= length || hit.size >= tower.pierceHits) piercingBullets.splice(index, 1);
      }
    }

    let spawned = 0;
    let frame = 0;
    const entrances = routes.ground.length;
    const simultaneous = entranceRule === 0 ? entrances : 1;
    for (; frame < maxFrames; frame++) {
      if (spawned < order.length && frame % spacing === 0) {
        for (let index = 0; index < simultaneous && spawned < order.length; index++) {
          const entrance = entranceRule === 0 ? index : entranceRule < 0
            ? Math.floor((entranceRolls[spawned] ?? 0) * entrances)
            : Math.floor(spawned / entranceRule) % entrances;
          spawn(order[spawned++], entrance, 0, frame);
        }
      }
      if (alive === 0 && spawned === order.length) break;
      if (dying.length && frame % statusInterval === 0) settleDeaths(frame);
      if (alive === 0 && spawned === order.length) break;
      settleStatuses(frame);
      if (hasCasters) castSkills(frame);
      moveWolves(frame);
      fireTowers(frame);
      moveBullets(frame);
      if (piercingBullets.length) movePiercingBullets(frame);
    }
    const pending = alive + order.length - spawned;
    return {
      leaks, leakHP, pending, minMargin, frames: frame,
      summoned: summonedCount, defeated: activeWolves.length - alive - leaks,
      ...(bossWave ? { bossLeaks } : {}),
    };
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

  globalThis.Battle = {
    towers, supports, wolves, maps, towerTypes, directions, timing, biqiuScores, difficultyLevels,
    cellKey, position, faces, outside, canBuild, canWalk, findRoute, findRoutes, groundGraph, walkSegments, piercingLanes,
    towerCost, wallCost, inAura, gemEffects, availableGems,
    budget, prepare, simulate, enumerateWaves, preset,
  };
})();
