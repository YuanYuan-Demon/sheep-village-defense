import Battle from '../simulation/battle.ts';
import SolverEvaluation from './solver-evaluation.ts';
import TerrainData from '../data/terrain-data.js';
import type { BattleBoard, BattlePlan } from '../simulation/battle-contracts.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Building, Buildings, TowerCell, TowerType } from '../simulation/tower-attributes.ts';
import type { EvaluationBoard, FiringPath, TowerGeometry } from './solver-evaluation.ts';

type Evaluation = ReturnType<typeof SolverEvaluation.create>;
type MutableBuildings = Record<GridKey, Building>;
type MutableBoard = EvaluationBoard & { cells: MutableBuildings };
type ArmedTower = TowerCell & { gem: string };
type UpgradeShare = { tower: ArmedTower; share: number };
type Role = { type: TowerType; color?: string; control?: boolean };
type Recipe = { count: number; types: TowerType[]; roles?: Role[]; focus?: boolean; support?: boolean; gemOffset?: number; dense?: boolean };
type Seed = { cells: Buildings; routes: Routes };
type Guide = { walls: string; cores: [GridKey, TowerType, number][] };
type GuideSeed = Seed & Pick<Guide, 'cores'>;
type ArmedSite = { tower: ArmedTower; type: TowerType; x: number; y: number; control?: boolean };
type GemChoice = { unit: BattlePlan['roster'][number]; cell: TowerCell; coverage: { length: number; segments: Float64Array }[] };
type RankedSite = { key: GridKey; x: number; y: number; old: Building | undefined; cost: number; bias: number; value: number };
type ChosenSite = RankedSite & { trial: Routes; walks: FiringPath[] };
export type SeedCaps = { silver: number; gems: Readonly<Record<string, number>> };
export type SeedContext = {
  evaluation: Evaluation; canUseRoutes: (routes: Routes) => unknown;
  positions: readonly (readonly [GridKey, number, number])[]; next: () => number;
  checkpoint?: () => unknown; topologySeeds: readonly Seed[]; adaptive?: boolean; loadTopologySeeds?: () => Promise<readonly Seed[]>;
};
const terrainData: Readonly<Record<string, number[][] | undefined>> = TerrainData;

const api = (() => {
  'use strict';

  const B = Battle;
  const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

  // Wall lines and core sites from 全地图阵型推荐 2026.12, figures 01-01, 03-01 and 04-01.
  // Keep the marked utility sites as walls until a compatible tower can replace them.
  const guideFormations: Partial<Record<string, Guide>> = {
    m1: { walls: 'D2 F2 G2 I2 D4 F4 G4', cores: [
      ['E2', 'xiangqianta', 7], ['H2', 'shaota', 12], ['E4', 'shaota', 10], ['H4', 'shaota', 10],
    ] },
    m2A: { walls: 'F1 J1 D2 F2 H2 D3 F3 D4 G4 E5 G5 J5 C6 H6 E7 F7 I4', cores: [
      ['I3', 'shaota', 92], ['E6', 'sandanta', 50],
    ] },
    m2B: { walls: 'L1 B3 C3 B5 J5 B6 K6 L6 D4 D5 D6 J2 J3 K3 J4', cores: [] },
  };

  function distribute(entries: readonly UpgradeShare[], silver: number): void {
    const totalShare = sum(entries.map(({ share }) => share));
    function upgrade(tower: ArmedTower, budget: number): number {
      let spent = 0;
      const max = B.towers[tower.type].lev_max;
      while (tower.level < max) {
        const price = B.towerCost(tower.type, tower.level, tower.level + 1);
        if (spent + price > budget) break;
        spent += price;
        tower.level++;
      }
      return spent;
    }
    let remaining = silver;
    for (const { tower, share } of entries) remaining -= upgrade(tower, silver * share / totalShare);
    for (const { tower } of entries) remaining -= upgrade(tower, remaining);
  }

  function equip(board: MutableBoard, routes: Routes, paths: readonly FiringPath[], stock: Record<string, number>, exposure: Evaluation['exposure']): void {
    if (!Object.values(stock).some((count) => count > 0)) return;
    const { damageFactor, controlFactor } = SolverEvaluation;
    const strongestPoison = paths.map(({ steps }) => new Float64Array(steps.length));
    const choices: GemChoice[] = B.prepare(board, routes).roster.map((unit) => {
      const cell = board.cells[B.cellKey(unit.x, unit.y)];
      // Every roster member corresponds to an active tower in this candidate.
      if (!cell || !('level' in cell)) throw Error('Missing seed tower cell');
      return { unit, cell };
    })
      .filter(({ cell }) => !cell.gem)
      .map(({ unit, cell }) => ({ unit, cell, coverage: paths.map((path) => {
        const segments = new Float64Array(path.steps.length);
        const length = exposure(unit, path, segments);
        return { length, segments };
      }) }));
    while (choices.length) {
      let best: { choice: GemChoice; poison: number; gem: string; gain: number } | undefined;
      const options = B.availableGems(stock);
      const green = options.findIndex((gem) => gem.startsWith('lv'));
      if (green > 0) options.unshift(...options.splice(green, 1));
      for (const gem of options) {
        for (const choice of choices) {
          const { unit, cell, coverage } = choice;
          const effect = B.gemEffects(cell.type, cell.level, gem, board.terrain?.[unit.y]?.[unit.x]);
          const poison = unit.damage * effect.poison;
          const trial = { ...unit, ...effect, range: unit.range * effect.rangeRate,
            cooldown: unit.cooldown / effect.rateMultiplier };
          const gain = sum(paths.map((path, index) => {
            const { group, weight, population } = path;
            if (effect.poison) {
              const strongest = strongestPoison[index];
              const additional = coverage[index].segments.reduce((score, fraction, step) =>
                score + Math.max(0, poison * fraction - strongest[step]), 0);
              return weight * group.poison * additional;
            }
            const fire = group.fire * Math.sqrt(effect.firePower * 25 / unit.cooldown);
            if (gem.startsWith('hong')) {
              return weight * coverage[index].length * (fire + unit.damage * effect.fearChance);
            }
            const before = coverage[index].length * damageFactor(unit, group, population);
            const after = exposure(trial, path) * (damageFactor(trial, group, population)
              + controlFactor(trial, group) + effect.cursePower / Math.max(1, unit.damage));
            return weight * unit.damage * (after * effect.rateMultiplier - before);
          }));
          if (gain > 0 && (!best || gain > best.gain)) best = { choice, poison, gem, gain };
        }
      }
      if (!best) break;
      stock[best.gem]--;
      best.choice.cell.gem = best.gem;
      if (best.poison) best.choice.coverage.forEach(({ segments }, i) => {
        const strongest = strongestPoison[i];
        segments.forEach((fraction, j) => { strongest[j] = Math.max(strongest[j], best.poison * fraction); });
      });
      choices.splice(choices.indexOf(best.choice), 1);
    }
  }

  function guideSeed(board: EvaluationBoard, caps: SeedCaps, context: SeedContext): GuideSeed | null {
    const id = board.scenario.map;
    const guide = guideFormations[id];
    if (!guide || !board.terrain || JSON.stringify(board.terrain) !== JSON.stringify(terrainData[id])) return null;
    const keys = [...guide.walls.split(' '), ...guide.cores.map(([key]) => key)];
    if (keys.length * B.wallCost > caps.silver || keys.some((key) => !B.canBuild(board, ...B.position(key)))) return null;
    const cells: MutableBuildings = Object.fromEntries(keys.map((key): [GridKey, Building] => [key, { type: 'wall' }]));
    const routes = B.findRoutes({ ...board, cells });
    return context.canUseRoutes(routes) ? { cells, routes, cores: guide.cores } : null;
  }

  function* guidedLayouts(board: EvaluationBoard, guide: GuideSeed, caps: SeedCaps, { evaluation }: SeedContext): Generator<EvaluationBoard> {
    if (!guide.cores.length) return;
    const paths = evaluation.paths(board, guide.routes);
    const stock = { ...caps.gems };
    const cells = { ...guide.cells };
    const entries: UpgradeShare[] = [];
    let left = caps.silver - B.wallCost * Object.keys(guide.cells).length;
    for (const [key, type, level] of guide.cores) {
      const price = B.towers[type].price - B.wallCost;
      const gem = type === 'xiangqianta' ? B.availableGems(stock)[0] ?? '' : '';
      if (price > left || (type === 'xiangqianta' && !gem)) continue;
      const tower: ArmedTower = { type, level: 1, gem };
      cells[key] = tower;
      entries.push({ tower, share: B.towerCost(type, 1, level) });
      if (gem) stock[gem]--;
      left -= price;
    }
    if (!entries.length) return;
    for (const spend of new Set([Math.min(left, sum(entries.map(({ share }) => share))), left])) {
      for (const { tower } of entries) tower.level = 1;
      distribute(entries, spend);
      const candidate = { ...board, cells: structuredClone(cells) };
      equip(candidate, guide.routes, paths, { ...stock }, evaluation.exposure);
      yield candidate;
    }
  }

  function groundKeys(routes: Routes): Set<GridKey> {
    return new Set(routes.ground.flatMap((route) => (route ?? []).map(([x, y]) => B.cellKey(x, y))));
  }

  function* reassignTower(board: EvaluationBoard, routes: Routes, last: ArmedSite, evaluation: Evaluation): Generator<EvaluationBoard> {
    const from = B.cellKey(last.x, last.y);
    const walls = Object.entries(board.cells).filter(([, cell]) => cell.type === 'wall');
    const alternatives = walls.map(([to, wall]) => {
      const candidate = { ...board, cells: { ...board.cells, [from]: wall, [to]: last.tower } };
      return { candidate, score: evaluation.inspect(candidate, routes).score };
    });
    alternatives.sort((a, b) => b.score - a.score);
    for (const { candidate } of alternatives.slice(0, 3)) yield candidate;
  }

  async function construct(board: EvaluationBoard, seed: Seed, caps: SeedCaps, recipe: Recipe, context: SeedContext) {
    const { evaluation, canUseRoutes, positions, next, checkpoint } = context;
    const { fieldScore, towerGeometry } = SolverEvaluation;
    const candidate: MutableBoard = { ...board, cells: { ...seed.cells } };
    const stock = { ...caps.gems };
    const armed: ArmedSite[] = [];
    let left = caps.silver - B.budget(candidate.cells).total;
    let routes = seed.routes;
    let paths = evaluation.paths(candidate, routes);
    let routeKeys = groundKeys(routes);

    function estimate(walks: readonly FiringPath[], extra?: TowerGeometry): number[] {
      const units = armed.map(({ type, x, y, tower }) => towerGeometry(candidate, type, x, y, tower.gem));
      if (extra) units.push(extra);
      return walks.map((path) => sum(units.map((unit) => evaluation.exposure(unit, path))));
    }

    for (let slot = 0; slot < recipe.count; slot++) {
      const wait = checkpoint?.();
      if (wait) await wait;
      const role = recipe.roles?.[slot];
      const type = role?.type ?? recipe.types[slot % recipe.types.length];
      const gems = B.availableGems(stock);
      const color = role?.color;
      const gem = color
        ? gems.find((item) => item.startsWith(color)) ?? ''
        : type === 'xiangqianta' ? gems[(recipe.gemOffset ?? 0) % gems.length] ?? '' : '';
      if ((type === 'xiangqianta' || role?.control) && !gem) continue;
      const current = estimate(paths);
      const price = B.towers[type].price;
      const ranked: RankedSite[] = [];
      for (const [key, x, y] of positions) {
        const old = candidate.cells[key];
        const cost = price - (old ? B.wallCost : 0);
        if ((old && old.type !== 'wall') || cost > left) continue;
        const unit = towerGeometry(candidate, type, x, y, gem);
        const contacts = paths.map((path) => evaluation.exposure(unit, path));
        const bias = next() * .35;
        const value = fieldScore(paths, current.map((power, index) => power + contacts[index])) + bias;
        ranked.push({ key, x, y, old, cost, bias, value });
      }
      ranked.sort((a, b) => b.value - a.value);

      const tower: ArmedTower = { type, level: 1, gem };
      let best: ChosenSite | undefined;
      for (const [index, site] of ranked.entries()) {
        if (index >= 10 && best) break;
        candidate.cells[site.key] = tower;
        const reroute = !site.old && routeKeys.has(site.key);
        const trial = reroute ? B.findRoutes(candidate) : routes;
        if (!reroute || canUseRoutes(trial)) {
          const walks = reroute ? evaluation.paths(candidate, trial) : paths;
          const unit = towerGeometry(candidate, type, site.x, site.y, gem);
          if (walks.some((path) => evaluation.exposure(unit, path) > 0)) {
            const value = fieldScore(walks, estimate(walks, unit)) + site.bias;
            if (!best || value > best.value) best = { ...site, value, trial, walks };
          }
        }
        if (site.old) candidate.cells[site.key] = site.old;
        else delete candidate.cells[site.key];
      }
      if (!best) continue;
      candidate.cells[best.key] = tower;
      if (routes !== best.trial) routeKeys = groundKeys(best.trial);
      routes = best.trial;
      paths = best.walks;
      armed.push({ tower, type, x: best.x, y: best.y, control: role?.control ?? false });
      left -= best.cost;
      if (gem) stock[gem]--;
    }

    if (recipe.dense) {
      const ranked = positions.filter(([key]) => !candidate.cells[key] || candidate.cells[key].type === 'wall')
        .map(([key, x, y]) => {
          const site = recipe.types.map((type) => {
            const unit = towerGeometry(candidate, type, x, y);
            return { type, score: fieldScore(paths, paths.map((path) => evaluation.exposure(unit, path))) };
          }).sort((a, b) => b.score - a.score)[0];
          return { key, x, y, ...site };
        }).sort((a, b) => b.score - a.score);
      const cheapest = Math.min(...recipe.types.map((type) => B.towerCost(type, 0, B.towers[type].lev_max)));
      let unallocated = left - cheapest * armed.length;
      for (const { key, type, score, x, y } of ranked) {
        const wait = checkpoint?.();
        if (wait) await wait;
        if (unallocated <= 0 || score <= 0) break;
        // Keep the ranked fire corridor open while adding enough sites to use the budget.
        if (routeKeys.has(key)) continue;
        const cost = B.towers[type].price - (candidate.cells[key] ? B.wallCost : 0);
        if (cost > left) continue;
        const tower: ArmedTower = { type, level: 1, gem: '' };
        candidate.cells[key] = tower;
        armed.push({ tower, type, x, y });
        left -= cost;
        unallocated -= B.towerCost(type, 0, B.towers[type].lev_max) - cost;
      }
    }

    const upgrades = armed.filter(({ type, tower, control }) =>
      !control && (!recipe.support || type !== 'xiangqianta' || !/^(hong|lv)/.test(tower.gem)));
    distribute((recipe.roles || upgrades.length ? upgrades : armed).map(({ tower, type, x, y }, i) => {
      const unit = towerGeometry(candidate, type, x, y, tower.gem);
      const share = Math.max(.1, fieldScore(paths, paths.map((path) => evaluation.exposure(unit, path))));
      return { tower, share: share * (recipe.focus && i === 0 ? 2.5 : 1) };
    }), left);
    equip(candidate, routes, paths, stock, evaluation.exposure);
    return { candidate, routes, last: armed.at(-1) };
  }

  // Generic role-based seeds: reserve inexpensive frost towers before allocating
  // upgrade money. No map coordinates or player layout are embedded here.
  function controlRecipes(caps: SeedCaps): Recipe[] {
    const blue = Object.entries(caps.gems ?? {}).reduce((n, [gem, count]) =>
      n + (gem.startsWith('lan') ? count : 0), 0);
    if (!blue || caps.silver < 3 * B.towers.shaota.price + B.towers.sandanta.price) return [];
    const primary: Role = { type: 'shaota', color: 'zi' };
    const scatter: Role = { type: 'sandanta', color: 'lan', control: true };
    const socket: Role = { type: 'xiangqianta', color: 'lan', control: true };
    const yellow: Role[] = B.availableGems(caps.gems).some((gem) => gem.startsWith('huang'))
      ? [{ type: 'xiangqianta', color: 'huang' }] : [];
    const make = (roles: Role[]): Recipe => ({ count: roles.length, roles, types: roles.map(({ type }) => type), focus: true });
    // Two distinct constructions with reserved control; remaining money goes to
    // the damage roles. A scarce gem is consumed once, never duplicated.
    return [
      make([primary, scatter, primary, ...yellow, ...Array.from({ length: Math.min(2, blue - 1) }, () => scatter),
        ...(blue >= 4 ? [socket] : [])]),
      make([primary, socket, ...yellow, primary, ...Array.from({ length: Math.min(3, blue - 1) }, () => scatter)]),
    ];
  }

  async function* generate(board: EvaluationBoard, caps: SeedCaps, context: SeedContext): AsyncGenerator<EvaluationBoard> {
    if (!context.positions.length || caps.silver < B.towers.shaota.price) return;
    const empty = { ...board, cells: {} };
    const naturalRoutes = B.findRoutes(empty);
    if (!context.canUseRoutes(naturalRoutes)) return;
    const guide = guideSeed(board, caps, context);
    if (guide) yield* guidedLayouts(board, guide, caps, context);

    const ground = context.evaluation.profile.some((group) => !group.air);
    const air = context.evaluation.profile.some((group) => group.air);
    const sentry: TowerType[] = ['shaota'];
    const mainMix: TowerType[] = air ? ['shaota', 'sandanta'] : ['shaota', 'paota'];
    const control = controlRecipes(caps);
    const mixed: Recipe = { count: 3, types: mainMix };
    const recipes: Recipe[] = [
      ...control,
      { count: 1, types: sentry }, { count: 2, types: sentry, focus: true }, { count: 4, types: sentry },
      mixed,
    ];
    const gems = B.availableGems(caps.gems);
    if (gems.length) {
      recipes.push({ count: 3, types: ['shaota', 'xiangqianta', 'shaota'], support: true },
        { count: 3, types: ['xiangqianta', 'shaota', 'shaota'], support: true },
        { count: 4, types: ['xiangqianta', 'shaota', 'shaota', 'shaota'], support: true });
      for (const [gemOffset, gem] of gems.entries()) {
        if (/^(hong|lv)/.test(gem)) continue;
        recipes.push({ count: 3, types: ['xiangqianta', 'shaota', 'shaota'], support: true, gemOffset });
      }
    }
    const scatter: Recipe = { count: 3, types: ['sandanta'] };
    const wave: Recipe = { count: 2, types: ['bodongta', 'shaota'] };
    if (air) recipes.push(scatter);
    if (ground) recipes.push(wave);
    const maxSentryCost = B.towerCost('shaota', 0, B.towers.shaota.lev_max);
    const scaled = Math.min(context.positions.length, Math.ceil(caps.silver / maxSentryCost));
    const scaledSentry: Recipe = { count: Math.min(8, scaled), types: sentry, dense: scaled > 8 };
    const denseMix: Recipe = { count: 4, types: mainMix, dense: true };
    const largeBudget = caps.silver > 4 * maxSentryCost;
    if (largeBudget) recipes.push(scaledSentry);
    if (caps.silver >= 3 * maxSentryCost) recipes.push(denseMix);

    async function* schedule(): AsyncGenerator<[Seed, Recipe]> {
      const natural = { cells: {}, routes: naturalRoutes };
      // A short adaptive run may only see the first few layouts. Start with two
      // budget-scaled variants and keep a separate role even without blue gems.
      const role = control[0] ?? (ground ? wave : air ? scatter : mixed);
      const ordered = context.adaptive && largeBudget
        ? [...new Set([denseMix, scaledSentry, role, ...recipes])] : recipes;
      const lead = context.adaptive ? (largeBudget ? 2 : 3) : ordered.length;
      for (const recipe of ordered.slice(0, lead)) yield [natural, recipe];

      // Timed search can supply cuts after consuming the opening pair. Interleave
      // one layout per cut without reconstructing earlier layouts or scoring ahead.
      const available = context.loadTopologySeeds ? await context.loadTopologySeeds() : context.topologySeeds;
      const cuts = available.filter(({ cells }) => Object.keys(cells).length > 0).slice(0, 4);
      const opening = context.adaptive ? (largeBudget ? denseMix : mixed) : undefined;
      if (opening) for (let i = 0; i < Math.max(cuts.length, ordered.length - lead); i++) {
        if (cuts[i]) yield [cuts[i], opening];
        if (ordered[i + lead]) yield [natural, ordered[i + lead]];
      }
      if (guide) for (const recipe of recipes) yield [guide, recipe];
      for (const cut of cuts) for (const recipe of recipes) {
        if (recipe === opening) continue;
        if (recipe.dense || (recipe.types === sentry && (recipe.count === 2 || recipe.count > 4)) || recipe === mixed) {
          yield [cut, recipe];
        }
      }
    }

    for await (const [seed, recipe] of schedule()) {
      const { candidate, routes, last } = await construct(board, seed, caps, recipe, context);
      if (!last) continue;
      yield candidate;
      // A player guide's corridor remains intact while the last tower is tried
      // at a few wall positions. This can move fire to a different lane.
      if (seed === guide && recipe.count === 4 && recipe.support) {
        yield* reassignTower(candidate, routes, last, context.evaluation);
      }
    }
  }

  const api = { generate };
  return api;
})();
export { api as default, api as SolverSeeds, api as 'module.exports' };
