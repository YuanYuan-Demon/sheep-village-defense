import { cellKey, position, distance, inside, faces, outside, directions, terrainDirections, manualDirections } from '../../defense-planner/src/simulation/grid-geometry.js'

const key: string = cellKey(0, 0)
const point: [number, number] = position(key)
const gap: number = distance(...point, 2, 3)
const contained: boolean = inside({ width: 4, height: 3 }, ...point)
const edges: ('north' | 'east' | 'south' | 'west')[] = faces(...point, 4, 3)
const exterior: [number, number] = outside({ cell: key, dir: 'north', length: 2 })
const explicit: [number, number] = outside({ cell: key, dir: 'east', length: 2 }, 0)
const delta: [number, number] = directions.north
const steps: [number, number][][] = [terrainDirections, manualDirections]
void [gap, contained, edges, exterior, explicit, delta, steps]

// @ts-expect-error coordinates are numbers
cellKey('0', 0)
// @ts-expect-error cell keys are strings
position(1)
// @ts-expect-error board must include both dimensions
inside({ width: 4 }, 0, 0)
// @ts-expect-error only cardinal directions are valid
outside({ cell: key, dir: 'diagonal', length: 1 })
// @ts-expect-error length must be numeric
outside({ cell: key, dir: 'west', length: '2' })
// @ts-expect-error distance needs four coordinates
distance(0, 1, 2)
