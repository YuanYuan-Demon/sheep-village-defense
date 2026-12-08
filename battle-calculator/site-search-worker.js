'use strict';

importScripts('data.js', 'terrain-data.js', 'battle.js', 'solver-topology.js',
  'solver-evaluation.js', 'solver-seeds.js', 'solver-neighborhoods.js',
  'solver-alns.js', 'solver.js', 'stability.js');

self.onmessage = async ({ data: { board, caps, target } }) => {
  let lastStage;
  let lastProgress = -Infinity;
  const progress = (count, stage, detail) => {
    const now = performance.now();
    if (stage === lastStage && now - lastProgress < 30) return;
    lastStage = stage;
    lastProgress = now;
    self.postMessage({ type: 'progress', count, stage, detail });
  };

  try {
    const result = await globalThis.Stability.search(board, caps, target, undefined, progress);
    self.postMessage({ type: 'result', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
