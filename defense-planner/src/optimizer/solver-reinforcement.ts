import B from '../simulation/battle.ts';
import Evaluation from './solver-evaluation.ts';
import { exitGroup } from './solver-threats.ts';
import type { Exit, Focus } from './solver-threats.ts';
import type { EvaluationBoard, FiringPath, QuickInspection } from './solver-evaluation.ts';
import type { ReviewMode, Checkpoint } from '../evaluation/formal-review.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { Building, TowerCell } from '../simulation/tower-attributes.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';

function isTower(cell: Building): cell is TowerCell { return Object.hasOwn(B.towers, cell.type); }

type Entry = { board: EvaluationBoard; routes: Routes; focus?: Focus };
type Heuristic = ReturnType<typeof Evaluation.create>;
type Scored = { quick: Pick<QuickInspection, 'scores' | 'score'>; cost: number };

const ordinary = ({ quick }: Scored) => quick.scores.ordinary ?? quick.score;

// Preserve the ordinary anchor and spend one distinct training slot on
// the largest formal deficit. Exploration remains in the ALNS controller.
export function trainingPair<T extends Scored>(options: T[], mode?: ReviewMode, compress = false) {
  options.sort((a, b) => ordinary(b) - ordinary(a));
  let second = options[1];
  if (compress) second = [...options].sort((a, b) => a.cost - b.cost)[0];
  else if (mode) second = options.slice(1).sort((a, b) =>
    (b.quick.scores[mode] ?? 0) - (a.quick.scores[mode] ?? 0))[0];
  return [options[0], second] as const;
}

export function swapSeeds<T extends Scored>(options: T[], mode: ReviewMode, incumbent: Scored): T[] {
  options.sort((a, b) => ordinary(b) - ordinary(a));
  // When several swaps preserve ordinary coverage, reserve a place for
  // the highest score in the leaking family instead of four near-clones.
  const safe = options.filter(entry => ordinary(entry) >= ordinary(incumbent));
  const best = safe.sort((a, b) => (b.quick.scores[mode] ?? 0) - (a.quick.scores[mode] ?? 0))[0];
  return best ? [...new Set([options[0], best, ...options])].slice(0, 4) : options.slice(0, 4);
}

// Do not substitute a full entrance-to-exit lane for a child born halfway
// along it. The spawn route is a geometric estimate, not a movement trace.
export function observedPaths({ board, focus }: Entry, mode?: ReviewMode): FiringPath[] {
  if (!focus) return [];
  return [...focus.values()].filter((target): target is Exit => Boolean(target.id && (!mode || mode === target.mode)))
    .sort((a, b) => b.weight - a.weight).slice(0, 8).flatMap(exit => {
      const { entrance, route, progress, weight } = exit;
      const start = Math.max(0, Math.floor(progress));
      const path = route.slice(start);
      const steps = Evaluation.firingSteps(board, path);
      if (steps.length) steps[0].from = Math.max(steps[0].from, progress - start);
      return steps.length ? [{ entrance, path, steps, weight, group: exitGroup(exit), population: 1 }] : [];
    });
}

// Swap complete cells, including gems. The occupied set and both budgets
// stay fixed. The shortlist is re-evaluated with actual auras and terrain
// by the regular proposal/validation pipeline before any training.
export async function targetedSwaps(entry: Entry, evaluation: Heuristic, mode?: ReviewMode, checkpoint?: Checkpoint): Promise<EvaluationBoard[]> {
  const paths = observedPaths(entry, mode);
  if (!paths.length) return [];
  const { board, routes } = entry;
  const { cells } = board;
  const roster = new Map(B.prepare(board, routes).roster.map(unit => [unit.key, unit]));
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
  return pairs.sort((a, b) => b.gain - a.gain).slice(0, 32)
    .map(({ a, b }) => ({ ...board, cells: { ...cells, [a]: cells[b], [b]: cells[a] } }));
}
