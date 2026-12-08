(() => {
  'use strict';

  const workerUrl = new URL('site-search-worker.js', document.currentScript.src);

  async function search(board, caps, target, checkpoint, progress, signal) {
    signal?.throwIfAborted();
    const worker = new Worker(workerUrl);
    let abort;
    try {
      return await new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal?.addEventListener('abort', abort, { once: true });
        worker.onerror = () => reject(new Error('无法运行浏览器求解器。'));
        worker.onmessageerror = () => reject(new Error('无法读取浏览器求解结果。'));
        let pendingProgress = Promise.resolve();
        worker.onmessage = ({ data }) => {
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
        worker.postMessage({ board, caps, target });
      });
    } finally {
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    }
  }

  globalThis.RemoteLayoutSearch = { search };
})();
