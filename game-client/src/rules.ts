import BattleModule, { type BattleFrame, type BattlePoint, type BattleResult, type BattleTarget } from '../../defense-planner/src/simulation/battle.js'
import TerrainDataModule from '../../defense-planner/src/data/terrain-data.js'

export type Kind = 'shaota' | 'sandanta' | 'paota'
export type Cells = Record<string, { type: Kind; level: number }>
export type Save = { cells: Cells; wave: number; cleared: boolean }
export type Point = BattlePoint
export type Wolf = BattleTarget
export type Frame = BattleFrame
export type Shot = { type: 'fire'; tower: string; wolf?: number; frame: number }
export type Result = BattleResult
export type ReplayFrame = { frame: Frame; shots: Shot[] }
export type ReplayBatch = { type: 'batch'; frames: ReplayFrame[]; result?: Result }
export type Job = { mode: 'play' | 'suggest'; state: Save }
export type WorkerRequest = Job | { mode: 'pull' }
export type WorkerResponse = ReplayBatch | { type: 'suggestion'; cells: Cells } | { type: 'error'; error: string }

export const B = BattleModule
export const map = B.maps.m1
export const terrain = TerrainDataModule.m1
export const kinds: Kind[] = ['shaota', 'sandanta', 'paota']
// Local prototype rules. These values are not verified server behavior.
export const scores = [1, 15, 32]
export const order = ['xiaohuil', 'dahuil', 'xiaohuil', 'dahuil', 'dahuil', 'dahuil']
export const waveBonus = 1250
export const maxLevel = 35
export const fresh = (): Save => ({
  wave: 0,
  cleared: false,
  cells: {
    E2: { type: 'shaota', level: 15 },
    F3: { type: 'paota', level: 5 },
    D4: { type: 'shaota', level: 10 },
  },
})
export const board = (cells: Cells) => ({
  terrain,
  cells,
  width: terrain[0].length,
  height: terrain.length,
  baseline: {},
  scenario: { map: 'm1' },
})
export const route = (cells: Cells) => B.findRoutes(board(cells)).ground[0]
export const price = (kind: Kind, level = 5) => B.towerCost(kind, 0, level)
export const money = (s: Save) =>
  3600 + s.wave * waveBonus - Object.values(s.cells).reduce((n, t) => n + price(t.type, t.level), 0)
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

export function validate(value: unknown): value is Save {
  if (!record(value) || !record(value.cells) ||
      typeof value.wave !== 'number' || !Number.isInteger(value.wave) ||
      scores[value.wave] === undefined || typeof value.cleared !== 'boolean' ||
      (value.cleared && value.wave !== scores.length - 1)) return false
  for (const [key, t] of Object.entries(value.cells)) {
    if (!record(t) || !/^[A-J][1-5]$/.test(key) ||
        typeof t.type !== 'string' || !kinds.includes(t.type as Kind) ||
        typeof t.level !== 'number' || !Number.isInteger(t.level) ||
        t.level < 5 || t.level > maxLevel || t.level % 5 !== 0) return false
  }
  const s = value as Save
  return Object.keys(s.cells).every(key => B.canBuild(board(s.cells), ...B.position(key))) &&
    money(s) >= 0 && !!route(s.cells)
}
export function won(result: Result) {
  return (
    result.termination === 'complete' &&
    !result.pending &&
    result.leaks === 0 &&
    result.defeated === order.length
  )
}
