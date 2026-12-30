import B from '../simulation/battle.ts';
import type { Building, Buildings, TowerCell, TowerType } from '../simulation/tower-attributes.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { GridKey } from '../simulation/grid-geometry.ts';
import type { EvaluationBoard, QuickInspection } from './solver-evaluation.ts';
import type SolverEvaluation from './solver-evaluation.ts';

type Evaluation = ReturnType<typeof SolverEvaluation.create>;
type Entry = { board: EvaluationBoard };
type RankedEntry = Entry & { quick: Pick<QuickInspection, 'keys'> };
type FundEntry = RankedEntry & { cost: number };
type BudgetEntry = Entry & { cost: number };
type RoutedEntry = RankedEntry & { routes: Routes };
type BudgetCap = { silver: number };
type GemCap = { gems: Readonly<Record<string, number>> };
type TowerEntry = [GridKey, TowerCell];
type GemmedEntry = [GridKey, TowerCell & { gem: string }];
type Replacements = Readonly<Record<GridKey, Building | null | undefined>>;
type TowerPrices = Record<string, number[]>;

function isTower(cell: Building | undefined): cell is TowerCell {
  return Boolean(cell && Object.hasOwn(B.towers, cell.type));
}
function isGemmed(entry: TowerEntry): entry is GemmedEntry {
  return Boolean(entry[1].gem);
}
function present<T>(value: T | undefined): value is T { return value !== undefined; }

const towerPrices: TowerPrices = Object.fromEntries(B.towerTypes.map((type) => [
  type, Array.from({ length: B.towers[type].lev_max + 1 }, (_, level) =>
    level ? B.towerCost(type, 0, level) : 0),
]));
export const towerCost = ({ type, level }: TowerCell): number => towerPrices[type][level];
export const levelOne = (type: TowerType, gem = ''): TowerCell => ({ type, level: 1, gem });
export const towerEntries = ({ cells }: { cells: Buildings }): TowerEntry[] => Object.entries(cells).filter((entry): entry is TowerEntry => isTower(entry[1]));

function levelFor(type: TowerType, silver: number, maximum = B.towers[type].lev_max): number {
  const prices = towerPrices[type];
  let best = 1;
  let high = maximum;
  while (high > best) {
    const level = Math.ceil((best + high) / 2);
    if (prices[level] <= silver) best = level;
    else high = level - 1;
  }
  return best;
}

export function resizeUpgrade(cell: TowerCell, silver: number, maximum?: number): TowerCell {
  return { ...cell, level: levelFor(cell.type, silver, maximum) };
}

export function strongerTowers({ board, quick }: RankedEntry): TowerEntry[] {
  return towerEntries(board).sort(([a, left], [b, right]) =>
    (quick.keys.get(b) ?? 0) - (quick.keys.get(a) ?? 0) || right.level - left.level);
}

// Shared by ordinary redistribution and targeted reinforcement. Callers
// provide spare silver and distinct donors, excluding the recipient.
export function transferLevels(board: EvaluationBoard, [key, tower]: TowerEntry, donors: TowerEntry[], silver: number): EvaluationBoard | null {
  const cells = { ...board.cells };
  for (const [from, cell] of donors) {
    const reduced = { ...cell, level: Math.max(1, Math.floor(cell.level * .65)) };
    cells[from] = reduced;
    silver += towerCost(cell) - towerCost(reduced);
  }
  const upgraded = resizeUpgrade(tower, towerCost(tower) + silver);
  if (upgraded.level <= tower.level) return null;
  cells[key] = upgraded;
  return { ...board, cells };
}

export function remainingGems(board: EvaluationBoard, caps: GemCap, released: readonly (string | undefined)[] = []): Record<string, number> {
  const available = { ...caps.gems };
  for (const [, cell] of towerEntries(board)) {
    if (cell.gem) available[cell.gem] = (available[cell.gem] ?? 0) - 1;
  }
  for (const gem of released) if (gem) available[gem] = (available[gem] ?? 0) + 1;
  return available;
}

export function* matchGems(board: EvaluationBoard, caps: GemCap, sites: readonly TowerEntry[], includeEmpty: boolean): Generator<EvaluationBoard> {
  const available = remainingGems(board, caps, sites.map(([, cell]) => cell.gem));
  const cells = { ...board.cells };
  function* assign(index: number, changed: boolean): Generator<EvaluationBoard> {
    if (index === sites.length) {
      if (changed) yield { ...board, cells: { ...cells } };
      return;
    }
    const [key, cell] = sites[index];
    const original = cell.gem || '';
    const options = new Set([original, ...B.availableGems(available)]);
    if (includeEmpty && cell.type !== 'xiangqianta') options.add('');
    for (const gem of options) {
      if (gem && !(available[gem] > 0)) continue;
      if (!gem && cell.type === 'xiangqianta') continue;
      if (gem) available[gem]--;
      cells[key] = { ...cell, gem };
      yield* assign(index + 1, changed || gem !== original);
      if (gem) available[gem]++;
    }
  }
  yield* assign(0, false);
}

const sentrySites = (board: EvaluationBoard) => towerEntries(board).filter(([, cell]) => cell.type === 'shaota')
  .sort(([, a], [, b]) => b.level - a.level);

export function* gemSwaps({ board }: Entry): Generator<EvaluationBoard> {
  const towers = towerEntries(board);
  const varied = towers.some(([, cell]) => cell.gem && !/^(hong|lv)/.test(cell.gem));
  const pairs = (varied ? towers.sort(([, a], [, b]) => b.level - a.level) : sentrySites(board))
    .filter(isGemmed);
  if (new Set(pairs.map(([, cell]) => cell.gem.slice(0, -1))).size < 2) return;
  let swaps = 0;
  // Traverse level neighbors first, then more distant pairs.
  for (let distance = 1; distance < pairs.length && swaps < 16; distance++) {
    for (let i = 0; i + distance < pairs.length && swaps < 16; i++) {
      const [a, left] = pairs[i];
      const [b, right] = pairs[i + distance];
      if (left.gem === right.gem || (!varied && left.gem[0] === right.gem[0])) continue;
      yield { ...board, cells: { ...board.cells,
        [a]: { ...left, gem: right.gem }, [b]: { ...right, gem: left.gem } } };
      swaps++;
    }
  }
}

export function* gemPolish(entry: RankedEntry, caps: GemCap): Generator<EvaluationBoard> {
  yield* gemSwaps(entry);
  const { board } = entry;
  if (B.availableGems(caps.gems).some((gem) => !/^(hong|lv)/.test(gem))) {
    const towers = strongerTowers(entry);
    const byType = B.towerTypes.map((type) => towers.find(([, cell]) => cell.type === type));
    const sites = new Set([...byType.filter(present), ...towers.slice(0, 3)]);
    for (const site of sites) yield* matchGems(board, caps, [site], true);
    if (towers.length >= 2) {
      let count = 0;
      for (const candidate of matchGems(board, caps, towers.slice(0, 2), true)) {
        yield candidate;
        if (++count === 16) break;
      }
    }
    return;
  }
  const sentries = sentrySites(board);
  const sites = [...new Set([
    sentries.find(([, cell]) => cell.gem?.startsWith('hong')),
    sentries.find(([, cell]) => !cell.gem),
    ...sentries,
  ].filter(present))].slice(0, 3);
  // Keep other towers fixed while reassigning both colors and empty sentry slots.
  let count = 0;
  for (const candidate of matchGems(board, caps, sites, true)) {
    yield candidate;
    if (++count === 40) break;
  }
}

function* scaleUpgrades({ board }: Entry, fractions: readonly number[]): Generator<EvaluationBoard> {
  const towers = towerEntries(board).filter(([, cell]) => cell.level > 1);
  if (!towers.length) return;
  for (const fraction of fractions) {
    const cells = { ...board.cells };
    for (const [key, cell] of towers) {
      const base = towerPrices[cell.type][1];
      cells[key] = resizeUpgrade(cell, base + Math.floor((towerCost(cell) - base) * fraction));
    }
    if (towers.some(([key, cell]) => { const replacement = cells[key]; return isTower(replacement) && replacement.level !== cell.level; })) yield { ...board, cells };
  }
}

export function economies(entry: Entry): Generator<EvaluationBoard> {
  return scaleUpgrades(entry, [.92, .84, .72, .56, .36]);
}

// Consider only the part of the cost that can be saved by lowering levels.
export function upgradeInvestment(board: EvaluationBoard) {
  let total = 0, largest = 0, capped = 0;
  const upgrades = [];
  for (const [key, cell] of towerEntries(board)) {
    const spent = towerCost(cell) - towerPrices[cell.type][1];
    if (spent <= 0) continue;
    total += spent;
    largest = Math.max(largest, spent);
    if (cell.level === B.towers[cell.type].lev_max) capped += spent;
    upgrades.push({ key, cell, spent });
  }
  return { total, largest, upgrades, saturated: capped > total * .75 };
}

// Only for an adaptive economy champion that has passed its full review.
// Trying every substitute for the first tower can consume the search window
// before a single expensive upgrade elsewhere is considered.
export function* compressionMoves(entry: RankedEntry, caps: GemCap): Generator<EvaluationBoard> {
  const { board, quick } = entry;
  const { total, largest, upgrades, saturated } = upgradeInvestment(board);
  if (total > 0) {
    yield* scaleUpgrades(entry, saturated ? [.16, .36, .56, .72, .84, .92] : [.56, .72, .84, .92]);
    const donors = upgrades.filter(tower => tower.spent >= largest * .25)
      .map(tower => ({ ...tower, value: (quick.keys.get(tower.key) ?? 0) / tower.spent }))
      .sort((a, b) => a.value - b.value || b.spent - a.spent).slice(0, 5);
    for (const fraction of [.06, .025]) {
      for (const { key, cell, spent } of donors) {
        const cut = Math.ceil(Math.min(.85 * spent, total * fraction));
        const replacement = resizeUpgrade(cell, towerCost(cell) - cut);
        yield { ...board, cells: { ...board.cells, [key]: replacement } };
      }
    }
  }
  yield* economyVariants(entry, caps);
}

// Preserve the occupied grid first; test topology changes only through validation.
export function* economyVariants({ board }: Entry, caps: GemCap): Generator<EvaluationBoard> {
  const { cells } = board;
  const originalCost = B.budget(cells).total;
  const change = (key: GridKey, cell: Building): EvaluationBoard => ({ ...board, cells: { ...cells, [key]: cell } });
  const cheaper = (candidate: EvaluationBoard) => B.budget(candidate.cells).total < originalCost;
  const towers = towerEntries(board);
  for (const [key, cell] of towers) {
    for (const level of new Set([Math.floor(cell.level * .9), cell.level - 3, cell.level - 1])) {
      if (level >= 1 && level < cell.level) yield change(key, { ...cell, level });
    }
    const available = remainingGems(board, caps, [cell.gem]);
    const gems = ['', ...Object.keys(available).filter((gem) => available[gem] > 0)];
    // Cheap control or damage substitutes, including level-one ice socket towers.
    for (const type of B.towerTypes) {
      if (type === cell.type) continue;
      for (const gem of gems) {
        const candidate = change(key, levelOne(type, gem));
        if (cheaper(candidate)) yield candidate;
      }
    }
    yield change(key, { type: 'wall' });
    // Reallocate gems while reducing a tower's level, rather than using a separate equal-cost move.
    if (cell.level > 1) for (const gem of gems) {
      if (gem !== (cell.gem || '')) yield change(key, { ...cell, level: cell.level - 1, gem });
    }
  }
  for (const [key, cell] of Object.entries(cells)) {
    if (cell.type !== 'wall' && !Object.hasOwn(B.supports, cell.type)) continue;
    if (cell.type !== 'wall' && B.supports[cell.type]!.price > B.wallCost) {
      yield change(key, { type: 'wall' });
    }
    const next = { ...cells };
    delete next[key];
    yield { ...board, cells: next };
  }
}

function cellPrice(cell: Building | null | undefined): number {
  if (!cell) return 0;
  if (cell.type === 'wall') return B.wallCost;
  const support = B.supports[cell.type];
  if (support) return support.price;
  if (!isTower(cell)) throw Error('Unknown building price');
  return towerCost(cell);
}

export function fund({ board, quick, cost }: FundEntry, caps: BudgetCap, replacements: Replacements): EvaluationBoard | null {
  const cells = { ...board.cells };
  let excess = cost - caps.silver;
  for (const [key, cell] of Object.entries(replacements)) {
    excess += cellPrice(cell) - cellPrice(cells[key]);
    if (cell) cells[key] = cell;
    else delete cells[key];
  }
  const donors = strongerTowers({ board, quick }).reverse();
  for (const [key, cell] of donors) {
    if (excess <= 0) break;
    if (cell.level <= 1 || Object.hasOwn(replacements, key)) continue;
    const oldCost = towerCost(cell);
    const resized = resizeUpgrade(cell, oldCost - excess);
    cells[key] = resized;
    excess -= oldCost - towerCost(resized);
  }
  return excess <= 0 ? { ...board, cells } : null;
}

export function improveByBudget(entry: BudgetEntry, caps: BudgetCap, key?: GridKey): EvaluationBoard | null {
  if (!key) return null;
  const cell = entry.board.cells[key];
  if (!isTower(cell)) throw Error('Budget upgrade requires a tower');
  const upgrade = resizeUpgrade(cell, towerCost(cell) + caps.silver - entry.cost);
  if (upgrade.level <= cell.level) return null;
  return { ...entry.board, cells: { ...entry.board.cells, [key]: upgrade } };
}

const wallTypes = B.towerTypes.filter(type => type !== 'xiangqianta');
type BudgetEdit = [GridKey, TowerCell];

function canUpgrade(tower: TowerCell, room: number): boolean {
  return tower.level < B.towers[tower.type].lev_max
    && towerPrices[tower.type][tower.level + 1] <= room + towerCost(tower);
}

// Keep occupied cells and gem assignments unchanged. Spend only unused silver.
// Offer the maximum affordable level and its neighbor, leaving room for a second edit.
function* budgetEdits(key: GridKey, type: TowerType, room: number, tower?: TowerCell, maxOnly = false): Generator<BudgetEdit> {
  const available = room + (tower ? towerCost(tower) : B.wallCost);
  const min = tower ? tower.level + 1 : 1;
  if (tower ? !canUpgrade(tower, room) : towerPrices[type][1] > available) return;
  const max = levelFor(type, available);
  for (const level of maxOnly ? [max] : [max, max - 1]) {
    if (level >= min) yield [key, { type, level, gem: tower?.gem || '' }];
  }
}

export function* budgetVariants({ board, cost }: BudgetEntry, caps: BudgetCap, upgradesOnly = false): Generator<EvaluationBoard> {
  const room = caps.silver - cost;
  if (room <= 0) return;
  for (const [key, cell] of Object.entries(board.cells)) {
    const tower = isTower(cell) ? cell : undefined;
    const types = tower ? [tower.type] : cell.type === 'wall' && !upgradesOnly ? wallTypes : [];
    for (const type of types) {
      for (const [, replacement] of budgetEdits(key, type, room, tower, upgradesOnly)) {
        yield { ...board, cells: { ...board.cells, [key]: replacement } };
      }
    }
  }
}

// Alternate tower and wall sites. Each wall tries a different affordable type
// on successive passes, keeping the two neighboring levels together.
function* alternatingEdits(towers: TowerEntry[], walls: GridKey[], room: number): Generator<BudgetEdit> {
  const types = wallTypes.filter(type => towerPrices[type][1] <= room + B.wallCost);
  for (let i = 0; i < towers.length || i < walls.length * types.length; i++) {
    if (i < towers.length) {
      const [key, tower] = towers[i];
      yield* budgetEdits(key, tower.type, room, tower);
    }
    if (i < walls.length * types.length) {
      const site = i % walls.length;
      const pass = Math.floor(i / walls.length);
      yield* budgetEdits(walls[site], types[(site + pass) % types.length], room);
    }
  }
}

// Adaptive only. A proposal may be cut short by time or by the per-round cap.
// Retain only the unconsumed edits of recent parents, never a board or its routes.
export function createBudgetRotation(layoutKey: (cells: Buildings) => string) {
  const cursors = new Map<string, { edits: Generator<BudgetEdit>; next: IteratorResult<BudgetEdit> }>();
  return function* rotate({ board, cost, signature }: BudgetEntry & { signature?: string }, caps: BudgetCap): Generator<EvaluationBoard> {
    const room = caps.silver - cost;
    if (room <= 0) return;
    const { cells } = board;
    const parent = caps.silver + ':' + (signature ?? layoutKey(cells));
    let cursor = cursors.get(parent);
    if (cursor) cursors.delete(parent);
    else {
      const towers: TowerEntry[] = [], walls: GridKey[] = [];
      for (const key of Object.keys(cells).sort()) {
        const cell = cells[key];
        if (isTower(cell) && canUpgrade(cell, room)) towers.push([key, cell]);
        else if (cell.type === 'wall') walls.push(key);
      }
      const edits = alternatingEdits(towers, walls, room);
      cursor = { edits, next: edits.next() };
      if (cursor.next.done) return;
    }
    cursors.set(parent, cursor);
    if (cursors.size > 32) cursors.delete(cursors.keys().next().value!);
    while (!cursor.next.done) {
      const [key, replacement] = cursor.next.value;
      cursor.next = cursor.edits.next();
      if (cursor.next.done) cursors.delete(parent);
      yield { ...board, cells: { ...cells, [key]: replacement } };
    }
  };
}

export function* wallReassignments(entry: RoutedEntry, evaluation: Evaluation): Generator<EvaluationBoard> {
  const { board, routes } = entry;
  const walls = Object.keys(board.cells).filter((key) => board.cells[key].type === 'wall');
  if (!walls.length) return;
  for (const [from, cell] of strongerTowers(entry).reverse().slice(0, 3)) {
    const alternatives = walls.map((to) => {
      const candidate = { ...board, cells: { ...board.cells, [from]: board.cells[to], [to]: cell } };
      return { candidate, value: evaluation.inspect(candidate, routes).score };
    }).sort((a, b) => b.value - a.value);
    for (const { candidate } of alternatives.slice(0, 3)) yield candidate;
  }
}
