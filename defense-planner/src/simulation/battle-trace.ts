// Diagnostic-only entry point. No trace allocation in the solver's normal path.
import B from './battle.ts';
import S from '../evaluation/stability.ts';
import type { BattlePlan, BattleConfig, BattleEvent } from './battle-contracts.ts';
import type { EvaluationBoard } from '../evaluation/board-constraints.ts';
import type { ReviewMode } from '../evaluation/formal-review.ts';

type SequencedEvent = BattleEvent & { sequence: number };
type Leak = Extract<SequencedEvent, { type: 'leak' }>;
type Pending = Extract<SequencedEvent, { type: 'pending' }>;
type TraceOptions = { interval?: number; maxEvents?: number; write?: (event: SequencedEvent) => void };

export function traceWave(plan: BattlePlan, order: readonly string[], config: BattleConfig, { interval = 25, maxEvents = 250000, write = () => {} }: TraceOptions = {}) {
  if (!Number.isInteger(interval) || interval < 0 || !Number.isInteger(maxEvents) || maxEvents < 0) {
    throw new Error('interval/maxEvents must be nonnegative integers');
  }
  let count = 0, written = 0;
  const leaks: Leak[] = [], pending: Pending[] = [];
  const result = B.simulate(plan, order, {
    ...config, traceInterval: interval,
    onEvent(event) {
      const sequence = count++;
      if (event.type === 'leak') leaks.push({ ...event, sequence });
      if (event.type === 'pending') pending.push({ ...event, sequence });
      if (written < maxEvents) {
        write({ ...event, sequence });
        written++;
      }
    },
  });
  return {
    result, eventCount: count, written, truncated: written < count,
    exitLeaks: leaks.filter(event => event.reason === 'exit'),
    routeLeaks: leaks.filter(event => event.reason === 'no-route'),
    pending,
  };
}

export function review(board: EvaluationBoard, mode: ReviewMode, count: number) {
  return S.prepareTraceReview(board, mode, count);
}

