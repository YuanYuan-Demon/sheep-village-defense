import http from 'node:http';
import type { IncomingMessage, ServerResponse, OutgoingHttpHeaders } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBrowserModule } from '../scripts/browser-module.cjs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import S from '../src/evaluation/stability.ts';
import { validateSearch } from './search-request.ts';
import type { SearchProgress } from '../src/evaluation/search-orchestration.ts';
import type { SearchRequest, SearchMessage } from '../web/search-protocol.ts';

const filename = fileURLToPath(import.meta.url);
type ActiveJob = { cancel: () => void; client: string; exited: Promise<void>; draining: () => boolean };
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 128 * 1024;
const STREAM_TYPE = 'application/x-ndjson; charset=utf-8';
const projectRoot = path.join(path.dirname(filename), '..');
const staticFiles = new Map<string, string>([
  ['index.html', 'web/index.html'], ['app.js', 'web/app.js'],
  ['style.css', 'web/style.css'], ['browser-search.js', 'web/browser-search.js'],
  ...['index.html', 'app.js', 'style.css', 'browser-search.js', 'plan-state.js', 'plan-storage.js', 'board-editor.js', 'map-picker.js', 'report-view.js', 'boss-playback.js', 'search-controller.js', 'board-view.js', 'gem-ui.js', 'building-ui.js', 'cell-editor.js', 'scenario-form.js', 'plan-io.js'].map(name => ['web/' + name, 'web/' + name] as const),
  ...['plan-state.js', 'plan-storage.js', 'board-editor.js', 'map-picker.js', 'report-view.js', 'boss-playback.js', 'search-controller.js', 'board-view.js', 'gem-ui.js', 'building-ui.js', 'cell-editor.js', 'scenario-form.js', 'plan-io.js'].map(name => [name, 'web/' + name] as const),
  ...['src/data/data.js', 'src/data/terrain-data.js', 'src/simulation/flash-astar.js',
    'src/simulation/path-reservations.js', 'src/simulation/flash-airborne-geometry.js', 'src/simulation/grid-geometry.js', 'src/simulation/terrain.js', 'src/simulation/route-graph.js', 'src/simulation/tower-attributes.js', 'src/simulation/simulation-math.js', 'src/simulation/dynamic-paths.js', 'src/simulation/damage-status.js', 'src/simulation/wolf-lifecycle.js', 'src/simulation/wolf-skills.js', 'src/simulation/tower-combat.js', 'src/simulation/projectiles.js', 'src/simulation/battle-path-helpers.js', 'src/simulation/battle-progress.js', 'src/simulation/battle.js',
    'src/optimizer/solver-topology.js', 'src/optimizer/solver-evaluation.js', 'src/optimizer/solver-seeds.js',
    'src/optimizer/resource-neighborhoods.js', 'src/optimizer/solver-neighborhoods.js', 'src/optimizer/solver-alns.js', 'src/optimizer/solver-alns-policy.js',
    'src/optimizer/solver.js', 'src/evaluation/wave-sampling.js', 'src/evaluation/board-constraints.js', 'src/evaluation/evaluation-stats.js', 'src/evaluation/formal-review.js', 'src/evaluation/search-orchestration.js', 'src/evaluation/defense-objective.js', 'src/evaluation/stability.js'].map(name => [name, name] as const),
]);

function runWorker({ board, caps, target }: SearchRequest): void {
  const channel = parentPort;
  if (!channel) throw Error('Missing search worker port');
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  channel.on('message', cancel);
  let lastYield = performance.now();
  function checkCancellation() {
    if (cancelled) throw new DOMException('已停止', 'AbortError');
  }
  function checkpoint() {
    checkCancellation();
    if (performance.now() - lastYield < 15) return undefined;
    lastYield = performance.now();
    return new Promise<void>((resolve) => setImmediate(resolve)).then(checkCancellation);
  }

  let lastStage: string | undefined;
  let lastProgress = -Infinity;
  const progress: SearchProgress = (count, stage, detail) => {
    checkCancellation();
    const now = performance.now();
    if (stage === lastStage && now - lastProgress < 30) return;
    lastStage = stage;
    lastProgress = now;
    channel.postMessage({ type: 'progress', count, stage, detail });
  };

  S.search(board, caps, target, checkpoint, progress)
    .then((result) => {
      checkCancellation();
      channel.postMessage({ type: 'result', result });
    })
    .catch((error) => {
      if (!cancelled) channel.postMessage({ type: 'error', message: errorMessage(error) });
    })
    .finally(() => channel.close());
}

function send(response: ServerResponse, status: number, message: string, headers: OutgoingHttpHeaders = {}) {
  response.writeHead(status, { 'Content-Type': STREAM_TYPE, ...headers });
  response.end(JSON.stringify({ type: 'error', message }) + '\n');
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const tooLarge = () => Object.assign(new Error('阵型数据超过请求大小限制。'), { status: 413 });
    request.on('error', reject);
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
      request.resume();
      reject(tooLarge());
      return;
    }
    function receive(chunk: Buffer) {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) {
        chunks.push(chunk);
        return;
      }
      request.off('data', receive);
      reject(tooLarge());
    }
    request.on('data', receive);
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无法读取阵型 JSON。'));
      }
    });
  });
}

export function serve(port: number) {
  let job: ActiveJob | undefined;
  let waitingRetry = false;
  const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const { host, origin } = request.headers;
    const address = server.address();
    const actualPort = typeof address === 'object' ? address?.port : undefined;
    if (![`${HOST}:${actualPort}`, `localhost:${actualPort}`].includes(host ?? '')
        || (origin && origin !== `http://${host}`)) {
      send(response, 403, '仅允许使用这个本地计算器页面。');
      return;
    }

    const pathname = (request.url ?? '').split('?', 1)[0];
    if (pathname === '/api/search') {
      if (request.method !== 'POST') {
        send(response, 405, '搜索接口需要 POST 请求。', { Allow: 'POST' });
        return;
      }
      if (request.headers['content-type']?.split(';', 1)[0].trim() !== 'application/json') {
        send(response, 415, '搜索参数须为 JSON。');
        return;
      }
      const client = JSON.stringify([host, origin, request.socket.remoteAddress]);
      const unavailable = () => waitingRetry || (job && (job.client !== client || !job.draining()));
      if (unavailable()) {
        send(response, 429, '本地求解器正在运行，请稍后再试。');
        return;
      }

      let data: SearchRequest;
      try {
        data = validateSearch(await readJson(request));
      } catch (error) {
        const status = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : 400;
        if (!response.destroyed) send(response, status, errorMessage(error), { Connection: 'close' });
        return;
      }
      if (response.destroyed) return;
      if (unavailable()) {
        send(response, 429, '本地求解器正在运行，请稍后再试。');
        return;
      }
      if (job) {
        // Allow a single retry while the previous worker shuts down.
        waitingRetry = true;
        let closed: () => void = () => {};
        const disconnected = new Promise<void>((resolve) => {
          closed = resolve;
          response.once('close', closed);
        });
        await Promise.race([job.exited, disconnected]);
        response.off('close', closed);
        waitingRetry = false;
        if (response.destroyed) return;
      }
      let worker: Worker;
      try {
        worker = new Worker(new URL(import.meta.url), { workerData: data });
      } catch (error) {
        send(response, 500, errorMessage(error));
        return;
      }
      let cancelTimeout: ReturnType<typeof setTimeout> | undefined;
      let complete = false;
      function cancel() {
        if (complete || cancelTimeout) return;
        worker.postMessage({ type: 'cancel' });
        cancelTimeout = setTimeout(() => worker.terminate(), 3000);
        cancelTimeout.unref();
      }
      let resolveExit: () => void = () => {};
      const exited = new Promise<void>((resolve) => { resolveExit = resolve; });
      job = { cancel, client, exited, draining: () => complete || response.destroyed || Boolean(cancelTimeout) };
      response.on('close', cancel);
      response.writeHead(200, { 'Content-Type': STREAM_TYPE });
      response.flushHeaders();
      function report(message: SearchMessage) {
        if (complete || response.destroyed) return;
        const line = JSON.stringify(message) + '\n';
        if (message.type === 'progress') {
          if (!response.writableNeedDrain) response.write(line);
        } else {
          complete = true;
          response.end(line);
        }
      }
      worker.on('message', report);
      worker.on('error', (error) => report({ type: 'error', message: error.message }));
      worker.on('exit', () => {
        if (cancelTimeout) clearTimeout(cancelTimeout);
        job = undefined;
        resolveExit();
        report({ type: 'error', message: '求解进程提前退出。' });
      });
      return;
    }

    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!staticFiles.has(name)) {
      send(response, 404, '页面不存在。');
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(response, 405, '此地址只提供页面资源。', { Allow: 'GET, HEAD' });
      return;
    }
    try {
      const file = readBrowserModule(path.join(projectRoot, staticFiles.get(name)!));
      const types: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
      response.writeHead(200, {
        'Content-Type': types[path.extname(name)] + '; charset=utf-8', 'Content-Length': file.length,
      });
      response.end(request.method === 'HEAD' ? undefined : file);
    } catch {
      send(response, 500, '无法读取页面资源。');
    }
  });
  server.maxConnections = 24;
  server.on('error', (error: Error) => {
    console.error('启动本地求解服务失败。' + error.message);
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => {
    const address = server.address();
    if (address && typeof address === 'object') console.log(`http://${HOST}:${address.port}/`);
  });
  const stop = () => {
    job?.cancel();
    server.close();
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return server;
}

if (!isMainThread) runWorker(validateSearch(workerData));
else if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  const arg = process.argv[2];
  const port = arg === undefined ? 8765 : Number(arg);
  if (arg !== undefined && (!/^\d+$/.test(arg) || port > 65535 || process.argv.length > 3)) {
    console.error('用法：node defense-planner/server/serve.ts [端口]');
    process.exitCode = 1;
  } else {
    serve(port);
  }
}
