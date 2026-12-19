'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const api = require('../scripts/flash-combat-evidence.ts');
const reader = require('../scripts/flash-combat-reader.ts');
const cli = require.resolve('../scripts/flash-combat-evidence.ts');
const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
}));

test('Flash CLI preserves the library exports and defaults to MapTimer', () => {
  for (const key of ['defaultSwf', 'readSwf', 'readAbc', 'disassemble', 'inspect']) {
    assert.ok(Object.hasOwn(api, key), key);
    assert.equal(api[key], reader[key], key);
  }
  const expected = reader.inspect(reader.readDefaultSwf(), 'MapTimer');
  assert.deepEqual(run(), JSON.parse(JSON.stringify(expected)));
});

test('Flash CLI honors explicit SWF and method arguments and rejects a missing file', () => {
  const result = run('--swf', reader.defaultSwf, '--class', 'MapTimer', '--method', 'action', '--scope', 'instance');
  assert.equal(result.method, 'action');
  assert.equal(result.scope, 'instance');
  assert.equal(result.byteLength, 1069);
  assert.throws(() => run('--swf', cli + '.missing'), error =>
    error.status === 1 && error.stdout === '' && /ENOENT/.test(error.stderr));
});
