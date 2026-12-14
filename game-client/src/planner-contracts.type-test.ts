import Battle, { type BattleFrame, type BattleResult } from '../../defense-planner/src/simulation/battle.js'
import TerrainData from '../../defense-planner/src/data/terrain-data.js'

const mapName: string = Battle.maps.m1.name
const spacing: number = Battle.maps.m1.spacing
const towerRange: number = Battle.towers.shaota.range
const position: [number, number] = Battle.position('A1')
const tile: number = TerrainData.m1[0][0]
const routes = Battle.findRoutes({})
const route: [number, number][] | null = routes.ground[0]
const result = Battle.simulate(Battle.prepare({}), [], {
  score: 1,
  difficulty: 1,
  spacing,
})
const termination: string = result.termination
const iterator = Battle.playBattle(Battle.prepare({}), [], {
  score: 1,
  difficulty: 1,
  spacing,
})
const next = iterator.next()
if (next.done) {
  const completed: BattleResult = next.value
  void completed
} else {
  const frame: BattleFrame = next.value
  void frame
}

void mapName
void towerRange
void position
void tile
void route
void termination

// @ts-expect-error unknown tower identifiers must be rejected
Battle.towerCost('unknown-tower', 0, 5)

// @ts-expect-error score, difficulty and spacing are required
Battle.simulate(Battle.prepare({}), [], { score: 1, spacing })
