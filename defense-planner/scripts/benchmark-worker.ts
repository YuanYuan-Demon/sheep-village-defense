import { parentPort, workerData } from 'node:worker_threads';
import { run } from './benchmark.ts';
import type { BenchmarkWorkerRequest, BenchmarkWorkerResult } from './benchmark.ts';

async function main() {
  const { task, options } = workerData as BenchmarkWorkerRequest;
  const channel = parentPort;
  if (!channel) throw Error('Missing benchmark worker port');
  let layout: unknown = null;
  // Capture the normal exporter output, but leave actual disk I/O to main.
  const output = options['no-save'] ? null : {
    saveLayout(name: string, repetition: number, value: unknown) {
      if (name !== task.name || repetition !== task.repetition) throw new Error('Mismatched worker task');
      layout = value;
      return null;
    },
  };
  const record = await run(task.name, options, task.repetition, output);
  channel.postMessage({ record, layout } satisfies BenchmarkWorkerResult);
}
main().catch(error => { throw error; });
