'use strict';

// Diagnostic-only entry point. No trace allocation in the solver's normal path.
require('../data/data.js');
require('../data/terrain-data.js');
require('../simulation/battle.js');
require('../evaluation/stability.js');
const B = globalThis.Battle, S = globalThis.Stability;

function traceWave(plan, order, config, { interval = 25, maxEvents = 250000, write = () => {} } = {}) {
  if (!Number.isInteger(interval) || interval < 0 || !Number.isInteger(maxEvents) || maxEvents < 0) {
    throw new Error('interval/maxEvents must be nonnegative integers');
  }
  let count = 0, written = 0;
  const leaks = [], pending = [];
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

function review(board, mode, count) {
  return S.prepareTraceReview(board, mode, count);
}

module.exports = { traceWave, review };
