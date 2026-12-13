// Local conversion only. The repository and its releases must not include the output.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { writeArtManifest, verifyArt } from './art-manifest.mjs'

const archive = fileURLToPath(new URL('../../archive/flash-original/', import.meta.url))
const manifest = JSON.parse(readFileSync(join(archive, 'manifest.json'), 'utf8'))
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const jar = resolve(process.env.FFDEC_JAR || 'ffdec.jar')
assert.equal(
  digest(jar),
  '3f1b1993a8ab34d4910192931236074d2c69db23e23d69cd16848c851b1995c3',
  'FFDec 26.6.0 JAR',
)
const destination = fileURLToPath(new URL('../public/art', import.meta.url))
mkdirSync(resolve(destination, '..'), { recursive: true })
// Stage outside public so an interrupted conversion cannot be packaged by Vite.
const out = mkdtempSync(fileURLToPath(new URL('../.art-stage-', import.meta.url)))
const scratch = mkdtempSync(join(tmpdir(), 'baro-'))
const sounds = ['build', 'buildUp', 'smallFire', 'wolfComing', 'fail', 'win']
const sources = {
  'dynamic/m1': '46',
  tower: '133,156,212',
  'dynamic/dahuil': '40,91,112',
  'dynamic/xiaohuil': '29,62,81',
  sheep: '66',
  material: '481',
}
function verified(name) {
  const file = join(archive, name)
  assert.equal(digest(file), manifest.files.find((f) => f.path === name)?.sha256, name)
  return file
}
function sprite(name, id, frame = 1) {
  const dir = join(scratch, name)
  const symbol = readdirSync(dir).find((f) => f.split('_')[1] === String(id))
  assert(symbol, name + ' sprite ' + id)
  return join(dir, symbol, frame + '.png')
}
const save = (img, name) => img.webp({ lossless: true }).toFile(join(out, name + '.webp'))
try {
  mkdirSync(out, { recursive: true })
  for (const [name, ids] of Object.entries(sources)) {
    const log = execFileSync(
      'java',
      [
        '-Xmx2g',
        '-Djava.awt.headless=true',
        '-jar',
        jar,
        '-onerror',
        'abort',
        '-zoom',
        '1.5',
        '-selectid',
        ids,
        '-export',
        'sprite',
        join(scratch, name),
        verified('gameUI/' + name + '.swf'),
      ],
      { encoding: 'utf8' },
    )
    assert(log.trim().endsWith('OK'), name)
    console.log('Converted', name)
  }
  // FFDec includes off-stage scenery. Frame this specific sprite at 1.5x.
  await save(
    sharp(sprite('dynamic/m1', 46)).extract({ left: 215, top: 72, width: 1140, height: 855 }),
    'map',
  )
  for (const [name, id] of Object.entries({ shaota: 133, sandanta: 156, paota: 212 })) {
    for (let i = 2; i <= 4; i++) await save(sharp(sprite('tower', id, i)).trim(), name + i)
  }
  await save(sharp(sprite('sheep', 66)).trim(), 'sheep')
  await save(sharp(sprite('material', 481)).trim(), 'silver')
  for (const [wolf, ids] of Object.entries({ dahuil: [91, 112, 40], xiaohuil: [62, 81, 29] })) {
    const layers = []
    for (const [row, id] of ids.entries()) {
      for (let col = 0; col < 8; col++) {
        const input = await sharp(sprite('dynamic/' + wolf, id, 2 + col * 3))
          .trim()
          .resize(96, 96, { fit: 'contain', position: 'bottom', background: '#00000000' })
          .png()
          .toBuffer()
        layers.push({ input, left: col * 96, top: row * 96 })
      }
    }
    await save(
      sharp({ create: { width: 768, height: 288, channels: 4, background: '#00000000' } }).composite(
        layers,
      ),
      wolf,
    )
  }
  for (const name of sounds) {
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-nostdin',
      '-y',
      '-i',
      verified('gameSound/' + name + '.mp3'),
      '-map_metadata',
      '-1',
      '-ac',
      '1',
      '-ar',
      '44100',
      '-b:a',
      '80k',
      join(out, name + '.mp3'),
    ])
  }
  await sharp(sprite('sheep', 66))
    .trim()
    .resize(512, 512, { fit: 'contain', background: '#3c7047' })
    .flatten({ background: '#3c7047' })
    .toFile(join(out, 'icon.png'))
  await sharp(join(out, 'icon.png')).resize(192, 192).toFile(join(out, 'icon-192.png'))
  writeFileSync(
    join(out, 'local-only.txt'),
    'Local development only. Check distribution rights before publishing.\n',
  )
  writeArtManifest(out)
  verifyArt(out)
  const backup = mkdtempSync(fileURLToPath(new URL('../.art-backup-', import.meta.url)))
  const old = join(backup, 'art')
  try {
    if (existsSync(destination)) renameSync(destination, old)
    try { renameSync(out, destination) } catch (error) {
      if (existsSync(old)) renameSync(old, destination)
      throw error
    }
  } finally {
    // Preserve the backup if rollback itself failed.
    if (existsSync(destination) || !existsSync(old)) rmSync(backup, { recursive: true, force: true })
  }
} finally {
  rmSync(out, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
}
