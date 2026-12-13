import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validate, fresh, scores } from '../src/rules.ts'
import { names, writeArtManifest, verifyArt } from './art-manifest.mjs'

test('save schema rejects corrupt states and preserves valid progression', () => {
  const s = fresh()
  assert(validate(s))
  assert(validate({...s, wave:scores.length-1, cleared:true}))
  for (const bad of [null, {}, {...s,cells:null}, {...s,cells:[]},
    {...s,cleared:true}, {...s,wave:3}, {...s,cells:{E2:null}},
    {...s,cells:{E2:{type:'shaota',level:'15'}}},
    {...s,cells:{E2:{type:'shaota',level:NaN}}},
    {...s,cells:{Z2:{type:'shaota',level:15}}}]) assert.equal(validate(bad),false)
})
test('asset manifest rejects missing, extra and modified assets', () => {
  const dir=mkdtempSync(join(tmpdir(),'baro-manifest-'))
  try {
    for (const name of names) writeFileSync(join(dir,name), name)
    writeArtManifest(dir)
    verifyArt(dir)
    writeFileSync(join(dir,'map.webp'),'wrong')
    assert.throws(()=>verifyArt(dir))
    writeFileSync(join(dir,'map.webp'),'map.webp')
    writeFileSync(join(dir,'extra'),'wrong')
    assert.throws(()=>verifyArt(dir))
    unlinkSync(join(dir,'extra'))
    unlinkSync(join(dir,'map.webp'))
    assert.throws(()=>verifyArt(dir))
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

// Keep replay checks in the existing client CI entry point.
import './replay-stream.test.mts'
