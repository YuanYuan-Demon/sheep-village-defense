import { loadBoard } from '../src/evaluation/board-constraints.ts';
import { validatePlan, sampleFields, isRecord } from './plan-state.ts';
import type { Plan } from './plan-state.ts';

export const storageKey = 'sheep-village-battle-planner-v1';
export const searchStorageKey = storageKey + '-search-results';
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;
type SearchRecord = { key: string; silver: number; cells: unknown };
export function searchSettingsKey(board: Plan): string {
  const { limits, scenario, width, height, terrain, entry, exit } = board;
  return JSON.stringify([scenario.map, scenario.score, width, height, terrain ?? [entry, exit],
    ...(board.barrierCells?.length ? [[...board.barrierCells].sort()] : []),
    limits.supports, limits.gems, ...sampleFields.map(key => limits[key])]);
}

export function createPlanStore(getStorage: () => StorageAccess = () => localStorage) {
  let searchResults: SearchRecord[] = [];
  function load(): Plan {
    try {
      const saved = getStorage().getItem(storageKey);
      if (saved) return validatePlan(JSON.parse(saved));
    } catch {
      // The application remains usable when the browser blocks storage.
    }
    return validatePlan(loadBoard('m1'));
  }
  function save(board: Plan): void {
    try { getStorage().setItem(storageKey, JSON.stringify(board)); }
    catch { /* Portable export is available even without browser storage. */ }
  }
  function readSearchResults(): SearchRecord[] {
    try {
      const raw = getStorage().getItem(searchStorageKey);
      const stored: unknown = raw === null ? null : JSON.parse(raw);
      if (Array.isArray(stored)) return stored.filter((record: unknown): record is SearchRecord =>
        isRecord(record) && typeof record.key === 'string' && typeof record.silver === 'number');
    } catch { /* Keep reusing results for this page when storage is unavailable. */ }
    return searchResults;
  }
  function savedReference(board: Plan): Plan['cells'] | null {
    const key = searchSettingsKey(board);
    const records = readSearchResults().filter(record => record.key === key && record.silver <= board.limits.silver);
    for (const { cells } of records) {
      try { return validatePlan({ ...board, cells }).cells; }
      catch { /* Skip an obsolete or corrupted layout. */ }
    }
    return null;
  }
  function rememberResult(board: Plan): void {
    const key = searchSettingsKey(board);
    const { silver } = board.limits;
    searchResults = [{ key, silver, cells: board.cells },
      ...readSearchResults().filter(record => record.key !== key || record.silver !== silver)].slice(0, 32);
    try { getStorage().setItem(searchStorageKey, JSON.stringify(searchResults)); }
    catch { /* The in-memory history is still available. */ }
  }
  return { load, save, savedReference, rememberResult };
}
