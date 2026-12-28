import Battle from '../simulation/battle.ts';
import SolverEvaluation from './solver-evaluation.ts';
import { focusWeight } from './solver-threats.ts';
import type { Focus } from './solver-threats.ts';
import { observedPaths, targetedSwaps } from './solver-reinforcement.ts';
import SolverTopology from './solver-topology.ts';
import { towerCost, levelOne, towerEntries, resizeUpgrade, strongerTowers, remainingGems, matchGems,
  gemSwaps, gemPolish, economies, economyVariants, fund, improveByBudget, budgetVariants, wallReassignments } from './resource-neighborhoods.ts';
import type { Building, TowerCell, TowerType, SupportType, SupportStat } from '../simulation/tower-attributes.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { Routes, Route } from '../simulation/route-graph.ts';
import type { EvaluationBoard, QuickInspection, TowerGeometry, FiringPath } from './solver-evaluation.ts';
import type SolverAlnsPolicy from './solver-alns-policy.ts';

type Evaluation = ReturnType<typeof SolverEvaluation.create>;
export type NeighborhoodCaps = { silver: number; gems: Readonly<Record<string, number>>; supports?: boolean };
export type NeighborhoodEntry = { board: EvaluationBoard; routes: Routes; cost: number; quick: QuickInspection; focus?: Focus };
export type NeighborhoodContext = { caps: NeighborhoodCaps; next: () => number;
  positions: readonly (readonly [GridKey, number, number])[]; evaluation: Evaluation; canUseRoutes: (routes: Routes) => unknown;
  checkpoint?: () => unknown; refining?: boolean; adaptive?: boolean };
type DestroyPolicy = Pick<ReturnType<ReturnType<typeof SolverAlnsPolicy.createController>['settings']>, 'wall' | 'tower' | 'trials' | 'candidates'>;
type PartialLayout = NeighborhoodEntry & { removedWalls: number; removedTowers: number };
type Proposal = Iterable<EvaluationBoard> | Promise<Iterable<EvaluationBoard>>;
type Eligibility = (entry: NeighborhoodEntry) => boolean;
type SimplePropose = (entry: NeighborhoodEntry, round: number) => Proposal;
export type RefinementOperator = { propose: SimplePropose };
export type CompositeOperator = RefinementOperator & { name: string; joint?: false; eligible?: Eligibility };
export type JointResult = { candidates: Iterable<EvaluationBoard>; removedWalls: number; removedTowers: number };
export type JointOperator = { name: string; joint: true; eligible: Eligibility; propose: (entry: NeighborhoodEntry, round: number, policy: DestroyPolicy) => Promise<JointResult> };
export type NeighborhoodOperator = CompositeOperator | JointOperator;
type Pair = [string, string, Eligibility, (entry: NeighborhoodEntry, policy: DestroyPolicy) => PartialLayout | null, (partial: PartialLayout, policy: DestroyPolicy) => Proposal];
type Measure = (tower: TowerGeometry, path: FiringPath, index: number) => number;
type Adjust = (value: number, tower: TowerGeometry) => number;
type SiteOptions = { targets?: FiringPath[]; airOnly?: boolean; groundOnly?: boolean; shared?: boolean; accept?: (key: GridKey) => boolean; gem?: string; measure?: Measure; adjust?: Adjust };
type TowerLevel = number | 'budget';
type Edits = Record<GridKey, Building | null>;
function supportEntries(): [SupportType, SupportStat][] {
  return Object.entries(Battle.supports).filter((entry): entry is [SupportType, SupportStat] => entry[1] !== undefined);
}
function isRoute(path: Route | null): path is Route { return path !== null; }
function isTower(cell: Building): cell is TowerCell { return Object.hasOwn(Battle.towers, cell.type); }
function present<T>(value: T | null | undefined): value is T { return value != null; }

const api = (() => {
  'use strict';

  const B = Battle;
  const add = (total: number, value: number) => total + value;
  const sum = (values: readonly number[] | Float64Array): number => values instanceof Float64Array ? values.reduce(add, 0) : values.reduce(add, 0);

  function create(context: NeighborhoodContext & { refining: true }): RefinementOperator[];
  function create(context: NeighborhoodContext & { refining?: false; adaptive?: false }): CompositeOperator[];
  function create(context: NeighborhoodContext & { refining?: false }): NeighborhoodOperator[];
  function create({ caps, next, positions, evaluation, canUseRoutes, checkpoint, refining = false, adaptive = false }: NeighborhoodContext): RefinementOperator[] | NeighborhoodOperator[] {
    const { towerGeometry } = SolverEvaluation;
    const pick = <T,>(values: readonly T[], count = values.length): T | undefined => values[Math.floor(next() * Math.min(count, values.length))];
    const randomized = <T,>(values: readonly T[], count: number): T[] => values.map((value) => ({ value, roll: next() }))
      .sort((a, b) => a.roll - b.roll).slice(0, count).map(({ value }) => value);

    const emptyOrWall = (board: EvaluationBoard, key: GridKey) => !board.cells[key] || board.cells[key].type === 'wall';
    const isBlueSocket = (cell: TowerCell) => cell.type === 'xiangqianta' && cell.gem?.startsWith('lan');

    function rankSites(entry: NeighborhoodEntry, type: TowerType, { airOnly = false, groundOnly = false, shared = false,
      accept = () => true, gem, measure = (tower, path) => evaluation.exposure(tower, path),
      adjust = (value) => value, targets }: SiteOptions = {}) {
      const { board, quick } = entry;
      const paths = targets ? targets.map((path, index) => ({ path, index, weight: path.weight }))
        : quick.paths.map((path, index) => ({
          path, index, weight: path.weight * (.25 + .75 / (1 + quick.power[index]))
            * (entry.focus ? 1 + 5 * focusWeight(entry.focus, path) : 1),
        })).filter(({ path }) => (!airOnly || path.group.air) && (!groundOnly || !path.group.air));
      return positions.filter(([key]) => accept(key)).map(([key, x, y]) => {
        const tower = towerGeometry(board, type, x, y, gem);
        const values = paths.map(({ path, index, weight }) => measure(tower, path, index) * weight);
        const common = shared && values.length > 1 ? .55 * values.length * Math.min(...values) : 0;
        const value = adjust(sum(values) + common, tower);
        // Replacing a wall keeps the known route intact.
        return { key, value: value * (board.cells[key]?.type === 'wall' ? 1.04 : 1) };
      }).filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
    }

    async function rebuildMaze(entry: NeighborhoodEntry, iteration: number): Promise<EvaluationBoard[]> {
      const { board, cost } = entry;
      if (!positions.length || !entry.routes.ground.some(Boolean) || caps.silver < B.wallCost) return [];
      const walls = Object.keys(board.cells).filter((key) => board.cells[key].type === 'wall');
      const core = strongerTowers(entry)[0]?.[0];
      const anchor = B.position((iteration % 2 ? core : pick(walls)) ?? positions[0][0]);
      const near = (key: GridKey) => {
        const [x, y] = B.position(key);
        return Math.abs(anchor[0] - x) + Math.abs(anchor[1] - y);
      };
      const removed = iteration % 3 === 0 ? [] : walls.sort((a, b) => near(a) - near(b))
        .slice(0, 2 + iteration % 4);
      const cells = { ...board.cells };
      for (const key of removed) delete cells[key];
      const opened = { ...board, cells };
      const upgrades = towerEntries(board).some(([, cell]) => cell.level > 1);
      const room = caps.silver - cost + removed.length * B.wallCost;
      const maxWalls = Math.min(8, Math.floor(room / B.wallCost) + (upgrades ? 4 : 0));
      const cuts = maxWalls > 0
        ? await SolverTopology.cuts(opened, maxWalls, next, canUseRoutes, checkpoint) : [];
      const proposals: EvaluationBoard[] = [];
      for (const [index, cut] of cuts.entries()) {
        const edits: Edits = Object.fromEntries(removed.map((key) => [key, null]));
        for (const key of cut) edits[key] = { type: 'wall' };
        const proposal = fund(entry, caps, edits);
        if (!proposal) continue;
        proposals.push(proposal);
        if (!core || index >= 4) continue;
        // Any new wall can also carry a tower. Moving the core to that spot
        // preserves the detour and lets it shoot into the new corridor.
        const paths = evaluation.paths(proposal, B.findRoutes(proposal));
        const cell = proposal.cells[core];
        if (!isTower(cell)) throw Error('Core cell is not a tower');
        const coverage = (key: GridKey) => {
          const tower = towerGeometry(proposal, cell.type, ...B.position(key), cell.gem);
          return sum(paths.map((path) => path.weight * evaluation.exposure(tower, path)));
        };
        const [site] = cut.map((key) => ({ key, value: coverage(key) })).sort((a, b) => b.value - a.value);
        if (site.value > 0) proposals.push({ ...proposal, cells: {
          ...proposal.cells, [core]: { type: 'wall' }, [site.key]: cell,
        } });
      }
      // Close a nearby shortcut after opening walls, even when the new route
      // has the same length. The normal evaluator ranks the changed exposure.
      if (removed.length) {
        const paths = B.findRoutes(opened).ground.filter(isRoute);
        const shortcuts = [...new Set(paths.flatMap((path) => path.map(([x, y]) => B.cellKey(x, y))))]
          .filter((key) => !removed.includes(key) && !cells[key] && B.canBuild(board, ...B.position(key)))
          .sort((a, b) => near(a) - near(b));
        for (const key of shortcuts.slice(0, 5)) {
          const edits: Edits = Object.fromEntries(removed.map((old) => [old, null]));
          edits[key] = { type: 'wall' };
          const proposal = fund(entry, caps, edits);
          if (proposal) proposals.push(proposal);
        }
      }
      if (removed.length) proposals.push(opened);
      return proposals;
    }

    function concentrate(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board } = entry;
      const towers = strongerTowers(entry);
      if (!towers.length) return [];
      const core = pick(towers, 3)!;
      const auxiliary = pick(towers.filter((item) => item !== core).reverse(), 4);
      const proposals: EvaluationBoard[] = [];
      const options = (from: GridKey, cell: TowerCell) => {
        const airOnly = cell.type === 'sandanta' && entry.quick.paths.some(({ group }) => group.air);
        const groundOnly = !airOnly && entry.quick.paths.some(({ group }) => !group.air);
        return rankSites(entry, cell.type, { gem: cell.gem, airOnly, groundOnly, shared: true, accept: (key) => {
          const old = board.cells[key];
          return key !== from && (!old || old.type === 'wall' || Object.hasOwn(B.towers, old.type));
        } });
      };
      const [from, cell] = core;
      const sites = options(from, cell);
      for (const { key: to } of [...sites.slice(0, 3), ...randomized(sites.slice(3, 12), 2)]) {
        const old = board.cells[to] ?? null;
        const moved = fund(entry, caps, { [from]: old, [to]: cell });
        if (moved) proposals.push(moved);
        if (!old) {
          const stayed = fund(entry, caps, { [from]: { type: 'wall' }, [to]: cell });
          if (stayed) proposals.push(stayed);
        }
      }
      if (auxiliary && sites.length) {
        const [other, backup] = auxiliary;
        const to = sites.find(({ key }) => key !== other && (!board.cells[key] || board.cells[key].type === 'wall'));
        const pair = options(other, backup).find(({ key }) =>
          key !== from && key !== to?.key && (!board.cells[key] || board.cells[key].type === 'wall'));
        if (to && pair) {
          const moved = fund(entry, caps, {
            [from]: board.cells[to.key] ?? null, [to.key]: cell,
            [other]: board.cells[pair.key] ?? null, [pair.key]: backup,
          });
          if (moved) proposals.push(moved);
        }
      }
      return proposals;
    }

    function addTower(entry: NeighborhoodEntry, key: GridKey, type: TowerType, gem: string, levels: readonly TowerLevel[]): EvaluationBoard[] {
      const tower = levelOne(type, gem);
      return levels.map((level) => {
        if (typeof level === 'number' && Number.isInteger(level)) {
          return fund(entry, caps, { [key]: { ...tower, level } });
        }
        const trial = fund(entry, caps, { [key]: tower });
        return trial && (improveByBudget({ board: trial, cost: B.budget(trial.cells).total }, caps, key) ?? trial);
      }).filter(present);
    }

    async function reinforceWeakPath(entry: NeighborhoodEntry): Promise<EvaluationBoard[]> {
      const { board, quick, cost } = entry;
      const focus = entry.focus!;
      const actual = observedPaths(entry);
      const paths = actual.length ? actual : quick.paths.flatMap(path => {
        const weight = focusWeight(focus, path);
        return weight ? [{ ...path, weight }] : [];
      });
      const coverage = (key: GridKey, cell: TowerCell) => {
        const tower = towerGeometry(board, cell.type, ...B.position(key), cell.gem);
        return sum(paths.map(path => evaluation.exposure(tower, path) * path.weight));
      };
      const affected = towerEntries(board).map(([key, cell]) => ({ key, cell, score: coverage(key, cell) }))
        .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
      const room = caps.silver - cost;
      const proposals = actual.length ? (await targetedSwaps(entry, evaluation, undefined, checkpoint)).slice(0, 6) : [];
      if (actual.length && caps.supports && affected.length) {
        // Use the existing aura/limit/funding rules with the value of towers
        // that can actually reach the escaping units.
        const keys = new Map(affected.map(({ key, score }) => [key, score * (quick.keys.get(key) ?? 0)]));
        proposals.push(...reinforce({ ...entry, quick: { ...quick, keys } }).slice(0, 2));
      }
      for (const { key } of affected.filter(({ cell }) => cell.level < B.towers[cell.type].lev_max).slice(0, 6)) {
        for (const share of [.45, 1]) {
          const trial = improveByBudget(entry, { ...caps, silver: cost + Math.floor(room * share) }, key);
          if (trial) proposals.push(trial);
        }
      }
      // Level-capped towers can still benefit from gem changes.
      for (const { key, cell } of affected.slice(0, 6)) {
        proposals.push(...[...matchGems(board, caps, [[key, cell]], false)].slice(0, 2));
      }
      const hasAir = paths.some(({ group }) => group.air);
      const hasGround = paths.some(({ group }) => !group.air);
      const goods = B.availableGems(remainingGems(board, caps));
      const gemChoices = [...new Set(['', goods.find((gem) => gem.startsWith('lv')),
        goods.find((gem) => gem.startsWith('lan')), goods.find((gem) => gem.startsWith('hong'))])].filter((gem) => gem !== undefined);
      for (const type of (hasAir && !hasGround ? ['sandanta', 'shaota'] : ['shaota', 'paota', 'sandanta']) as TowerType[]) {
        for (const gem of gemChoices) {
          const sites = rankSites(entry, type, { gem, targets: paths, accept: key => emptyOrWall(board, key) });
          for (const { key } of sites.slice(0, 3)) {
            proposals.push(...addTower(entry, key, type, gem, ['budget']));
          }
        }
      }
      return proposals;
    }

    function frostAndCannons(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, quick, routes } = entry;
      const fields = evaluation.fields(board, routes);
      const available = B.availableGems(remainingGems(board, caps));
      const ice = towerEntries(board).filter(([, cell]) => isBlueSocket(cell));
      const eligible = (key: GridKey) => emptyOrWall(board, key);
      const fronts: Measure = (tower, path, index) => sum(evaluation.stepCoverage(tower, path).map((coverage, step) => {
        const field = fields[index];
        const nearby = Math.min(step + 1, field.output.length - 1);
        const fire = field.output[step] + field.output[nearby] + field.cannon[nearby];
        return coverage * (.2 + Math.log1p(fire)) / (1 + 6 * field.frost[step]);
      })) * path.group.frost;
      const proposals: EvaluationBoard[] = [];
      const gem = available.find((item) => item.startsWith('lan'));
      if (gem) {
        const sites = rankSites(entry, 'xiangqianta', { gem, accept: eligible, measure: fronts, shared: true });
        for (const { key } of sites.slice(0, 2)) {
          proposals.push(...addTower(entry, key, 'xiangqianta', gem, [1, 20, 40]));
          const control = towerGeometry(board, 'xiangqianta', ...B.position(key), gem);
          const overlap = quick.paths.map((path) => evaluation.stepCoverage(control, path));
          const shell = available.find((item) => item.startsWith('hei')) ?? '';
          const [site] = rankSites(entry, 'paota', { gem: shell, groundOnly: true, shared: true,
            accept: (spot) => spot !== key && eligible(spot), measure: (tower, path, index) =>
              sum(evaluation.stepCoverage(tower, path).map((amount, step) =>
                amount * (overlap[index][step] + .5 * (overlap[index][step - 1] ?? 0)))),
          });
          if (site) {
            const gun = resizeUpgrade(levelOne('paota', shell), .3 * caps.silver);
            const paired = fund(entry, caps, { [key]: levelOne('xiangqianta', gem), [site.key]: gun })
              ?? fund(entry, caps, { [key]: levelOne('xiangqianta', gem), [site.key]: levelOne('paota', shell) });
            if (paired) proposals.push(paired);
          }
        }
      }
      const cannon = available.find((item) => item.startsWith('hei')) ?? '';
      if (ice.length) {
        const sites = rankSites(entry, 'paota', { gem: cannon, groundOnly: true, shared: true, accept: eligible,
          measure: (tower, path, index) => sum(evaluation.stepCoverage(tower, path).map((amount, step) =>
            amount * (fields[index].frost[step] + .5 * (fields[index].frost[step - 1] ?? 0)))),
        });
        for (const { key } of sites.slice(0, 2)) proposals.push(...addTower(entry, key, 'paota', cannon, [1, 'budget']));
      }
      return proposals;
    }

    function spreadPoison(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, routes } = entry;
      const stock = B.availableGems(remainingGems(board, caps));
      const freeGem = stock.find((gem) => gem.startsWith('lv'));
      const source = strongerTowers(entry).reverse().find(([, cell]) => cell.gem?.startsWith('lv'));
      const proposals: EvaluationBoard[] = [];
      const eligible = (key: GridKey) => emptyOrWall(board, key);
      const gaps = (omitted?: GridKey): Measure => {
        const fields = evaluation.fields(board, routes, omitted);
        return (tower, path, index) => sum(evaluation.stepCoverage(tower, path).map((coverage, step) => {
          const poison = fields[index].poison;
          const ahead = Math.min(step + 1, poison.length - 1);
          return coverage * (.1 + 1 / (1 + poison[step]) + .5 / (1 + poison[ahead]));
        })) * path.group.poison;
      };
      if (freeGem) {
        const measure = gaps();
        for (const type of ['shaota', 'paota', 'sandanta'] as const) {
          const sites = rankSites(entry, type, { gem: freeGem, groundOnly: type === 'paota',
            airOnly: type === 'sandanta', accept: eligible, measure });
          for (const { key } of sites.slice(0, 2)) {
            proposals.push(...addTower(entry, key, type, freeGem, [1, 'budget']));
          }
        }
      }
      if (source) {
        const [from, cell] = source;
        const sites = rankSites(entry, cell.type, { gem: cell.gem, accept: eligible, measure: gaps(from) });
        for (const { key } of sites.slice(0, 3)) {
          const moved = fund(entry, caps, { [from]: board.cells[key] ?? null, [key]: cell });
          if (moved) proposals.push(moved);
        }
      }
      return proposals;
    }

    function reinforceAir(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, quick, routes } = entry;
      const ground = quick.paths.filter(({ group }) => !group.air);
      const fields = evaluation.fields(board, routes);
      const eligible = (key: GridKey) => emptyOrWall(board, key);
      const goods = B.availableGems(remainingGems(board, caps));
      const proposals: EvaluationBoard[] = [];
      for (const gem of ['', ...goods]) {
        const black = gem.startsWith('hei');
        const poison = gem.startsWith('lv');
        const measure: Measure = (tower, path, index) => {
          const { group } = path;
          const fractions = evaluation.stepCoverage(tower, path);
          return sum(fractions.map((coverage, step) => {
            const progress = step / Math.max(1, fractions.length - 1);
            const finish = black ? group.nurses * .35 * Math.log1p(fields[index].output[step]) : 0;
            const earlyPoison = poison ? (1 - progress) * group.fastFlyers * group.poison : 0;
            return coverage * (1 + finish + earlyPoison);
          }));
        };
        const adjust: Adjust = (value, tower) => {
          const competition = sum(ground.map((path) => path.weight * evaluation.exposure(tower, path)));
          return value / (1 + (black ? .5 : .15) * competition);
        };
        const sites = rankSites(entry, 'sandanta', { gem, airOnly: true, accept: eligible, measure, adjust });
        for (const { key } of sites.slice(0, 2)) {
          proposals.push(...addTower(entry, key, 'sandanta', gem, gem.startsWith('lan') ? [1] : [1, 'budget']));
        }
      }
      // Existing scattered fire can be refitted without closing any new cells.
      const scatter = strongerTowers(entry).find(([, cell]) => cell.type === 'sandanta');
      if (scatter) proposals.push(...matchGems(board, caps, [scatter], true));
      return proposals;
    }

    function addFirepower(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, quick } = entry;
      const eligible = (key: GridKey) => emptyOrWall(board, key);
      const types: TowerType[] = ['shaota', 'paota', 'bodongta', 'xiangqianta'];
      const available = remainingGems(board, caps);
      const proposals: EvaluationBoard[] = [];
      const gems = B.availableGems(available);
      for (const type of types) {
        const legacy = gems.filter((gem) => /^(hong|lv)/.test(gem));
        const preferred = (type === 'xiangqianta' ? legacy[0] : legacy.at(-1)) ?? '';
        const options = [preferred, ...gems.filter((gem) => !/^(hong|lv)/.test(gem))];
        for (const [index, gem] of options.entries()) {
          if (type === 'xiangqianta' && !gem) continue;
          const groundOnly = quick.paths.some(({ group }) => !group.air);
          const sites = rankSites(entry, type, { groundOnly, accept: eligible, gem, shared: true });
          const area = type === 'paota' || (type === 'xiangqianta' && gem.startsWith('huang'));
          const single = type === 'shaota';
          const measure: Measure = (tower, path) => {
            const fractions = evaluation.stepCoverage(tower, path);
            const offset = (step: number) => step / Math.max(1, fractions.length - 1);
            return sum(fractions.map((amount, step) => amount * (1 + (area ? 1 - offset(step) : offset(step)))));
          };
          const staged = groundOnly && (area || single) ?
            rankSites(entry, type, { groundOnly, accept: eligible, gem, shared: true, measure })[0] : undefined;
          for (const key of new Set([...sites.slice(0, index === 0 ? 2 : 1).map((site) => site.key), staged?.key])) {
            if (key) proposals.push(...addTower(entry, key, type, gem, ['budget']));
          }
        }
      }
      return proposals;
    }

    function redistribute(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, cost } = entry;
      const towers = strongerTowers(entry);
      if (!towers.length) return [];
      const proposals = [...economies(entry)];
      const recipient = towers.find(([, cell]) => cell.level < B.towers[cell.type].lev_max);
      if (!recipient) return proposals;
      const [core, strongest] = recipient;
      const weakest = towers.reverse().filter(([key]) => key !== core);
      const donors = weakest.filter(([, cell]) => cell.level > 1);
      const grow = improveByBudget(entry, caps, core);
      if (grow) proposals.push(grow);
      for (const count of [1, 2, 4]) {
        const choices = donors.slice(0, count);
        if (choices.length < count) continue;
        const cells = { ...board.cells };
        let silver = caps.silver - cost;
        for (const [key, cell] of choices) {
          const reduced = { ...cell, level: Math.max(1, Math.floor(cell.level * .65)) };
          cells[key] = reduced;
          silver += towerCost(cell) - towerCost(reduced);
        }
        const upgraded = resizeUpgrade(strongest, towerCost(strongest) + silver);
        if (upgraded.level > strongest.level) {
          cells[core] = upgraded;
          proposals.push({ ...board, cells });
        }
      }
      for (const [key, cell] of weakest.slice(0, 2)) {
        const replacement: EvaluationBoard = { ...board, cells: { ...board.cells, [key]: { type: 'wall' } } };
        const freed = towerCost(cell) - B.wallCost;
        proposals.push(replacement);
        const developed = improveByBudget({ board: replacement, cost: cost - freed }, caps, core);
        if (developed) proposals.push(developed);
      }
      return proposals;
    }

    function gemCoverage(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board } = entry;
      const towers = strongerTowers(entry);
      if (!towers.length) return [];
      const proposals = [...gemPolish(entry, caps)];
      const strong = pick(towers, 3)!;
      const different = towers.filter(([, cell]) => cell.gem !== strong[1].gem);
      const other = pick(different, 5);
      const selected = randomized(proposals, 6);
      const sites = other ? [strong, other] : [strong];
      if (other) {
        const [a, left] = strong;
        const [b, right] = other;
        if ((left.type !== 'xiangqianta' || right.gem) && (right.type !== 'xiangqianta' || left.gem)) {
          selected.push({ ...board, cells: { ...board.cells,
            [a]: { ...left, gem: right.gem || '' }, [b]: { ...right, gem: left.gem || '' } } });
        }
      }
      selected.push(...randomized([...matchGems(board, caps, sites, true)], 4));
      return selected;
    }

    function reinforce(entry: NeighborhoodEntry): EvaluationBoard[] {
      const { board, quick } = entry;
      const towers = towerEntries(board);
      const supports = supportEntries().filter(([, support]) => support.kind && support.price <= caps.silver);
      const installed = Object.entries(board.cells).filter(([, cell]) => Object.hasOwn(B.supports, cell.type));
      const proposals: EvaluationBoard[] = [];
      for (const [type, support] of supports) {
        if (support.limit !== null && installed.filter(([, cell]) => cell.type === type).length >= support.limit) continue;
        const targets = towers.map(([key]) => ({ key, spot: B.position(key) })).filter(({ spot }) =>
          !installed.some(([key, cell]) => {
            const current = B.supports[cell.type]!;
            return current.kind === support.kind && current.multiplier >= support.multiplier
              && B.inAura(current, ...B.position(key), ...spot);
          }));
        const sites = positions.filter(([key]) => !board.cells[key] || board.cells[key].type === 'wall')
          .map(([key, x, y]) => ({
            key, gain: sum(targets.filter(({ spot }) => B.inAura(support, x, y, ...spot))
              .map(({ key: target }) => quick.keys.get(target) ?? 0)),
          })).filter(({ gain }) => gain > 0).sort((a, b) => b.gain - a.gain);
        for (const { key } of sites.slice(0, 2)) {
          const trial = fund(entry, caps, { [key]: { type } });
          if (trial) proposals.push(trial);
        }
      }
      // Relocation remains available even when the type limit is reached.
      // Rank by unique aura contribution; shared validation and simulation
      // decide whether the proposed layout is legal and useful.
      for (const [from, cell] of installed) {
        const support = B.supports[cell.type]!;
        if (!support.kind) continue;
        const otherAuras = installed.filter(([key, other]) =>
          key !== from && B.supports[other.type]!.kind === support.kind);
        const gainAt = (x: number, y: number, swappedKey?: GridKey) => sum(towers.map(([key]) => {
          const spot = B.position(key === swappedKey ? from : key);
          if (!B.inAura(support, x, y, ...spot)) return 0;
          const fallback = otherAuras.reduce((best, [otherKey, other]) => {
            const aura = B.supports[other.type]!;
            return B.inAura(aura, ...B.position(otherKey), ...spot)
              ? Math.max(best, aura.multiplier) : best;
          }, 1);
          return (quick.keys.get(key) ?? 0) * Math.max(0, 1 - fallback / support.multiplier);
        }));
        const before = gainAt(...B.position(from));
        const sites = positions.filter(([key]) => key !== from &&
          (!board.cells[key] || board.cells[key].type === 'wall' || Object.hasOwn(B.towers, board.cells[key].type)))
          .map(([key, x, y]) => ({ key, gain: gainAt(x, y, key) - before }))
          .filter(({ gain }) => gain > 0).sort((a, b) => b.gain - a.gain);
        for (const { key } of sites.slice(0, 2)) {
          // Wall and tower swaps preserve occupied-cell topology.
          const destination = board.cells[key];
          const trial = fund(entry, caps, { [from]: destination ?? null, [key]: cell });
          if (trial) proposals.push(trial);
          if (!destination) {
            const walled = fund(entry, caps, { [from]: { type: 'wall' }, [key]: cell });
            if (walled) proposals.push(walled);
          }
        }
      }
      return proposals;
    }

    // A partial layout is never evaluated as a final candidate until the normal
    // legality gate in solver.js. Recompute paths and quick metrics after removal.
    function destroyRegion(entry: NeighborhoodEntry, policy: DestroyPolicy, randomRegion: boolean): PartialLayout | null {
      const { board } = entry;
      const walls = Object.entries(board.cells).filter(([, c]) => c.type === 'wall');
      const towers = strongerTowers(entry);
      const occupied = [...walls, ...towers];
      if (!occupied.length) return null;
      const anchor = B.position(randomRegion ? pick(occupied)![0] : (walls.length ? pick(walls)![0] : towers.at(-1)![0]));
      const distance = (key: GridKey) => {
        const [x, y] = B.position(key);
        return Math.abs(x - anchor[0]) + Math.abs(y - anchor[1]);
      };
      const order = ([a]: [GridKey, Building], [b]: [GridKey, Building]) => distance(a) - distance(b);
      const wallCount = Math.min(12, walls.length, Math.ceil(walls.length * policy.wall));
      // On all-tower mazes the towers themselves are the topology. Preserve at
      // least one, and do not remove support structures in this first version.
      const towerCount = Math.min(8, Math.max(0, towers.length - 1), Math.ceil(towers.length * policy.tower));
      const weak = towers.slice(1).reverse();
      const selected = [...walls.sort(order).slice(0, wallCount),
        ...(randomRegion ? weak.sort(order) : weak).slice(0, towerCount)];
      if (!selected.length) return null;
      const cells = { ...board.cells };
      for (const [key] of selected) delete cells[key];
      const partial = { ...board, cells };
      const routes = B.findRoutes(partial);
      if (!canUseRoutes(routes)) return null;
      return { board: partial, routes, quick: evaluation.inspect(partial, routes),
        cost: B.budget(cells).total, removedWalls: wallCount, removedTowers: towerCount };
    }

    function destroyResources(entry: NeighborhoodEntry, policy: DestroyPolicy): PartialLayout | null {
      const towers = strongerTowers(entry).slice(1).reverse()
        .filter(([, cell]) => cell.level > 1 || (cell.gem && cell.type !== 'xiangqianta'));
      // Prefer at least one donor with upgrade silver, not just level-one gems.
      const donor = towers.find(([, cell]) => cell.level > 1);
      const ordered = donor ? [donor, ...towers.filter(item => item !== donor)] : towers;
      const selected = ordered.slice(0, Math.min(8, Math.ceil(towers.length * policy.tower)));
      if (!selected.length) return null;
      const cells = { ...entry.board.cells };
      for (const [key, cell] of selected) {
        cells[key] = cell.type === 'xiangqianta'
          ? { ...cell, level: 1 } : { ...cell, level: Math.max(1, Math.floor(cell.level / 2)), gem: '' };
      }
      const board = { ...entry.board, cells };
      return { board, routes: entry.routes, quick: evaluation.inspect(board, entry.routes),
        cost: B.budget(cells).total, removedWalls: 0, removedTowers: 0 };
    }

    async function repairMaze(partial: PartialLayout, policy: DestroyPolicy): Promise<EvaluationBoard[]> {
      const { board, cost } = partial;
      const room = caps.silver - cost;
      const maxWalls = Math.min(12, Math.floor(room / B.wallCost), Math.max(2, partial.removedWalls + partial.removedTowers + 2));
      const cuts = await SolverTopology.cuts(board, maxWalls, next, canUseRoutes, checkpoint, policy.trials);
      const repaired = cuts.slice(0, 3).map((cut): EvaluationBoard => ({ ...board, cells: { ...board.cells,
        ...Object.fromEntries(cut.map((key): [GridKey, Building] => [key, { type: 'wall' }])) } }));
      if (!repaired.length && room >= B.wallCost) {
        // A cut need not lengthen the route to change its exposure. Try a
        // bounded set of single-block reroutes before a coverage-only fallback.
        const shortcuts = [...new Set(partial.routes.ground.filter(isRoute).flat()
          .map(([x, y]) => B.cellKey(x, y)))].filter(key => !board.cells[key] && B.canBuild(board, ...B.position(key)));
        for (const key of randomized(shortcuts, Math.min(6, policy.trials))) {
          const candidate: EvaluationBoard = { ...board, cells: { ...board.cells, [key]: { type: 'wall' } } };
          const routes = B.findRoutes(candidate);
          if (canUseRoutes(routes)) repaired.push(candidate);
          await checkpoint?.();
          if (repaired.length >= 3) break;
        }
      }
      if (!repaired.length) repaired.push(board);
      // Route changes require fresh coverage before firepower repair.
      const candidates: EvaluationBoard[] = [];
      for (const candidate of repaired) {
        const routes = B.findRoutes(candidate);
        if (!canUseRoutes(routes)) continue;
        const entry = { board: candidate, routes, cost: B.budget(candidate.cells).total,
          quick: evaluation.inspect(candidate, routes) };
        if (candidate !== board) candidates.push(candidate);
        candidates.push(...addFirepower(entry).slice(0, 4));
        await checkpoint?.();
      }
      return candidates;
    }

    function repairResources(entry: NeighborhoodEntry, policy: DestroyPolicy): EvaluationBoard[] {
      const candidates = gemCoverage(entry).slice(0, Math.min(6, policy.candidates));
      for (const candidate of budgetVariants(entry, caps)) {
        if (candidates.length >= policy.candidates) break;
        candidates.push(candidate);
      }
      return candidates;
    }

    function jointActions(): JointOperator[] {
      const pairs: Pair[] = [
        ['区域拆除', '迷宫修复', entry => Boolean(Object.keys(entry.board.cells).length), (entry, p) => destroyRegion(entry, p, true), repairMaze],
        ['弱塔与墙拆除', '火力修复', entry => towerEntries(entry.board).length > 1, (entry, p) => destroyRegion(entry, p, false), addFirepower],
        ['区域拆除', '集火修复', entry => towerEntries(entry.board).length > 1, (entry, p) => destroyRegion(entry, p, true), concentrate],
        ['资源释放', '预算修复', entry => strongerTowers(entry).slice(1).some(([, c]) => c.level > 1 || (c.gem && c.type !== 'xiangqianta')), destroyResources, repairResources],
      ];
      return pairs.map(([destroy, repair, eligible, remove, rebuild]) => ({
        name: destroy + ' + ' + repair, eligible, joint: true,
        async propose(entry: NeighborhoodEntry, round: number, policy: DestroyPolicy) {
          const partial = remove(entry, policy);
          if (!partial) return { candidates: [], removedWalls: 0, removedTowers: 0 };
          const candidates = await rebuild(partial, policy);
          return { candidates, removedWalls: partial.removedWalls, removedTowers: partial.removedTowers };
        },
      }));
    }

    if (refining) return [
      { propose: reinforceWeakPath },
      { propose: redistribute },
      { propose: gemCoverage },
      { propose: (entry: NeighborhoodEntry) => entry.quick.paths.some(path => path.group.air && focusWeight(entry.focus!, path))
        ? reinforceAir(entry) : concentrate(entry) },
      { propose: (entry: NeighborhoodEntry, round: number) => round % 2 ? frostAndCannons(entry) : rebuildMaze(entry, round) },
      ...(caps.supports ? [{ propose: reinforce }] : []),
    ];
    const composite: NeighborhoodOperator[] = [
      { name: '迷宫重构', propose: rebuildMaze },
      { name: '集火调位', propose: concentrate },
      { name: '前群后单补火力', propose: addFirepower },
      { name: '资源转移', propose: redistribute },
      ...(evaluation.profile.some(({ air }) => air)
        ? [{ name: '按狼种补防空', propose: reinforceAir }] : []),
      ...(B.availableGems(caps.gems).some((gem) => gem.startsWith('lan'))
        ? [{ name: '冰镶与炮塔协同', propose: frostAndCannons }] : []),
      ...(B.availableGems(caps.gems).some((gem) => gem.startsWith('lv'))
        ? [{ name: '补毒覆盖缺口', propose: spreadPoison }] : []),
      ...(Object.values(caps.gems).some((count) => count > 0)
        ? [{ name: '宝石重配', propose: gemCoverage }] : []),
      ...(caps.supports ? [{ name: '光环支援', propose: reinforce }] : []),
    ];
    return adaptive ? composite.concat(jointActions()) : composite;
  }

  const api = { create, economies, economyVariants, gemSwaps, gemPolish, wallReassignments, budgetVariants };
  return api;
})();
export { api as default, api as SolverNeighborhoods, api as 'module.exports' };
