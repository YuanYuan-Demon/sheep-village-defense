import type { SearchBoard, SearchCaps, SearchProgress, SearchResult, RemoteSearch } from '../src/evaluation/search-orchestration.ts';
import type { Checkpoint } from '../src/evaluation/formal-review.ts';
import type { SearchMessage, SearchRequest } from './search-protocol.ts';

const workerUrl = new URL('./site-search-worker.js', import.meta.url);

  async function search(board: SearchBoard, caps: SearchCaps, target: number, checkpoint?: Checkpoint, progress?: SearchProgress, signal?: AbortSignal): Promise<SearchResult> {
    signal?.throwIfAborted();
    const worker = new Worker(workerUrl, { type: 'module' });
    let abort: (() => void) | undefined;
    try {
      return await new Promise<SearchResult>((resolve, reject) => {
        abort = () => reject(signal?.reason);
        signal?.addEventListener('abort', abort, { once: true });
        worker.onerror = () => reject(new Error('无法运行浏览器求解器。'));
        worker.onmessageerror = () => reject(new Error('无法读取浏览器求解结果。'));
        let pendingProgress = Promise.resolve();
        worker.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
          pendingProgress = pendingProgress.then(async () => {
            signal?.throwIfAborted();
            if (data.type === 'progress') {
              await checkpoint?.();
              signal?.throwIfAborted();
              await progress?.(data.count, data.stage, data.detail);
            } else if (data.type === 'error') {
              reject(new Error(data.message));
            } else if (data.type === 'result') {
              resolve(data.result);
            }
          }).catch(reject);
        };
        worker.postMessage({ board, caps, target } satisfies SearchRequest);
      });
    } finally {
      if (abort) signal?.removeEventListener('abort', abort);
      worker.terminate();
    }
  }


export const RemoteLayoutSearch: RemoteSearch = { search };
