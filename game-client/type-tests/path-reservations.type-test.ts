import PathReservations from '../../defense-planner/src/simulation/path-reservations.js'

const cells = ['A1', 'B1', 'C1']
const Ledger = PathReservations.PathReservations
const ledger = new Ledger(cells)
const owner = { id: 'wolf-1' }

ledger.reserve(owner, ['B1', 'C1'], -20)
const next: string | undefined = ledger.next(owner)
const remaining: string[] = ledger.remaining(owner)
const snapshot: Map<string, number> = ledger.snapshot()
const size: number = ledger.size
const hasOwner: boolean = ledger.has(owner)
const shifted: string = ledger.shift(owner, 'B1')
const cleared: number = ledger.clear(owner)
const resetOwners: number = ledger.resetCosts()
ledger.assertSettled()

const route = ledger.replan('wolf-2', 'A1', -5, (start, costs) => {
  const startKey: string = start
  const reservedCost: number | undefined = costs.get('B1')
  costs.set('A1', 10)
  return {
    path: ['B1', 'C1'],
    cost: 200,
    exit: 'C1',
    metadata: { source: 'type-test' },
  }
})
if (route) {
  const path: string[] = route.path
  const cost: number = route.cost
  const exit: string | undefined = route.exit
  const metadataSource: string = route.metadata.source
  void [path, cost, exit, metadataSource]
}

const preview = ledger.replan('preview', 'A1', 0,
  start => ({ path: [start], cost: 0 }),
  { checkOnly: true },
)
if (preview) {
  const previewPath: string[] = preview.path
  void previewPath
}

void [next, remaining, snapshot, size, hasOwner, shifted, cleared, resetOwners, route, preview]

// @ts-expect-error constructor cells must be an iterable of grid keys
new Ledger(42)

// @ts-expect-error every map cell must be a string grid key
new Ledger(['A1', 2])

// @ts-expect-error null is not a valid reservation owner
ledger.reserve(null, ['A1'], 0)

// @ts-expect-error path nodes must be string grid keys
ledger.reserve('wolf-3', [1], 0)

// @ts-expect-error charm is an integer number, not a string
ledger.reserve('wolf-3', ['A1'], '-5')

// @ts-expect-error expected path node must be a grid key
ledger.shift(owner, 1)

// @ts-expect-error current position must be a grid key
ledger.replan(owner, 1, 0, () => null)

// @ts-expect-error search results must include a string path and numeric cost
ledger.replan(owner, 'A1', 0, () => ({ path: [1], cost: 0 }))

// @ts-expect-error checkOnly must be boolean
ledger.replan(owner, 'A1', 0, start => ({ path: [start], cost: 0 }), { checkOnly: 1 })
