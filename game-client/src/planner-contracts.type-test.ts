import Battle from '../../defense-planner/src/simulation/battle.js'
import TerrainData from '../../defense-planner/src/data/terrain-data.js'

const spacing: number = Battle.maps.m1.spacing
const tile: number = TerrainData.m1[0][0]
const routes = Battle.findRoutes({})
const route: [number, number][] | null = routes.ground[0]
const result = Battle.simulate(Battle.prepare({}), [], {
  score: 1,
  difficulty: 1,
  spacing,
})
const termination: string = result.termination

void tile
void route
void termination

// @ts-expect-error unknown tower identifiers must be rejected
Battle.towerCost('unknown-tower', 0, 5)
