'use strict';

// Test the existing solver and the animation iterator with the same inputs and no Flash.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const files = ['data/data.js', 'data/terrain-data.js', 'simulation/battle.js']
  .map(file => path.resolve(__dirname, '../../defense-planner/src', file));

function runWave() {
  const engine = globalThis.Battle;
  const order = ['dahuil', 'xiaohuil'];
  const config = { score: 99, difficulty: 1.3, spacing: 60, timingIndex: 0 };
  const simulation = engine.simulate(engine.prepare(engine.preset()), order, config);
  const replay = engine.playBattle(engine.prepare(engine.preset()), order, config);
  let frames = 0;
  for (;;) {
    const step = replay.next();
    if (step.done) return { simulation, playback: step.value, frames };
    frames++;
  }
}

async function main() {
  for (const file of files) require(file);
  const node = runWave();
  assert.equal(node.simulation.termination, 'complete');
  assert.equal(node.simulation.defeated, 2);
  assert.equal(node.simulation.frames, node.frames);
  assert(node.frames > 0);
  assert.deepEqual(node.simulation, node.playback);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    for (const file of files) await page.addScriptTag({ path: file });
    assert.deepEqual(await page.evaluate(runWave), node);
    console.log(process.version, browser.version(), node.simulation);
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
