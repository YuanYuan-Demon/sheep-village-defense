import { B, board, map, order, scores, validate, won, money } from './rules'
import type { WorkerRequest, WorkerResponse, Save, Cells, Kind, Shot } from './rules'
import { ReplayProducer } from './replay-stream'

function isShotEvent(value: unknown): value is Shot {
  if (typeof value !== 'object' || value === null) return false
  const event = value as Record<string, unknown>
  return event.type === 'fire' &&
    typeof event.tower === 'string' &&
    typeof event.frame === 'number' &&
    (event.wolf === undefined || typeof event.wolf === 'number')
}

const config = (s: Save) => ({
  score: scores[s.wave],
  difficulty: 1,
  spacing: map.spacing,
  intervalMs: map.intervalMs,
  baseLevel: map.baseLevel,
  scoreScale: map.scoreScale,
  entranceRule: map.entranceRule,
})
function play(s: Save) {
  const shots: Shot[] = []
  const iterator = B.playBattle(B.prepare(board(s.cells)), order, {
    ...config(s),
    onEvent(event: unknown) {
      if (isShotEvent(event)) shots.push(event)
    },
  })
  return new ReplayProducer(iterator, shots)
}

// Small bounded search for this one level. Every candidate uses the planner's simulator.
function suggest(s: Save): Cells {
  const candidates: Cells[] = [s.cells]
  for (const level of [15, 20, 25, 30, 35]) {
    for (const key of ['D4', 'E4', 'C3']) {
      for (const type of ['shaota', 'sandanta'] as Kind[]) {
        candidates.push({
          E2: { type: 'shaota', level },
          [key]: { type, level },
          F3: { type: 'paota', level: 5 },
        })
      }
    }
  }
  const funds = (cells: Cells) => money({ ...s, cells })
  for (const cells of candidates.sort((a, b) => funds(b) - funds(a))) {
    if (validate({ ...s, cells }) && won(B.simulate(B.prepare(board(cells)), order, config(s))))
      return cells
  }
  throw new Error('当前预算没有找到可通关布局')
}

let producer: ReplayProducer | undefined
const send = (message: WorkerResponse) => self.postMessage(message)
self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.mode === 'pull') {
      if (!producer) throw Error('No active replay')
      const batch = producer.pull()
      if (batch.result) producer = undefined
      send(batch)
      return
    }
    if (producer) throw Error('Replay already active')
    if (!validate(data.state)) throw new Error('当前布阵无效')
    if (data.mode === 'suggest') {
      send({ type: 'suggestion', cells: suggest(data.state) })
    } else {
      producer = play(data.state)
      const batch = producer.pull()
      if (batch.result) producer = undefined
      send(batch)
    }
  } catch (e) {
    producer = undefined
    send({ type: 'error', error: String(e) })
  }
}
