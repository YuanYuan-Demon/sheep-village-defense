'use strict';

// Compare the same ESM engine entry point in Node and Chromium.
// The browser receives source modules from a temporary local-only HTTP server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { readBrowserModule } = require('../../defense-planner/scripts/browser-module.cjs');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const contentTypes = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function createServer() {
  return http.createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405).end();
      return;
    }
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathname === '/__test__') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('<!doctype html><meta charset="utf-8"><title>ESM audit fixture</title>');
      return;
    }
    let file;
    try {
      file = path.resolve(root, '.' + decodeURIComponent(pathname));
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (!file.startsWith(root + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    let content;
    try {
      content = (file.startsWith(path.join(root, 'defense-planner', 'src') + path.sep) ||
        file === path.join(__dirname, 'shared-engine-browser.mjs'))
        ? readBrowserModule(file) : fs.readFileSync(file);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
      return;
    }
    {
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(content);
    }
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

async function main() {
  const { runWave } = await import('./shared-engine-browser.mjs');
  const node = runWave();
  assert.equal(node.simulation.termination, 'complete');
  assert.equal(node.simulation.defeated, 2);
  assert.equal(node.simulation.frames, node.frames);
  assert(node.frames > 0);
  assert.deepEqual(node.simulation, node.playback);

  const server = createServer();
  let browser;
  try {
    const port = await listen(server);
    const origin = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    // Only the temporary local server is reachable; all external requests abort.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && route.request().method() === 'GET') {
        await route.continue();
      } else {
        await route.abort('blockedbyclient');
      }
    });
    await page.goto(`${origin}/__test__`);
    const moduleUrl = `${origin}/tools/flash-audit/shared-engine-browser.mjs`;
    const browserResult = await page.evaluate(async url => {
      const { runWave } = await import(url);
      return runWave();
    }, moduleUrl);
    assert.deepEqual(browserResult, node);
    console.log(process.version, browser.version(), node.simulation);
    await context.close();
  } finally {
    if (browser) await browser.close();
    if (server.listening) await close(server);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
