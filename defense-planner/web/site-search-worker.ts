import Stability from '../src/evaluation/stability.ts';
import type { SearchProgress } from '../src/evaluation/search-orchestration.ts';
import type { WorkerMessage, WorkerRequest } from './site-search.ts';

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  const { board, caps, target } = data;
  const reusable = (board.searchMode === 'timed' || board.searchMode === 'economy') && caps.alnsStrategy !== 'legacy';
  const session = reusable ? data.session ?? {} : undefined;
  let lastStage: string | undefined;
  let lastProgress = -Infinity;
  const progress: SearchProgress = (count, stage, detail) => {
    const now = performance.now();
    if (stage === lastStage && now - lastProgress < 30) return;
    lastStage = stage;
    lastProgress = now;
    self.postMessage({ type: 'progress', count, stage, detail } satisfies WorkerMessage);
  };

  try {
    const result = await Stability.search(board, caps, target, undefined, progress, undefined, undefined, session);
    self.postMessage({ type: 'result', result, ...(session ? { session } : {}) } satisfies WorkerMessage);
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) } satisfies WorkerMessage);
  }
};
