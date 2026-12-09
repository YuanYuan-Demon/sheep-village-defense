(() => {
  'use strict';

  const launchHint = '请在项目根目录运行 node defense-planner/server/serve.cjs，再打开终端显示的本地地址。';

  async function search(board, caps, target, checkpoint, progress, signal) {
    if (globalThis.location?.protocol === 'file:') throw new Error(launchHint);
    let response;
    try {
      response = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ board, caps, target }),
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('无法连接本地求解服务。' + launchHint);
    }
    if (response.status === 404 || response.status === 405 || !response.body
        || !response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
      await response.body?.cancel();
      throw new Error(launchHint);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop();
        for (const line of lines) {
          if (!line) continue;
          const wait = checkpoint?.();
          if (wait) await wait;
          const message = JSON.parse(line);
          if (message.type === 'progress') await progress?.(message.count, message.stage, message.detail);
          if (message.type === 'error') throw new Error(message.message);
          if (message.type === 'result') return message.result;
        }
      }
      throw new Error('本地求解服务在返回结果前断开。');
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  globalThis.RemoteLayoutSearch = { search };
})();
