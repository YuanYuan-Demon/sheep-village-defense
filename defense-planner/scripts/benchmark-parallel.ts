import { Worker } from 'node:worker_threads';

export function resolveJobs(requested: number | 'auto', total: number, available: number) {
  if (!Number.isSafeInteger(total) || total < 1) throw new Error('No benchmark tasks');
  const limit = requested === 'auto' ? Math.max(1, available) : requested;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid jobs');
  return Math.min(limit, total);
}

// Fixed concurrency, no new tasks after a failure; already running tasks
// finish and are archived before the caller receives the first error.
type Callbacks<T, R> = { onStart?: (task: T) => void; onComplete?: (task: T, result: R) => void; onError?: (task: T, error: unknown) => void };
export async function runJobs<T, R>(tasks: readonly T[], limit: number, execute: (task: T) => Promise<R>, { onStart, onComplete, onError }: Callbacks<T, R> = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid jobs');
  let next = 0, firstError: unknown = null;
  async function lane() {
    while (!firstError && next < tasks.length) {
      const task = tasks[next++];
      try {
        onStart?.(task);
        const result = await execute(task);
        onComplete?.(task, result);
      } catch (error) {
        firstError ??= error;
        try { onError?.(task, error); } catch { /* preserve original error */ }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, lane));
  if (firstError) throw firstError;
}

// A fresh worker per task keeps caches and global solver state isolated.
// Wait for exit, not just a message, before freeing a concurrency slot.
export function runWorker<R extends { record: unknown }>(filename: string, workerData: unknown): Promise<R> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(filename, { workerData });
    let result: R | undefined, failure: unknown;
    worker.on('message', value => { result = value; });
    worker.on('messageerror', error => { failure ??= error; });
    worker.on('error', error => { failure ??= error; });
    worker.once('exit', code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error('Benchmark worker exited with code ' + code));
      else if (!result?.record) reject(new Error('Benchmark worker returned no result'));
      else resolve(result);
    });
  });
}
