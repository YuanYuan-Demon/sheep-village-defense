'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('shared-engine audit loads the ESM engine and matches simulation with playback in Node', async () => {
  const { runWave } = await import('./shared-engine-browser.mjs');
  const result = runWave();
  assert.equal(result.simulation.termination, 'complete');
  assert.equal(result.simulation.defeated, 2);
  assert.equal(result.simulation.frames, result.frames);
  assert(result.frames > 0);
  assert.deepEqual(result.simulation, result.playback);
});
