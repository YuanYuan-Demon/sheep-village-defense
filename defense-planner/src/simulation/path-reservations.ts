export type GridKey = string;
export type UnitId = object | string | number | boolean | bigint | symbol;
export type PathCostMap = Map<GridKey, number>;
export type PathEntry = { path: GridKey[], charm: number };
export type PathSearchResult = { path: GridKey[], cost: number, exit?: GridKey };
export type ReplanOptions = { checkOnly?: boolean };

// A new instance belongs to exactly one battle. Ground and air units share it.
// The module owns path reservations, not unit motion, graph selection or RNG.
class PathReservations {
  #costs: PathCostMap = new Map();
  // MAP_CHECK replaces the live costMap but does not clear monsters' paths.
  // Subsequent refunds from pre-reset paths are real negative/positive drift.
  #residual: PathCostMap = new Map();
  #paths: Map<UnitId, PathEntry> = new Map();
  #cells: Set<GridKey>;

  constructor(cells: Iterable<GridKey>) {
    this.#cells = new Set(cells);
    if (!this.#cells.size || [...this.#cells].some(k => typeof k !== 'string' || !/^[A-Z][1-9]\d*$/.test(k)))
      throw Error('Invalid map cells');
  }

  snapshot(): PathCostMap { return new Map(this.#costs); }

  resetCosts(): number {
    const residual = new Map<GridKey, number>();
    for (const { path, charm } of this.#paths.values()) {
      for (const key of path) {
        const value = (residual.get(key) ?? 0) + charm;
        if (value) residual.set(key, value);
        else residual.delete(key);
      }
    }
    this.#residual = residual;
    this.#costs = new Map();
    return this.#paths.size;
  }

  // At wave end all owners must be released. A nonzero costMap is legal
  // only if explained by original-style resets or uncharged rewinds.
  assertSettled(): void {
    if (this.#paths.size || this.#costs.size !== this.#residual.size ||
        [...this.#residual].some(([key, value]) => this.#costs.get(key) !== value))
      throw Error('Unreleased or inconsistent paths');
  }
  get size(): number { return this.#paths.size; }
  next(unit: UnitId): GridKey | undefined { return this.#paths.get(unit)?.path[0]; }
  remaining(unit: UnitId): GridKey[] { return this.#paths.get(unit)?.path.slice() ?? []; }
  has(unit: UnitId): boolean { return this.#paths.has(unit); }

  #apply(path: readonly GridKey[], delta: number): void {
    // Validate the complete operation before changing any cell. Duplicates
    // count separately (the original walks each path point, not a set).
    const next = new Map<GridKey, number>();
    for (const key of path) {
      if (!this.#cells.has(key)) throw Error('Path point outside map: ' + key);
      const value = (next.get(key) ?? this.#costs.get(key) ?? 0) + delta;
      if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)
        throw Error('Path cost exceeds signed int range: ' + key);
      next.set(key, value);
    }
    for (const [key, value] of next) {
      if (value === 0) this.#costs.delete(key);
      else this.#costs.set(key, value);
    }
  }

  reserve(unit: UnitId, path: readonly GridKey[], charm: number): void {
    if (unit === null || unit === undefined || this.#paths.has(unit))
      throw Error('Invalid or already reserved unit');
    if (!Array.isArray(path) || !path.length || !Number.isInteger(charm) ||
        charm < -2147483648 || charm > 2147483647)
      throw Error('Invalid path or charm');
    const owned = path.slice();
    this.#apply(owned, -charm);
    this.#paths.set(unit, { path: owned, charm });
  }

  prependCharged(unit: UnitId,key: GridKey,charm: number): void {
    const entry = this.#paths.get(unit);
    if (entry && entry.charm !== charm) throw Error('Unexpected charm');
    if (!entry) return this.reserve(unit,[key],charm);
    this.#apply([key],-charm);
    entry.path.unshift(key);
  }

  // Monster.popReachedPathPoint unshifts without debiting costMap.
  prependReached(unit: UnitId, key: GridKey, charm: number): void {
    if (!this.#cells.has(key) || !Number.isInteger(charm) || charm < -2147483648 || charm > 2147483647)
      throw Error('Invalid reached path point');
    const entry = this.#paths.get(unit);
    if (entry && entry.charm !== charm) throw Error('Unexpected charm');
    if (entry) entry.path.unshift(key);
    else this.#paths.set(unit, { path: [key], charm });
    const value = (this.#residual.get(key) ?? 0) + charm;
    if (value) this.#residual.set(key, value);
    else this.#residual.delete(key);
  }

  shift(unit: UnitId, expected: GridKey): GridKey {
    const entry = this.#paths.get(unit);
    if (!entry || entry.path[0] !== expected) throw Error('Unexpected next path point');
    this.#apply([expected], entry.charm);
    entry.path.shift();
    if (!entry.path.length) this.#paths.delete(unit);
    return expected;
  }

  clear(unit: UnitId): number {
    const entry = this.#paths.get(unit);
    if (!entry) return 0;
    this.#apply(entry.path, entry.charm);
    this.#paths.delete(unit);
    return entry.path.length;
  }

  // Replanning removes the old reservation before search. The caller must
  // reset movement speed and supply its actual current grid position.
  // choose(start, snapshot) returns {path,cost,...} with the start excluded
  // (except start===goal), or null. A failed search leaves no reservation.
  replan<T extends PathSearchResult>(unit: UnitId, current: GridKey, charm: number, choose: (start: GridKey, costMap: PathCostMap) => T | null, { checkOnly = false }: ReplanOptions = {}): T | null {
    if (!this.#cells.has(current) || typeof choose !== 'function' ||
        !Number.isInteger(charm) || charm < -2147483648 || charm > 2147483647)
      throw Error('Invalid replanning inputs');
    if (checkOnly) {
      // Standalone preview: no mutation of live reservations. MAP_CHECK
      // graph and teleport selection remain the caller's responsibility.
      return choose(current, new Map());
    }
    const start = this.#paths.get(unit)?.path[0] ?? current;
    this.clear(unit);
    const result = choose(start, this.snapshot());
    if (result === null) return null;
    if (!result || !Array.isArray(result.path) || !result.path.length)
      throw Error('Invalid search result');
    const path = result.path.slice();
    if (start !== current) path.unshift(start);
    this.reserve(unit, path, charm);
    return { ...result, path };
  }
}

const api = { PathReservations };
export { api as default, api as 'module.exports', PathReservations };
