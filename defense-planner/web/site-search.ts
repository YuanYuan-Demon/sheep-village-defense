import type { SearchBoard, SearchCaps, SearchProgress, SearchResult, RemoteSearch, ReviewSession } from '../src/evaluation/search-orchestration.ts';
import type { Checkpoint } from '../src/evaluation/formal-review.ts';
import type { SearchMessage, SearchRequest } from './search-protocol.ts';

const workerUrl = new URL('./site-search-worker.js', import.meta.url);
export type WorkerRequest = SearchRequest & { session?: ReviewSession };
export type WorkerMessage = SearchMessage & { session?: ReviewSession };
let saved: ReviewSession | undefined;
let latest = 0;

  async function search(board: SearchBoard, caps: SearchCaps, target: number, checkpoint?: Checkpoint, progress?: SearchProgress, signal?: AbortSignal): Promise<SearchResult> {
    signal?.throwIfAborted();
    const worker = new Worker(workerUrl, { type: 'module' });
    const reusable = (board.searchMode === 'timed' || board.searchMode === 'economy') && caps.alnsStrategy !== 'legacy';
    const generation = reusable ? ++latest : undefined;
    let abort: (() => void) | undefined;
    try {
      const reply = await new Promise<Extract<WorkerMessage, { type: 'result' }>>((resolve, reject) => {
        abort = () => reject(signal?.reason);
        signal?.addEventListener('abort', abort, { once: true });
        worker.onerror = () => reject(new Error('无法运行浏览器求解器。'));
        worker.onmessageerror = () => reject(new Error('无法读取浏览器求解结果。'));
        let pendingProgress = Promise.resolve();
        worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
          pendingProgress = pendingProgress.then(async () => {
            signal?.throwIfAborted();
            if (data.type === 'progress') {
              await checkpoint?.();
              signal?.throwIfAborted();
              await progress?.(data.count, data.stage, data.detail);
            } else if (data.type === 'error') {
              reject(new Error(data.message));
            } else if (data.type === 'result') {
              resolve(data);
            }
          }).catch(reject);
        };
        worker.postMessage({ board, caps, target, ...(reusable && saved ? { session: saved } : {}) } satisfies WorkerRequest);
      });
      signal?.throwIfAborted();
      // Ignore stale replies and detach any stats shared with the public result.
      if (generation === latest && reply.session) saved = structuredClone(reply.session);
      return reply.result;
    } finally {
      if (abort) signal?.removeEventListener('abort', abort);
      worker.terminate();
    }
  }


export const RemoteLayoutSearch: RemoteSearch = { search };
