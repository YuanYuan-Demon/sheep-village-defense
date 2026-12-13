// The planner publishes its browser API via globals. Keep the bridge in one place.
import '../../defense-planner/src/data/data.js'
import '../../defense-planner/src/data/terrain-data.js'
import '../../defense-planner/src/simulation/battle.js'

export type Kind = 'shaota' | 'sandanta' | 'paota'
export type Cells = Record<string, { type: Kind; level: number }>
export type Save = { cells: Cells; wave: number; cleared: boolean }
export type Point = [number, number]
export type Wolf = { index: number; id: string; x: number; y: number; hp: number; maxHP: number }
export type Frame = { frame: number; targets: Wolf[]; spawned: number; defeated: number; leaks: number }
export type Shot = { type: 'fire'; tower: string; wolf: number; frame: number }
export type Result = { termination: string; leaks: number; defeated: number; pending: number }
export type Replay = { frames: Frame[]; shots: Shot[]; result: Result }
export type Job = { mode: 'play' | 'suggest'; state: Save }

const globals = globalThis as unknown as {
  TerrainData: { m1: number[][] }
  Battle: {
    maps: {
      m1: {
        name: string
        spacing: number
        intervalMs: number
        baseLevel: number
        scoreScale: number
        entranceRule: number
      }
    }
    towers: Record<Kind, { name: string; range: number }>
    towerCost(kind: Kind, from: number, to: number): number
    cellKey(x: number, y: number): string
    position(key: string): Point
    canBuild(board: object, x: number, y: number): boolean
    findRoutes(board: object): { ground: (Point[] | null)[] }
    prepare(board: object): unknown
    simulate(plan: unknown, order: string[], config: object): Result
    playBattle(plan: unknown, order: string[], config: object): Generator<Frame, Result>
  }
}
export const B = globals.Battle
export const map = B.maps.m1
export const terrain = globals.TerrainData.m1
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
export function validate(s: Save) {
  if (!Number.isInteger(s.wave) || scores[s.wave] === undefined || typeof s.cleared !== 'boolean')
    return false
  return (
    Object.entries(s.cells).every(
      ([key, t]) =>
        /^[A-J][1-5]$/.test(key) &&
        B.canBuild(board(s.cells), ...B.position(key)) &&
        kinds.includes(t.type) &&
        t.level >= 5 &&
        t.level <= maxLevel &&
        t.level % 5 === 0,
    ) &&
    money(s) >= 0 &&
    !!route(s.cells)
  )
}
export function won(result: Result) {
  return (
    result.termination === 'complete' &&
    !result.pending &&
    result.leaks === 0 &&
    result.defeated === order.length
  )
}
