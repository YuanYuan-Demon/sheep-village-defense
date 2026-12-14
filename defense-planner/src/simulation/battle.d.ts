/**
 * TypeScript boundary for the JavaScript battle engine.
 *
 * Keep this contract aligned with the public API consumed by game-client.
 * The implementation remains battle.js; this file has no runtime output.
 */
export type BattlePoint = [number, number]

export type BattleTowerType =
  | 'shaota'
  | 'paota'
  | 'sandanta'
  | 'xiangqianta'
  | 'bodongta'

export type BattleTarget = {
  index: number
  id: string
  x: number
  y: number
  hp: number
  maxHP: number
  boss?: boolean
  airborne?: boolean
  visible?: boolean
  remaining?: number
  focused?: boolean
}

export type BattleFrame = {
  frame: number
  targets: BattleTarget[]
  spawned: number
  defeated: number
  leaks: number
  bossLeaks?: number
}

export type BattleResult = {
  termination: string
  leaks: number
  defeated: number
  pending: number
  [key: string]: unknown
}

export type BattleConfig = {
  score: number
  difficulty: number
  spacing: number
  intervalMs?: number
  baseLevel?: number
  scoreScale?: number
  entranceRule?: number
  onEvent?: (event: unknown) => void
}

export type BattleMapConfig = {
  name: string
  spacing: number
  intervalMs: number
  baseLevel: number
  scoreScale: number
  entranceRule: number
}

export type BattleApi = {
  maps: { m1: BattleMapConfig }
  towers: Record<BattleTowerType, { name: string; range: number }>
  towerCost(kind: BattleTowerType, from: number, to: number): number
  cellKey(x: number, y: number): string
  position(key: string): BattlePoint
  canBuild(board: object, x: number, y: number): boolean
  findRoutes(board: object): {
    ground: (BattlePoint[] | null)[]
    air: (BattlePoint[] | null)[]
  }
  prepare(board: object, route?: unknown): unknown
  simulate(plan: unknown, order: string[], config: BattleConfig): BattleResult
  playBattle(
    plan: unknown,
    order: string[],
    config: BattleConfig,
  ): Generator<BattleFrame, BattleResult, number | undefined>
}

declare const Battle: BattleApi
export default Battle
