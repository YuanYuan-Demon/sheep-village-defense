import Stability from '../src/evaluation/stability.ts';
import type { SearchProgress } from '../src/evaluation/search-orchestration.ts';
import type { SearchMessage, SearchRequest } from './search-protocol.ts';

self.onmessage = async ({ data: { board, caps, target } }: MessageEvent<SearchRequest>) => {
  let lastStage: string | undefined;
  let lastProgress = -Infinity;
  const progress: SearchProgress = (count, stage, detail) => {
    const now = performance.now();
    if (stage === lastStage && now - lastProgress < 30) return;
    lastStage = stage;
    lastProgress = now;
    self.postMessage({ type: 'progress', count, stage, detail } satisfies SearchMessage);
  };

  try {
    const result = await Stability.search(board, caps, target, undefined, progress);
    self.postMessage({ type: 'result', result } satisfies SearchMessage);
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) } satisfies SearchMessage);
  }
};
