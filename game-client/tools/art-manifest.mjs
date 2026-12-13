import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export const names = [
  'map.webp', 'sheep.webp', 'silver.webp', 'dahuil.webp', 'xiaohuil.webp',
  ...['shaota', 'sandanta', 'paota'].flatMap(t => [2,3,4].map(n => t+n+'.webp')),
  ...['build','buildUp','smallFire','wolfComing','fail','win'].map(n => n+'.mp3'),
  'icon.png', 'icon-192.png', 'local-only.txt',
].sort()
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
function entries(dir) {
  return names.map(name => {
    const file = join(dir, name)
    assert(statSync(file).isFile() && statSync(file).size > 0, 'Missing or empty asset: '+name)
    return { name, sha256: digest(file) }
  })
}
export function writeArtManifest(dir) {
  assert.deepEqual(readdirSync(dir).sort(), names)
  writeFileSync(join(dir,'manifest.json'), JSON.stringify({ version: 1, files: entries(dir) }, null, 2)+'\n')
}
export function verifyArt(dir) {
  assert.deepEqual(readdirSync(dir).sort(), [...names,'manifest.json'].sort(), 'Asset set incomplete or unexpected')
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8')), { version:1, files:entries(dir) }, 'Asset digest mismatch; regenerate art')
}
