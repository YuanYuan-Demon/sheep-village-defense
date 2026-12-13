import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, lstatSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { archiveInputs } from './asset-config.mjs'

export const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')

// Hash path names and bytes, not timestamps. Length-delimited JSON records
// avoid ambiguous concatenation and stable sorting makes the result reproducible.
export function fingerprint(root, paths) {
  const hash = createHash('sha256')
  function visit(path) {
    const full = join(root, path)
    const stat = lstatSync(full)
    if (stat.isDirectory()) {
      hash.update(JSON.stringify(['directory', path]) + '\n')
      for (const name of readdirSync(full).sort()) visit(path + '/' + name)
    } else {
      if (!stat.isFile()) throw Error('Unsupported input: ' + full)
      hash.update(JSON.stringify(['file', path, digest(full)]) + '\n')
    }
  }
  for (const path of [...new Set(paths)].sort()) visit(path)
  return hash.digest('hex')
}

export function assetInput(root) {
  return fingerprint(root, [
    ...archiveInputs.map(name => '../archive/flash-original/' + name),
    'package-lock.json',
    'tools/convert.mjs', 'tools/art-manifest.mjs', 'tools/asset-config.mjs', 'tools/local-state.mjs',
  ])
}
export function buildInput(root) {
  return fingerprint(root, [
    'index.html', 'package.json', 'package-lock.json', 'src', 'public',
    'tsconfig.json', 'vite.config.mjs', 'tools/offline.js', 'tools/art-manifest.mjs',
    '../defense-planner/src',
  ])
}
export function stampMatches(file, input, output) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value.version === 1 && value.input === input && value.output === output
  } catch {
    return false
  }
}
export function writeStamp(file, input, output) {
  const temp = file + '.' + process.pid + '.local'
  try {
    writeFileSync(temp, JSON.stringify({ version: 1, input, output }) + '\n')
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}
