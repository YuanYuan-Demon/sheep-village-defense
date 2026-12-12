'use strict';

importScripts('../src/data/data.js', '../src/data/terrain-data.js', '../src/simulation/flash-astar.js',
  '../src/simulation/path-reservations.js', '../src/simulation/flash-airborne-geometry.js', '../src/simulation/battle.js', '../src/optimizer/solver-topology.js',
  '../src/optimizer/solver-evaluation.js', '../src/optimizer/solver-seeds.js', '../src/optimizer/solver-neighborhoods.js',
  '../src/optimizer/solver-alns.js', '../src/optimizer/solver-alns-policy.js', '../src/optimizer/solver.js', '../src/evaluation/stability.js');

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
