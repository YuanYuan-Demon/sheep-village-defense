import B from '../simulation/battle.ts';
import Evaluation from './solver-evaluation.ts';
import { strongerTowers, towerCost, transferLevels } from './resource-neighborhoods.ts';
import { exitGroup } from './solver-threats.ts';
import type { Exit, Focus } from './solver-threats.ts';
import type { EvaluationBoard, FiringPath, QuickInspection } from './solver-evaluation.ts';
import type { ReviewMode, Checkpoint } from '../evaluation/formal-review.ts';
import type { BattlePlan } from '../simulation/battle-contracts.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Building, TowerCell } from '../simulation/tower-attributes.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';

function isTower(cell: Building): cell is TowerCell { return Object.hasOwn(B.towers, cell.type); }

type Entry = { board: EvaluationBoard; routes: Routes; focus?: Focus };
type Ranked = Entry & { quick: QuickInspection };
type ObservedPath = FiringPath & { previous?: FiringPath };
type Heuristic = ReturnType<typeof Evaluation.create>;
type Scored = { quick: Pick<QuickInspection, 'scores' | 'score'>; cost: number };

const ordinary = ({ quick }: Scored) => quick.scores.ordinary ?? quick.score;

// Prefer a real mixed-wave gain that preserves both other family scores.
// If none exists, keep the specialist: these estimates are not vetoes.
function mixedChoice<T extends Scored>(ranked: T[], incumbent?: Scored) {
  const base = incumbent?.quick.scores;
  if (incumbent && base?.randomBoss !== undefined) {
    const protectedGain = ranked.find(e => (e.quick.scores.randomBoss ?? -Infinity) > base.randomBoss!
      && ordinary(e) >= ordinary(incumbent)
      && (base.boss === undefined || (e.quick.scores.boss ?? -Infinity) >= base.boss));
    if (protectedGain) return protectedGain;
  }
  return ranked[0];
}

export function trainingPair<T extends Scored>(options: T[], mode?: ReviewMode, compress = false, incumbent?: Scored) {
  options.sort((a, b) => ordinary(b) - ordinary(a));
  const [anchor, ...rest] = options;
  let second = rest[0];
  if (compress) second = rest.sort((a, b) => a.cost - b.cost)[0];
  else if (mode) {
    rest.sort((a, b) => (b.quick.scores[mode] ?? -Infinity) - (a.quick.scores[mode] ?? -Infinity));
    second = mode === 'randomBoss' ? mixedChoice(rest, incumbent) : rest[0];
  }
  return [anchor, second] as const;
}

export function reinforcementSeeds<T extends Scored>(options: T[], mode: ReviewMode, incumbent: Scored): T[] {
  options.sort((a, b) => ordinary(b) - ordinary(a));
  if (!options.length) return [];
  const ranked = [...options].sort((a, b) => (b.quick.scores[mode] ?? 0) - (a.quick.scores[mode] ?? 0));
  const safe = ranked.find(entry => ordinary(entry) >= ordinary(incumbent));
  const picks = new Set([options[0]]);
  if (mode === 'randomBoss') {
    picks.add(mixedChoice(ranked.filter(e => e !== options[0]), incumbent) ?? options[0]);
    picks.add(ranked[0]);
  }
  if (safe) picks.add(safe);
  return [...new Set([...picks, ...options])].slice(0, 4);
}

// Do not substitute a full entrance-to-exit lane for a child born halfway
// along it. The spawn route is a geometric estimate, not a movement trace.
export function observedPaths({ board, focus }: Entry, mode?: ReviewMode): ObservedPath[] {
  if (!focus) return [];
  return [...focus.values()].filter((target): target is Exit => Boolean(target.id && (!mode || mode === target.mode)))
    .sort((a, b) => b.weight - a.weight).slice(0, 8).flatMap(exit => {
      const { entrance, weight, previous } = exit;
      function segment(birth: Pick<Exit, 'id' | 'maxHP' | 'route' | 'progress'>, until = Infinity): FiringPath | undefined {
        const start = Math.max(0, Math.floor(birth.progress));
        const path = birth.route.slice(start);
        const steps = Evaluation.firingSteps(board, path).slice(0, Math.ceil(until) - start);
        if (!steps.length || until <= birth.progress) return;
        steps[0].from = Math.max(steps[0].from, birth.progress - start);
        const last = steps[steps.length - 1];
        last.to = Math.min(last.to, until - start - steps.length + 1);
        return { entrance, path, steps, weight, group: exitGroup({ ...exit, ...birth }), population: 1 };
      }
      const current = segment(exit);
      return current ? [{ ...current, previous: previous && segment(previous, previous.until) }] : [];
    });
}

// A reborn boss can escape almost immediately. Try a cheaper single-target
// tower on the earlier segment, spending the difference on the final one.
// Preserve the occupied grid, all gems and the levels of other finishers.
function phaseTransfers(entry: Ranked, evaluation: Heuristic, path: ObservedPath, roster: BattlePlan['roster']): EvaluationBoard[] {
  const { previous } = path;
  if (!previous) return [];
  const { board } = entry;
  const towers = strongerTowers(entry);
  const covered = new Set(roster.filter(unit => evaluation.exposure(unit, path) > 0).map(unit => unit.key));
  const recipients = towers.filter(([key, cell]) => covered.has(key) && cell.level < B.towers[cell.type].lev_max);
  if (!recipients.length) return [];
  const outside = towers.filter(([key]) => !covered.has(key));
  const sentry: TowerCell = { type: 'shaota', level: B.towers.shaota.lev_max };
  const cost = towerCost(sentry);
  const source = outside.find(([key, cell]) => cell.type !== 'shaota' && cell.type !== 'xiangqianta'
    && towerCost(cell) > cost
    && evaluation.exposure(Evaluation.towerGeometry(board, 'shaota', ...B.position(key), cell.gem), previous) > 0);
  if (!source) return [];
  const [from, old] = source;
  const saved = towerCost(old) - cost;
  const changed = { ...board, cells: { ...board.cells, [from]: { ...sentry, gem: old.gem } } };
  const donors = outside.reverse().filter(pair => pair !== source && pair[1].level > 1);
  const boosted = recipients.slice(0, 4).map(site => transferLevels(changed, site, [], saved));
  const [key] = recipients[0];
  const before = boosted[0]?.cells[key];
  for (const donor of donors.slice(0, 2)) {
    const extra = transferLevels(changed, recipients[0], [donor], saved);
    const after = extra?.cells[key];
    if (extra && after && isTower(after) && (!before || !isTower(before) || after.level > before.level)) boosted.unshift(extra);
  }
  return boosted.filter((candidate): candidate is EvaluationBoard => candidate !== null);
}

// Whole-cell swaps preserve both costs. Phase transfers can spend less.
// All proposals pass normal validation and aura-aware scoring before training.
export async function targetedReinforcements(entry: Ranked, evaluation: Heuristic, mode?: ReviewMode, checkpoint?: Checkpoint): Promise<EvaluationBoard[]> {
  const paths = observedPaths(entry, mode);
  if (!paths.length) return [];
  const { board, routes } = entry;
  const { cells } = board;
  const units = B.prepare(board, routes).roster;
  const roster = new Map(units.map(unit => [unit.key, unit]));
  const sites = Object.keys(cells).filter(key => roster.has(key) || cells[key].type === 'wall');
  const coverage = new Map<string, number[]>();
  function value(from: GridKey, to: GridKey) {
    const unit = roster.get(from);
    if (!unit) return 0;
    const cell = cells[from];
    if (!isTower(cell)) return 0;
    const key = [cell.type, cell.gem, to].join('/');
    let lengths = coverage.get(key);
    if (!lengths) {
      const geometry = Evaluation.towerGeometry(board, cell.type, ...B.position(to), cell.gem);
      lengths = paths.map(path => evaluation.exposure(geometry, path));
      coverage.set(key, lengths);
    }
    let power = 0;
    for (let i = 0; i < paths.length; i++) {
      const { group, weight } = paths[i];
      const damage = unit.damage * Evaluation.damageFactor(unit, group, 1) + (unit.cursePower ?? 0);
      power += lengths[i] * weight * damage / (unit.cooldown * group.speed * group.hp);
    }
    return power;
  }
  const scores: number[] = [];
  for (const key of sites) {
    if (scores.length % 16 === 0) await checkpoint?.();
    scores.push(value(key, key));
  }
  const pairs: { a: GridKey; b: GridKey; gain: number }[] = [];
  for (let i = 0; i < sites.length; i++) {
    const a = sites[i];
    for (let j = i + 1; j < sites.length; j++) {
      const b = sites[j];
      const left = cells[a], right = cells[b];
      if (left.type === right.type && (!isTower(left) || !isTower(right)
        || (left.level === right.level && left.gem === right.gem))) continue;
      const gain = value(a, b) - scores[i] + value(b, a) - scores[j];
      if (gain > 1e-8) pairs.push({ a, b, gain });
    }
    if (i % 4 === 0) await checkpoint?.();
  }
  const phase = paths.find(path => path.previous);
  const transfers = phase ? phaseTransfers(entry, evaluation, phase, units) : [];
  const swaps = pairs.sort((a, b) => b.gain - a.gain).slice(0, 32 - transfers.length)
    .map(({ a, b }) => ({ ...board, cells: { ...cells, [a]: cells[b], [b]: cells[a] } }));
  return [...transfers, ...swaps];
}
