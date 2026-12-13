import type { Frame, Result, Shot, ReplayBatch, ReplayFrame } from './rules'

// Engine yields a view BEFORE firing for that step. Advance once more to
// associate each view with its own fire events rather than the next batch.
export const BATCH_SIZE = 128
export const LOW_WATER = 32

export class ReplayProducer {
  private current?: IteratorResult<Frame, Result>
  private ended = false

  private iterator: Generator<Frame, Result>
  private events: Shot[]

  constructor(iterator: Generator<Frame, Result>, events: Shot[]) {
    this.iterator = iterator
    this.events = events
  }

  pull(): ReplayBatch {
    if (this.ended) throw Error('Replay already completed')
    this.current ??= this.iterator.next()
    const frames: ReplayFrame[] = []
    while (!this.current.done && frames.length < BATCH_SIZE) {
      const frame = this.current.value
      this.current = this.iterator.next()
      const shots = this.events.splice(0)
      frames.push({ frame, shots })
    }
    if (this.current.done) {
      this.ended = true
      return { type: 'batch', frames, result: this.current.value }
    }
    return { type: 'batch', frames }
  }
}

type Read = { type: 'frame'; value: ReplayFrame } | { type: 'end'; result: Result } | { type: 'wait' }

// One request in flight. At most BATCH_SIZE + LOW_WATER buffered frames,
// excluding the frame already being displayed and the producer's lookahead.
export class ReplayBuffer {
  private frames: ReplayFrame[] = []
  private final?: Result
  private pending = true // initial batch is requested with the play command
  private ended = false

  receive(batch: ReplayBatch) {
    if (!this.pending || this.final || this.ended ||
        batch.frames.length > BATCH_SIZE ||
        (!batch.frames.length && !batch.result) ||
        this.frames.length + batch.frames.length > BATCH_SIZE + LOW_WATER)
      throw Error('Unexpected replay batch')
    this.pending = false
    this.frames.push(...batch.frames)
    this.final = batch.result
  }

  requestMore(): boolean {
    if (this.pending || this.final || this.ended || this.frames.length > LOW_WATER) return false
    this.pending = true
    return true
  }

  read(): Read {
    if (this.ended) return { type: 'wait' }
    const value = this.frames.shift()
    if (value) return { type: 'frame', value }
    if (this.final) {
      this.ended = true
      return { type: 'end', result: this.final }
    }
    return { type: 'wait' }
  }

  get buffered() { return this.frames.length }
}
