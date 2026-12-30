import { once } from 'node:events';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import B from '../src/simulation/battle.ts';
import type { BattleResult } from '../src/simulation/battle-contracts.ts';
import { canEvaluate, maps } from '../src/evaluation/board-constraints.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { ReviewBatch } from '../src/evaluation/formal-review.ts';
import { replayConfig, waveConfig } from '../src/evaluation/wave-sampling.ts';
import type { WaveSample } from '../src/evaluation/wave-sampling.ts';

const workerTag = 'formal-review-batch';
type Job = { board: EvaluationBoard; waves: readonly WaveSample[] };
type ReviewPool = { run: ReviewBatch; close: () => Promise<void> };

if (!isMainThread && workerData === workerTag) {
  const port = parentPort;
  if (!port) throw Error('Missing review worker port');
  port.on('message', ({ board, waves }: Job) => {
    const map = maps[board.scenario.map];
    const plan = B.prepare(board, canEvaluate(board));
    const config = { ...waveConfig(board, map), terminationPolicy: 'adaptive' as const };
    port.postMessage(waves.map(wave => B.simulate(plan, wave.order, replayConfig(config, map, wave))));
  });
}

function mode(wave: WaveSample) {
  return wave.bossWave ? 'boss' : wave.randomBossIndex === undefined ? 'ordinary' : 'randomBoss';
}

// The search worker owns one pool. It stays responsive to cancellation while
// two simulation workers handle contiguous ranges of a single formal batch.
export function createReviewPool(): ReviewPool | undefined {
  if (os.availableParallelism() < 2) return undefined;
  const workers: Worker[] = [];
  const controller = new AbortController();
  const { signal } = controller;
  let closing: Promise<void> | undefined;
  let busy = false;

  function stop(reason: unknown): Promise<void> {
    if (!closing) {
      controller.abort(reason);
      closing = Promise.all(workers.map(worker => worker.terminate())).then(() => {});
    }
    return closing;
  }

  function launch() {
    const worker = new Worker(new URL(import.meta.url), { workerData: workerTag });
    workers.push(worker);
    worker.on('error', stop);
    worker.on('messageerror', stop);
    worker.once('exit', code => stop(new Error('正式复测线程提前退出，退出码 ' + code)));
    return worker;
  }

  const run: ReviewBatch = async (board, waves) => {
    signal.throwIfAborted();
    if (busy) throw Error('上一批正式复测尚未完成。');
    if (!waves.length) return [];
    if (waves.length > 8 || waves.some(wave => mode(wave) !== mode(waves[0]))) {
      throw Error('正式复测每批最多八个同类波次。');
    }
    busy = true;
    try {
      const split = Math.ceil(waves.length / 2);
      const chunks = [waves.slice(0, split), waves.slice(split)].filter(chunk => chunk.length);
      const results = await Promise.all(chunks.map(async (chunk, index) => {
        const worker = workers[index] ?? launch();
        worker.postMessage({ board, waves: chunk } satisfies Job);
        const [part] = await once(worker, 'message', { signal });
        return part as BattleResult[];
      }));
      return results.flat();
    } catch (error) {
      await stop(error);
      throw signal.reason;
    } finally {
      busy = false;
    }
  };

  return { run, close: () => stop(new DOMException('已停止', 'AbortError')) };
}
