import Battle from '../simulation/battle.ts';
import type { BattleBoard, BattlePlan, WolfData } from '../simulation/battle-contracts.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { Route, Routes, WalkSegment } from '../simulation/route-graph.ts';
import type { TowerType, PiercingLane } from '../simulation/tower-attributes.ts';

export type EvaluationBoard = BattleBoard & { scenario: { map: string; score: number } };
export type ProfileMap = { baseLevel: number; scoreScale: number; wolves: readonly string[]; expectedCounts: readonly number[]; spacing: number; entranceRule: number };
type RosterTower = BattlePlan['roster'][number];
export type TowerGeometry = { x: number; y: number; range: number; minRange?: number; cannon: boolean; guided: boolean; pierceRadius?: number; lanes: readonly PiercingLane[] | null };
type ProfileGroup = {
  air: boolean; count: number; hp: number; speed: number; pressure: number; radius: number;
  fire: number; poison: number; crit: number; frost: number; light: number; beat: number;
  vertigo: number; electric: number; nurses: number; fastFlyers: number; train: number;
};
export type WeightedGroup = ProfileGroup & { weight: number };
export type FiringStep = { segment: WalkSegment; from: number; to: number };
export type FiringPath = { group: WeightedGroup; weight: number; entrance: number; path: Route; steps: FiringStep[]; population: number };
export type QuickInspection = { score: number; keys: Map<GridKey, number>; paths: FiringPath[]; power: number[] };
type Field = { output: Float64Array; cannon: Float64Array; frost: Float64Array; poison: Float64Array };
type Interval = [number, number];
type NumericArray = readonly number[] | Float64Array;
type DamageFactorTower = Pick<RosterTower, 'guided' | 'cannon' | 'lanes' | 'flash' | 'fearChance' | 'lightning' | 'bounceCount' | 'bounceRate' | 'critChance' | 'critBonus' | 'comboShots' | 'comboChance' | 'scatterShots'> & { splashMultiplier?: number };
type ControlFactorTower = Pick<RosterTower, 'cooldown'> & Partial<Pick<RosterTower, 'frostPower' | 'stunChance' | 'stunTime' | 'knockbackChance' | 'knockbackDistance'>>;

const api = (() => {
  'use strict';

  const B = Battle;
  const maps: Readonly<Record<string, ProfileMap & { population: number }>> = B.maps;

  function towerGeometry(board: BattleBoard, type: TowerType, x: number, y: number, gem?: string): TowerGeometry {
    const stat = B.towers[type];
    const effect = gem ? B.gemEffects(type, 1, gem) : null;
    return {
      x, y, range: stat.range / 1000 * (effect?.rangeRate ?? 1), minRange: effect?.minRange ?? .35,
      cannon: type === 'paota', guided: type === 'sandanta',
      pierceRadius: stat.pierceRadius, lanes: stat.pierceHits ? B.piercingLanes(board, x, y) : null,
    };
  }
  const add = (total: number, value: number): number => total + value;
  const sum = (values: NumericArray): number => values instanceof Float64Array
    ? values.reduce(add, 0) : values.reduce(add, 0);

  // A walk segment is one grid step along an axis. Each interval is clipped
  // both to the segment and to the tower's blind spot.
  function axisInterval(origin: number, delta: number, min: number, max: number): Interval {
    if (delta === 0) return origin >= min && origin <= max ? [0, 1] : [1, 0];
    return delta > 0 ? [min - origin, max - origin] : [origin - max, origin - min];
  }

  function rangeIntervals([x, y, dx, dy]: WalkSegment, tower: TowerGeometry, wolfRadius: number): Interval[] {
    const tx = tower.x - x;
    const ty = tower.y - y;
    const inner = tower.minRange === 0 ? 0 : (tower.minRange ?? .35) + wolfRadius;
    if (tower.lanes) {
      const intervals: Interval[] = [];
      const width = tower.pierceRadius! + wolfRadius;
      for (const lane of tower.lanes) {
        const forward = -tx * lane.dx - ty * lane.dy;
        const cross = -tx * lane.dy + ty * lane.dx;
        const [f0, f1] = axisInterval(forward, dx * lane.dx + dy * lane.dy, inner, lane.length);
        const [c0, c1] = axisInterval(cross, dx * lane.dy - dy * lane.dx, -width, width);
        const from = Math.max(0, f0, c0);
        const to = Math.min(1, f1, c1);
        if (from < to) intervals.push([from, to]);
      }
      return intervals.sort(([a], [b]) => a - b);
    }

    const center = tx * dx + ty * dy;
    const perpendicular = tx * dy - ty * dx;
    const outer = tower.range + wolfRadius;
    if (Math.abs(perpendicular) >= outer) return [];
    const reach = Math.sqrt(outer ** 2 - perpendicular ** 2);
    const start = Math.max(0, center - reach);
    const end = Math.min(1, center + reach);
    if (start >= end) return [];
    if (Math.abs(perpendicular) >= inner) return [[start, end]];
    const blind = Math.sqrt(inner ** 2 - perpendicular ** 2);
    return ([[start, Math.min(end, center - blind)], [Math.max(start, center + blind), end]] satisfies Interval[])
      .filter(([from, to]) => from < to);
  }

  function routeMetrics(board: EvaluationBoard, routes: Routes = B.findRoutes(board)) {
    const { roster } = B.prepare(board, routes);
    const map = maps[board.scenario.map];
    const pool = map.wolves.map((id) => B.wolves[id]).filter((wolf) =>
      wolf && wolf.pop <= map.population && wolf.movement !== '飞行');
    const radius = pool.length ? Math.min(...pool.map((wolf) => wolf.width)) / 3000 : 0;
    return routes.ground.map((path) => {
      if (!path) return null;
      const walk = B.walkSegments(path);
      let covered = 0;
      for (const segment of walk) {
        const intervals = roster.flatMap((tower) => rangeIntervals(segment, tower, radius))
          .sort(([a], [b]) => a - b);
        let end = 0;
        for (const [from, to] of intervals) {
          covered += Math.max(0, to - Math.max(from, end));
          end = Math.max(end, to);
        }
      }
      return { steps: walk.length, covered };
    });
  }

  function waveProfile(map: ProfileMap, score: number, entrances: number): WeightedGroup[] {
    const level = Math.sqrt(map.baseLevel + score * map.scoreScale);
    const groups: ProfileGroup[] = [];
    for (const air of [false, true]) {
      const members = map.wolves.map((id, index) => ({ wolf: B.wolves[id], count: map.expectedCounts[index] }))
        .filter(({ wolf, count }) => wolf && count > 0 && (wolf.movement === '飞行') === air);
      const count = sum(members.map((member) => member.count));
      if (!count) continue;
      const mean = (fn: (wolf: WolfData) => number): number => sum(members.map(({ wolf, count }) => count * fn(wolf))) / count;
      const speed = mean((wolf) => wolf.speed) / 1000;
      const hp = mean(({ hp_factor: { a, b, c } }) => Math.max(1, Math.floor(1.3 * (a + b * level + c * level ** 2))));
      groups.push({
        air, count, hp, speed, pressure: count * hp * speed,
        radius: mean((wolf) => wolf.width) / 3000,
        fire: mean((wolf) => wolf.fire), poison: mean((wolf) => wolf.poison),
        crit: mean((wolf) => wolf.crit ?? 1), frost: mean((wolf) => wolf.frost ?? 1),
        light: mean((wolf) => wolf.light ?? 1), beat: mean((wolf) => wolf.beat ?? 1),
        vertigo: mean((wolf) => wolf.vertigo ?? 1), electric: mean((wolf) => Number(!wolf.isolation)),
        nurses: mean((wolf) => Number(wolf.name === '护士狼')),
        fastFlyers: air ? mean((wolf) => Number(wolf.name === '沙漠飞天狼')) : 0,
        train: Math.max(0, count - 1) * speed * map.spacing / (map.entranceRule === 0 ? entrances : 1),
      });
    }
    const total = sum(groups.map((group) => group.pressure));
    return groups.map((group) => ({ ...group, weight: group.pressure / total }));
  }

  function firingPaths(board: BattleBoard, routes: Routes, profile: readonly WeightedGroup[]): FiringPath[] {
    return profile.flatMap((group) => {
      const lanes = group.air ? routes.air : routes.ground;
      const count = lanes.filter(Boolean).length;
      return lanes.flatMap((path, entrance) => {
        if (!path) return [];
        const walk = B.walkSegments(path);
        const steps = walk.map((segment, index) => {
          const [x, y, dx, dy] = segment;
          const from = board.terrain?.[y]?.[x] === 21 ? .5 : 0;
          const to = board.terrain?.[y + dy]?.[x + dx] === 21 ? .5 : index === walk.length - 1 ? .8 : 1;
          return { segment, from, to };
        });
        return [{ group, weight: group.weight / count, entrance, path, steps, population: group.count / count }];
      });
    });
  }

  function coverage(unit: TowerGeometry, { steps, group }: FiringPath, perStep?: Float64Array | null): number {
    let length = 0;
    let previousEnd: number | undefined;
    for (let index = 0; index < steps.length; index++) {
      const { segment, from, to } = steps[index];
      let coveredUntil = from;
      for (const [enter, leave] of rangeIntervals(segment, unit, group.radius)) {
        const start = Math.max(coveredUntil, enter);
        const end = Math.min(to, leave);
        if (end <= start) continue;
        length += end - start;
        if (perStep) perStep[index] += end - start;
        // The tail of the wolf group can remain in range while the head leaves it.
        if (previousEnd !== undefined) length += Math.min(group.train, Math.max(0, index + start - previousEnd));
        previousEnd = index + end;
        coveredUntil = end;
      }
    }
    return length;
  }

  function canHit(unit: TowerGeometry, group: ProfileGroup): boolean {
    return !group.air || (!unit.cannon && !unit.lanes);
  }

  function exposure(unit: TowerGeometry, path: FiringPath, perStep?: Float64Array | null): number {
    if (!canHit(unit, path.group)) return 0;
    return coverage(unit, path, perStep) * (path.group.air && unit.guided ? 2 : 1);
  }

  function stepCoverage(unit: TowerGeometry, path: FiringPath): Float64Array {
    const steps = new Float64Array(path.steps.length);
    if (canHit(unit, path.group)) coverage(unit, path, steps);
    return steps;
  }

  function fieldScore(paths: readonly FiringPath[], values: NumericArray): number {
    if (!paths.length) return 0;
    let mean = 0;
    let floor = 0;
    let previous: WeightedGroup | undefined;
    let minimum: number;
    for (let index = 0; index < paths.length; index++) {
      const { group, weight } = paths[index];
      if (group !== previous) {
        if (previous) floor += previous.weight * minimum!;
        previous = group;
        minimum = values[index];
      }
      minimum = Math.min(minimum!, values[index]);
      mean += weight * values[index];
    }
    return .6 * mean + .4 * (floor + previous!.weight * minimum!);
  }

  function applyPoison(unit: RosterTower, group: ProfileGroup, path: FiringPath, fractions: Float64Array, ticks: Float64Array, owners: Int32Array, owner: number): void {
    const damage = unit.damage * unit.poison * group.poison;
    const travel = unit.poisonTime * group.speed;
    for (let from = 0; from < fractions.length; from++) {
      const fraction = fractions[from];
      if (!fraction) continue;
      const strength = damage * Math.min(1, fraction / (unit.cooldown * group.speed));
      for (let step = from; step < ticks.length && step < from + travel; step++) {
        const remaining = Math.min(1, from + travel - step);
        const live = path.steps[step].to - path.steps[step].from;
        const amount = strength * remaining * live;
        if (amount <= ticks[step]) continue;
        ticks[step] = amount;
        owners[step] = owner;
      }
    }
  }

  function damageFactor(unit: DamageFactorTower, group: ProfileGroup, population: number): number {
    const density = Math.min(2, Math.max(0, population - 1));
    const splash = unit.splashMultiplier ?? .5;
    let targets = unit.guided ? 1 + .5 * density : unit.cannon ? 1 + .7 * splash * density
      : unit.lanes ? 1 + .25 * density : 1;
    if (unit.scatterShots) targets = 1 + unit.scatterShots * (.15 + .2 * density);
    if (unit.flash) return Math.max(1, population) * group.light;
    let factor = targets * (1 + unit.fearChance);
    if (unit.lightning) {
      factor *= group.electric;
      for (let bounce = 1; bounce <= unit.bounceCount && bounce < population; bounce++) {
        factor += Math.min(1, population - bounce) * (unit.bounceRate * group.electric) ** bounce * group.electric;
      }
    }
    if (unit.critChance) factor *= 1 + Math.min(1, unit.critChance * group.crit) * unit.critBonus;
    if (unit.comboShots) factor *= 1 + unit.comboChance * unit.comboShots;
    return factor;
  }

  function controlFactor(unit: ControlFactorTower, group: ProfileGroup): number {
    const frost = (unit.frostPower ?? 0) ** .25 * .03 * group.frost;
    const stun = Math.min(1, (unit.stunChance ?? 0) * group.vertigo) * (unit.stunTime ?? 0) * group.vertigo;
    const knockback = Math.min(1, (unit.knockbackChance ?? 0) * group.beat)
      * (5 + (unit.knockbackDistance ?? 0) * group.beat / group.speed);
    return Math.min(.75, frost + (stun + knockback) / unit.cooldown);
  }

  function pathPower(roster: readonly RosterTower[], path: FiringPath) {
    const { group, steps, population } = path;
    const requiredHP = Math.max(1, group.hp * population);
    const powerByTower = new Float64Array(roster.length);
    const burnByTower = new Float64Array(roster.length);
    const controlByTower = new Float64Array(roster.length);
    const poisonTicks = new Float64Array(steps.length);
    const poisonOwners = new Int32Array(steps.length);
    for (let index = 0; index < roster.length; index++) {
      const unit = roster[index];
      if (!canHit(unit, group)) continue;
      const fractions = unit.poison ? new Float64Array(steps.length) : null;
      const distance = coverage(unit, path, fractions);
      if (!distance) continue;
      const shots = distance / (group.speed * unit.cooldown);
      const factor = damageFactor(unit, group, population);
      const airMultiplier = group.air && unit.guided ? 2 : 1;
      powerByTower[index] = shots * (unit.damage * airMultiplier * factor + (unit.cursePower ?? 0));
      // Burning adds energy on hit and deals damage proportional to its square root.
      burnByTower[index] = distance * shots * factor / (1 + unit.fearChance) * unit.firePower / (25 * group.speed);
      controlByTower[index] = distance / steps.length * controlFactor(unit, group);
      if (fractions) applyPoison(unit, group, path, fractions, poisonTicks, poisonOwners, index);
    }
    poisonTicks.forEach((amount, step) => {
      if (amount) powerByTower[poisonOwners[step]] += amount * Math.max(1, population) / (25 * group.speed);
    });
    const burnEnergy = sum(burnByTower);
    const burnScale = burnEnergy ? group.fire * Math.sqrt(Math.max(1, population) / burnEnergy) : 0;
    const totalControl = sum(controlByTower);
    for (let index = 0; index < roster.length; index++) {
      powerByTower[index] = (powerByTower[index] + burnByTower[index] * burnScale) / requiredHP;
    }
    if (totalControl > 0) {
      const gain = sum(powerByTower) / (1.5 + totalControl);
      for (let index = 0; index < roster.length; index++) powerByTower[index] += controlByTower[index] * gain;
    }
    return { power: sum(powerByTower), powerByTower };
  }

  function create(board: EvaluationBoard, map: ProfileMap) {
    const endpoints = board.terrain?.flat().filter((tile) => tile === 31).length ?? 1;
    const profile = waveProfile(map, board.scenario.score, endpoints);
    const cachedPaths = new WeakMap<Routes, FiringPath[]>();
    const cachedFields = new WeakMap<BattleBoard, Field[]>();
    function paths(candidate: BattleBoard, routes: Routes): FiringPath[] {
      if (!cachedPaths.has(routes)) cachedPaths.set(routes, firingPaths(candidate, routes, profile));
      return cachedPaths.get(routes)!;
    }

    function fields(candidate: BattleBoard, routes: Routes, omittedPoison?: GridKey): Field[] {
      if (!omittedPoison && cachedFields.has(candidate)) return cachedFields.get(candidate)!;
      const { roster } = B.prepare(candidate, routes);
      const result = paths(candidate, routes).map((path) => {
        const { group, population, steps } = path;
        const output = new Float64Array(steps.length);
        const cannon = new Float64Array(steps.length);
        const frost = new Float64Array(steps.length);
        const poison = new Float64Array(steps.length);
        const owners = new Int32Array(steps.length);
        for (const unit of roster) {
          const fractions = stepCoverage(unit, path);
          const damage = unit.damage * damageFactor(unit, group, population)
            * (group.air && unit.guided ? 2 : 1) / unit.cooldown;
          const slow = unit.frostPower ** .25 * .03 * group.frost;
          for (const [index, fraction] of fractions.entries()) {
            output[index] += fraction * damage;
            if (unit.cannon) cannon[index] += fraction * damage;
            frost[index] = Math.max(frost[index], fraction * slow);
          }
          if (unit.poison && B.cellKey(unit.x, unit.y) !== omittedPoison) {
            applyPoison(unit, group, path, fractions, poison, owners, 0);
          }
        }
        return { output, cannon, frost, poison };
      });
      if (!omittedPoison) cachedFields.set(candidate, result);
      return result;
    }

    function inspect(candidate: BattleBoard, routes: Routes, roster: readonly RosterTower[] = B.prepare(candidate, routes).roster): QuickInspection {
      const walks = paths(candidate, routes);
      const keys = new Map(Object.keys(candidate.cells).map((key) => [key, 0]));
      const estimates = walks.map((path) => pathPower(roster, path));
      const power = estimates.map((estimate) => estimate.power);
      const saturated = power.map((value) => value / (1 + value));
      const score = saturated.length ? .8 * fieldScore(walks, saturated) + .2 * Math.min(...saturated) : 0;
      for (let index = 0; index < roster.length; index++) {
        const { x, y } = roster[index];
        const value = sum(estimates.map(({ power, powerByTower }, lane) =>
          walks[lane].weight * powerByTower[index] / (1 + power) ** 2));
        keys.set(B.cellKey(x, y), value);
      }

      // Preserve useful supports during destroy operations. A duplicate aura of
      // the same category only contributes if it is stronger than its neighbors.
      const supports = Object.entries(candidate.cells).filter(([, cell]) => B.supports[cell.type]?.kind);
      for (const [key, cell] of supports) {
        const support = B.supports[cell.type]!;
        const point = B.position(key);
        let value = 0;
        for (const { x, y } of roster) {
          if (!B.inAura(support, ...point, x, y)) continue;
          let fallback = 1;
          for (const [otherKey, otherCell] of supports) {
            const other = B.supports[otherCell.type]!;
            if (otherKey !== key && other.kind === support.kind && B.inAura(other, ...B.position(otherKey), x, y)) {
              fallback = Math.max(fallback, other.multiplier);
            }
          }
          value += keys.get(B.cellKey(x, y))! * Math.max(0, 1 - fallback / support.multiplier);
        }
        keys.set(key, value);
      }
      return { score, keys, paths: walks, power };
    }

    return { profile, inspect, exposure, paths, stepCoverage, fields };
  }

  const api = { create, routeMetrics, fieldScore, towerGeometry, damageFactor, controlFactor };
  return api;
})();
export { api as default, api as SolverEvaluation, api as 'module.exports' };
