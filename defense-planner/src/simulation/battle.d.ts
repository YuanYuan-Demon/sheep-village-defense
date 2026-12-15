/**
 * Transitional TypeScript boundary for battle.js. All battle DTOs now live
 * in battle-contracts.ts; remove this file when battle.ts owns the API.
 */
import type { BattleConfig, BattleFrame, BattlePlan, BattlePoint, BattleResult, BattleBoard } from './battle-contracts.js';
import type { GridBoard } from './terrain.js';
import type { Route, Routes } from './route-graph.js';
import type { TowerType } from './tower-attributes.js';
export type { BattleConfig, BattleFrame, BattlePlan, BattlePoint, BattleResult, BattleTarget, BattleBoard, BattleEvent } from './battle-contracts.js';
export type BattleTowerType = TowerType;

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
  canBuild(board: GridBoard, x: number, y: number): boolean
  findRoutes(board: GridBoard): Routes
  prepare(board: BattleBoard, route?: Route | Routes): BattlePlan
  simulate(plan: BattlePlan, order: readonly string[], config: BattleConfig): BattleResult
  playBattle(
    plan: BattlePlan,
    order: readonly string[],
    config: BattleConfig,
  ): Generator<BattleFrame, BattleResult, number | undefined>
}
declare const Battle: BattleApi
export default Battle
