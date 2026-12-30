'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const S = require('../src/evaluation/stability.ts');
const { serve } = require('../server/serve.ts');

// The wall fits the budget, but the cheapest tower does not. Search finishes
// naturally after reviewing the reference, independent of machine throughput.
function fixture() {
  const board = S.loadBoard('m1', S.parseTerrain('S......E\n##.#####\n########'));
  board.cells = { C2: { type: 'wall' } };
  board.searchMode = 'timed';
  const caps = { silver: 10, gems: {}, samples: 3, bossSamples: 0, randomBossSamples: 0,
    searchSeconds: 5, searchSeed: 1 };
  return { board, caps, target: 1 };
}

function checkReview(result, reused) {
  assert.equal(result.timed.reviewWaves, 3 - reused);
  assert.equal(result.timed.reusedWaves ?? 0, reused);
  assert.equal(result.review.stats.waves, 3);
  assert.ok(!Object.hasOwn(result, 'session'));
}

test('local workers reuse only parent-owned reviews and keep session data off HTTP', async t => {
  const { board, caps, target } = fixture();
  const session = {};
  await S.search(board, caps, target, undefined, undefined, undefined, undefined, session);
  assert.notDeepEqual(session, {});
  const server = serve(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/search';
  async function run(request) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request) });
    assert.equal(response.status, 200);
    const lines = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.ok(lines.every(message => !Object.hasOwn(message, 'session')));
    const last = lines.at(-1);
    assert.equal(last.type, 'result', last.message);
    assert.deepEqual(Object.keys(last).sort(), ['result', 'type']);
    return last.result;
  }
  const cold = await run({ board, caps: { ...caps, session }, target, session });
  checkReview(cold, 0);
  const warm = await run({ board, caps, target });
  checkReview(warm, 3);
  assert.deepEqual(warm.review, cold.review);
  checkReview(await run({ board, caps: { ...caps, alnsStrategy: 'legacy' }, target }), 0);
});

test('site workers resume private reviews and ignore stale or cancelled replies', async t => {
  const { board, caps, target } = fixture();
  const workers = [];
  class SiteWorker {
    constructor() { workers.push(this); }
    postMessage(request) { this.request = structuredClone(request); }
    terminate() {}
  }
  for (const [key, value] of [['Worker', SiteWorker], ['self', {}]]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const { RemoteLayoutSearch: site } = await import('../web/site-search.ts');
  await import('../web/site-search-worker.ts');
  async function run(input, limits) {
    const pending = site.search(input, limits, target);
    const worker = workers.at(-1);
    self.postMessage = data => worker.onmessage({ data: structuredClone(data) });
    await self.onmessage({ data: worker.request });
    return pending;
  }
  const cold = await run(board, caps);
  assert.deepEqual(workers[0].request, { board, caps, target });
  checkReview(cold, 0);
  const expected = structuredClone(cold.review);
  cold.review.stats.wins = 3;
  const warm = await run(board, caps);
  checkReview(warm, 3);
  assert.deepEqual(warm.review, expected);

  const older = site.search(board, caps, target);
  const stale = workers.at(-1);
  checkReview(await run(board, caps), 3);
  stale.onmessage({ data: { type: 'result', result: cold, session: {} } });
  await older;
  const controller = new AbortController();
  const cancelled = site.search(board, caps, target, undefined, undefined, controller.signal);
  controller.abort();
  workers.at(-1).onmessage({ data: { type: 'result', result: cold, session: {} } });
  await assert.rejects(cancelled, { name: 'AbortError' });
  checkReview(await run(board, caps), 3);
  checkReview(await run(board, { ...caps, alnsStrategy: 'legacy' }), 0);
  assert.ok(!Object.hasOwn(workers.at(-1).request, 'session'));
});
