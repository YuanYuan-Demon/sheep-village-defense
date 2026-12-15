'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readBrowserModule } = require('../scripts/browser-module.cjs');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 128 * 1024;
const STREAM_TYPE = 'application/x-ndjson; charset=utf-8';
const projectRoot = path.join(__dirname, '..');
const staticFiles = new Map([
  ['index.html', 'web/index.html'], ['app.js', 'web/app.js'],
  ['style.css', 'web/style.css'], ['browser-search.js', 'web/browser-search.js'],
  ...['index.html', 'app.js', 'style.css', 'browser-search.js', 'plan-state.js', 'plan-storage.js', 'board-editor.js', 'map-picker.js', 'report-view.js', 'boss-playback.js', 'search-controller.js', 'board-view.js', 'gem-ui.js', 'building-ui.js', 'cell-editor.js', 'scenario-form.js', 'plan-io.js'].map(name => ['web/' + name, 'web/' + name]),
  ...['plan-state.js', 'plan-storage.js', 'board-editor.js', 'map-picker.js', 'report-view.js', 'boss-playback.js', 'search-controller.js', 'board-view.js', 'gem-ui.js', 'building-ui.js', 'cell-editor.js', 'scenario-form.js', 'plan-io.js'].map(name => [name, 'web/' + name]),
  ...['src/data/data.js', 'src/data/terrain-data.js', 'src/simulation/flash-astar.js',
    'src/simulation/path-reservations.js', 'src/simulation/flash-airborne-geometry.js', 'src/simulation/grid-geometry.js', 'src/simulation/terrain.js', 'src/simulation/route-graph.js', 'src/simulation/tower-attributes.js', 'src/simulation/simulation-math.js', 'src/simulation/dynamic-paths.js', 'src/simulation/damage-status.js', 'src/simulation/wolf-lifecycle.js', 'src/simulation/wolf-skills.js', 'src/simulation/tower-combat.js', 'src/simulation/projectiles.js', 'src/simulation/battle-path-helpers.js', 'src/simulation/battle-progress.js', 'src/simulation/battle.js',
    'src/optimizer/solver-topology.js', 'src/optimizer/solver-evaluation.js', 'src/optimizer/solver-seeds.js',
    'src/optimizer/resource-neighborhoods.js', 'src/optimizer/solver-neighborhoods.js', 'src/optimizer/solver-alns.js', 'src/optimizer/solver-alns-policy.js',
    'src/optimizer/solver.js', 'src/evaluation/wave-sampling.js', 'src/evaluation/board-constraints.js', 'src/evaluation/evaluation-stats.js', 'src/evaluation/formal-review.js', 'src/evaluation/search-orchestration.js', 'src/evaluation/defense-objective.js', 'src/evaluation/stability.js'].map(name => [name, name]),
]);

const BattleData = require('../src/data/data.js');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');
const gemTypes = BattleData.gems;

function validateSearch(input) {
  const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (!record(input) || !record(input.board) || !record(input.caps)) throw new Error('搜索参数无效。');
  const { board, caps, target } = input;
  const { width, height, scenario, entry, exit } = board;
  if (!integer(width, 3, 24) || !integer(height, 3, 24)) throw new Error('棋盘宽高须在 3 至 24 格之间。');
  if (!record(scenario) || !Object.hasOwn(B.maps, scenario.map)
      || !integer(scenario.score, 0, B.maps[scenario.map].scoreMax - 1)) throw new Error('关卡或积分无效。');

  function contains(key) {
    if (typeof key !== 'string' || !/^[A-X](?:[1-9]|1[0-9]|2[0-4])$/.test(key)) return false;
    const [x, y] = B.position(key);
    return x < width && y < height;
  }

  if (board.terrain != null) {
    const terrain = S.validateTerrain(board.terrain);
    if (terrain.length !== height || terrain[0].length !== width) throw new Error('地形尺寸与棋盘不一致。');
  } else {
    if (scenario.map !== 'm2') throw new Error('请先录入该关的地形。');
    const validEnd = (end) => record(end) && contains(end.cell)
      && B.faces(...B.position(end.cell), width, height).includes(end.dir) && integer(end.length, 1, 4);
    if (!validEnd(entry) || !validEnd(exit) || entry.cell === exit.cell) throw new Error('出入口设置无效。');
  }

  for (const layout of [board.cells, board.baseline ?? {}, board.searchReference ?? {}]) {
    if (!record(layout)) throw new Error('阵型格子数据无效。');
    const supports = new Map();
    for (const [key, cell] of Object.entries(layout)) {
      if (!record(cell) || !contains(key) || !B.canBuild(board, ...B.position(key))) {
        throw new Error('阵型含不可建造的格子。');
      }
      if (cell.type === 'wall') continue;
      if (Object.hasOwn(B.supports, cell.type)) {
        const count = (supports.get(cell.type) ?? 0) + 1;
        const limit = B.supports[cell.type].limit;
        if (limit !== null && count > limit) throw new Error('节日建筑超过数量限制。');
        supports.set(cell.type, count);
        continue;
      }
      if (!B.towerTypes.includes(cell.type) || !integer(cell.level, 1, B.towers[cell.type].lev_max)
          || (cell.gem != null && cell.gem !== '' && !Object.hasOwn(gemTypes, cell.gem))) {
        throw new Error('阵型含无效的塔等级或宝石。');
      }
    }
  }

  if (!integer(caps.silver, 0, 20000000) || (caps.supports != null && typeof caps.supports !== 'boolean')
      || !record(caps.gems) || Object.entries(caps.gems).some(([gem, count]) =>
        !Object.hasOwn(gemTypes, gem) || !integer(count, 0, 99))) throw new Error('资源预算无效。');
  if (!Number.isFinite(target) || target < 0 || target > 1) throw new Error('目标稳定率须在 0% 至 100% 之间。');
  if (['timed', 'economy'].includes(board.searchMode) && caps.searchSeconds != null && !integer(caps.searchSeconds, 1, S.maxSearchSeconds)) {
    throw new Error('搜索时长无效。');
  }
  if (caps.searchSeed !== undefined && !integer(caps.searchSeed, 0, 0xffffffff)) throw new Error('搜索种子无效。');
  if (caps.profile !== undefined && typeof caps.profile !== 'boolean') throw new Error('性能统计开关无效。');
  return { board: { ...board, baseline: board.baseline ?? {} }, caps, target };
}

function runWorker({ board, caps, target }) {
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  parentPort.on('message', cancel);
  let lastYield = performance.now();
  function checkCancellation() {
    if (cancelled) throw new DOMException('已停止', 'AbortError');
  }
  function checkpoint() {
    checkCancellation();
    if (performance.now() - lastYield < 15) return undefined;
    lastYield = performance.now();
    return new Promise((resolve) => setImmediate(resolve)).then(checkCancellation);
  }

  let lastStage;
  let lastProgress = -Infinity;
  const progress = (count, stage, detail) => {
    checkCancellation();
    const now = performance.now();
    if (stage === lastStage && now - lastProgress < 30) return;
    lastStage = stage;
    lastProgress = now;
    parentPort.postMessage({ type: 'progress', count, stage, detail });
  };

  S.search(board, caps, target, checkpoint, progress)
    .then((result) => {
      checkCancellation();
      parentPort.postMessage({ type: 'result', result });
    })
    .catch((error) => {
      if (!cancelled) parentPort.postMessage({ type: 'error', message: error.message });
    })
    .finally(() => parentPort.close());
}

function send(response, status, message, headers = {}) {
  response.writeHead(status, { 'Content-Type': STREAM_TYPE, ...headers });
  response.end(JSON.stringify({ type: 'error', message }) + '\n');
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    const tooLarge = () => Object.assign(new Error('阵型数据超过请求大小限制。'), { status: 413 });
    request.on('error', reject);
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
      request.resume();
      reject(tooLarge());
      return;
    }
    function receive(chunk) {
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

function serve(port) {
  let job;
  let waitingRetry = false;
  const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const { host, origin } = request.headers;
    const actualPort = server.address()?.port;
    if (![`${HOST}:${actualPort}`, `localhost:${actualPort}`].includes(host)
        || (origin && origin !== `http://${host}`)) {
      send(response, 403, '仅允许使用这个本地计算器页面。');
      return;
    }

    const pathname = request.url.split('?', 1)[0];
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

      let data;
      try {
        data = validateSearch(await readJson(request));
      } catch (error) {
        if (!response.destroyed) send(response, error.status ?? 400, error.message, { Connection: 'close' });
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
        let closed;
        const disconnected = new Promise((resolve) => {
          closed = resolve;
          response.once('close', closed);
        });
        await Promise.race([job.exited, disconnected]);
        response.off('close', closed);
        waitingRetry = false;
        if (response.destroyed) return;
      }
      let worker;
      try {
        worker = new Worker(__filename, { workerData: data });
      } catch (error) {
        send(response, 500, error.message);
        return;
      }
      let cancelTimeout;
      let complete = false;
      function cancel() {
        if (complete || cancelTimeout) return;
        worker.postMessage({ type: 'cancel' });
        cancelTimeout = setTimeout(() => worker.terminate(), 3000);
        cancelTimeout.unref();
      }
      let resolveExit;
      const exited = new Promise((resolve) => { resolveExit = resolve; });
      job = { cancel, client, exited, draining: () => complete || response.destroyed || Boolean(cancelTimeout) };
      response.on('close', cancel);
      response.writeHead(200, { 'Content-Type': STREAM_TYPE });
      response.flushHeaders();
      function report(message) {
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
        clearTimeout(cancelTimeout);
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
      const file = readBrowserModule(path.join(projectRoot, staticFiles.get(name)));
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
      response.writeHead(200, {
        'Content-Type': types[path.extname(name)] + '; charset=utf-8', 'Content-Length': file.length,
      });
      response.end(request.method === 'HEAD' ? undefined : file);
    } catch {
      send(response, 500, '无法读取页面资源。');
    }
  });
  server.maxConnections = 24;
  server.on('error', (error) => {
    console.error('启动本地求解服务失败。' + error.message);
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => console.log(`http://${HOST}:${server.address().port}/`));
  const stop = () => {
    job?.cancel();
    server.close();
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (!isMainThread) runWorker(workerData);
else if (require.main === module) {
  const arg = process.argv[2];
  const port = arg === undefined ? 8765 : Number(arg);
  if (arg !== undefined && (!/^\d+$/.test(arg) || port > 65535 || process.argv.length > 3)) {
    console.error('用法：node defense-planner/server/serve.cjs [端口]');
    process.exitCode = 1;
  } else {
    serve(port);
  }
}
