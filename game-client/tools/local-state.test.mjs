import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fingerprint, stampMatches, writeStamp, assetInput, buildInput } from './local-state.mjs'
import { archiveInputs } from './asset-config.mjs'

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'baro-local-test-'))
  try { fn(root) } finally { rmSync(root, { recursive: true, force: true }) }
}
function put(root, path, contents) {
  const file = join(root, path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, contents)
}
test('fingerprint is independent of input ordering and timestamps but detects content and path changes', () => fixture(root => {
  put(root, 'a', 'one')
  put(root, 'tree/b', 'two')
  const original = fingerprint(root, ['a','tree'])
  assert.equal(fingerprint(root, ['tree','a','a']), original)
  utimesSync(join(root,'a'), new Date(0), new Date(0))
  assert.equal(fingerprint(root, ['tree','a']), original)
  put(root, 'tree/b', 'changed')
  assert.notEqual(fingerprint(root, ['a','tree']), original)
  put(root, 'tree/b', 'two')
  put(root, 'tree/c', '')
  assert.notEqual(fingerprint(root, ['a','tree']), original)
  rmSync(join(root,'tree/c'))
  assert.equal(fingerprint(root, ['a','tree']), original)
}))
test('stamps require both input and output match; corrupt records fail closed', () => fixture(root => {
  const file = join(root, 'stamp.local')
  assert(!stampMatches(file,'input','output'))
  writeStamp(file,'input','output')
  assert(stampMatches(file,'input','output'))
  assert(!stampMatches(file,'different','output'))
  assert(!stampMatches(file,'input','different'))
  writeStamp(file,'new','output')
  assert(stampMatches(file,'new','output'))
  writeFileSync(file, '{')
  assert(!stampMatches(file,'new','output'))
}))
test('art source and build fingerprints independently invalidate on relevant changes', () => fixture(root => {
  const client = join(root,'game-client')
  for (const path of archiveInputs) put(root,'archive/flash-original/'+path,path)
  for (const path of ['package.json','package-lock.json','tools/convert.mjs','tools/art-manifest.mjs',
    'tools/asset-config.mjs','tools/local-state.mjs','tools/offline.js','index.html','src/main.ts',
    'public/art/map.webp','tsconfig.json','vite.config.mjs']) put(client,path,path)
  put(root,'defense-planner/src/simulation/battle.js','engine')
  const art = assetInput(client)
  const build = buildInput(client)
  put(client,'src/main.ts','new UI')
  assert.equal(assetInput(client),art)
  assert.notEqual(buildInput(client),build)
  put(client,'src/main.ts','src/main.ts')
  put(root,'defense-planner/src/simulation/battle.js','new engine')
  assert.equal(assetInput(client),art)
  assert.notEqual(buildInput(client),build)
  put(root,'archive/flash-original/'+archiveInputs[1],'new source')
  assert.notEqual(assetInput(client),art)
  rmSync(join(root,'archive/flash-original/'+archiveInputs[1]))
  assert.throws(()=>assetInput(client))
}))
