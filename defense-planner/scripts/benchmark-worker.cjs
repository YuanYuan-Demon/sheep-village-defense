'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { run } = require('./benchmark.cjs');

async function main() {
  const { task, options } = workerData;
  let layout = null;
  // Capture the normal exporter output, but leave actual disk I/O to main.
  const output = options['no-save'] ? null : {
    saveLayout(name, repetition, value) {
      if (name !== task.name || repetition !== task.repetition) throw new Error('Mismatched worker task');
      layout = value;
      return null;
    },
  };
  const record = await run(task.name, options, task.repetition, output);
  parentPort.postMessage({ record, layout });
}
main().catch(error => { throw error; });
