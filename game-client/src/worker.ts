import { B, board, map, order, scores, validate, won, money } from './rules'
import type { Job, Save, Cells, Kind, Replay, Frame, Shot } from './rules'

const config = (s: Save) => ({
  score: scores[s.wave],
  difficulty: 1,
  spacing: map.spacing,
  intervalMs: map.intervalMs,
  baseLevel: map.baseLevel,
  scoreScale: map.scoreScale,
  entranceRule: map.entranceRule,
})
function play(s: Save): Replay {
  const shots: Shot[] = []
  const frames: Frame[] = []
  const iterator = B.playBattle(B.prepare(board(s.cells)), order, {
    ...config(s),
    onEvent(e: Shot) {
      if (e.type === 'fire') shots.push(e)
    },
  })
  for (;;) {
    const step = iterator.next()
    if (step.done) return { frames, shots, result: step.value }
    frames.push(step.value)
  }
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

self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    if (!validate(data.state)) throw new Error('当前布阵无效')
    self.postMessage(data.mode === 'play' ? play(data.state) : suggest(data.state))
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
