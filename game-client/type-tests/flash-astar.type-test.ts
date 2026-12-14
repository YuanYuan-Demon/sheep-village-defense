import FlashAStar from '../../defense-planner/src/simulation/flash-astar.js'

const edges = new Map<string, string[]>([
  ['A1', ['B1']],
  ['B1', ['C1']],
  ['C1', []],
])
const costMap = new Map<string, number>([['B1', 25]])

const route: { path: string[]; cost: number } | null = FlashAStar.find(
  edges,
  'A1',
  'C1',
  {
    costMap,
    hasTeleport: false,
    maxTries: 100,
    neighbors: key => edges.get(key) ?? [],
  },
)
const best: { path: string[]; cost: number; exit: string } | null =
  FlashAStar.bestExit({ edges, exits: ['C1'] }, 'A1', { costMap })

void route
void best

// @ts-expect-error graph keys and endpoints are string grid keys
FlashAStar.find(edges, 1, 'C1')

// @ts-expect-error each adjacency list must contain grid keys
FlashAStar.find(new Map<string, number[]>([['A1', [1]]]), 'A1', 'C1')

// @ts-expect-error cost-map values must be numbers
FlashAStar.find(edges, 'A1', 'C1', { costMap: new Map([['B1', 'blocked']]) })

// @ts-expect-error a neighbor provider must return an array of grid keys
FlashAStar.find(edges, 'A1', 'C1', { neighbors: () => 'B1' })

// @ts-expect-error teleport mode must be boolean
FlashAStar.find(edges, 'A1', 'C1', { hasTeleport: 1 })

// @ts-expect-error exit identifiers must be grid keys
FlashAStar.bestExit({ edges, exits: [1] }, 'A1')
