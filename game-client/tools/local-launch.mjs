// Local-only Windows launcher. No admin rights, no global installation, no uploads.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ffdec } from './asset-config.mjs'
import { verifyArt } from './art-manifest.mjs'
import { assetInput, buildInput, digest, fingerprint, stampMatches, writeStamp } from './local-state.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const path = name => join(root, name)
const art = path('public/art')
const artStamp = path('art-source.local')
const npmCli = process.env.npm_execpath
const flags = new Set(process.argv.slice(2))

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options })
}
function npm(...args) {
  run(process.execPath, [npmCli, ...args])
}
function available(command, args) {
  try {
    run(command, args, { stdio: 'ignore' })
    return true
  } catch { return false }
}
function jarValid(file) {
  try { return digest(file) === ffdec.jarSha256 } catch { return false }
}
function locateFFDec() {
  if (process.env.FFDEC_JAR) {
    const jar = resolve(root, process.env.FFDEC_JAR)
    if (!jarValid(jar)) throw Error('FFDEC_JAR is missing or has an unexpected SHA-256: ' + jar)
    return jar
  }
  const local = process.env.LOCALAPPDATA
  if (!local) throw Error('Set FFDEC_JAR to the pinned FFDec JAR (LOCALAPPDATA not available).')
  // Reuse the layout used by the existing manual deployment instructions.
  const previous = join(local, 'ffdec-' + ffdec.version, 'ffdec.jar')
  if (jarValid(previous)) return previous
  const parent = join(local, 'sheep-village')
  const target = join(parent, 'ffdec-' + ffdec.version)
  const jar = join(target, 'ffdec.jar')
  if (jarValid(jar)) return jar
  if (existsSync(target)) throw Error('Invalid cached FFDec; inspect or move ' + target + ' before retrying.')
  mkdirSync(parent, { recursive: true })
  const stage = mkdtempSync(join(parent, '.ffdec-'))
  const zip = join(stage, 'ffdec.zip')
  const unpack = join(stage, 'unpacked')
  const env = { ...process.env, BARO_ZIP: zip, BARO_UNPACK: unpack, BARO_URL: ffdec.url }
  try {
    console.log('Downloading pinned FFDec ' + ffdec.version + '...')
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; Invoke-WebRequest -UseBasicParsing -Uri $env:BARO_URL -OutFile $env:BARO_ZIP"], { env })
    if (digest(zip) !== ffdec.zipSha256) throw Error('FFDec ZIP SHA-256 mismatch')
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:BARO_ZIP -DestinationPath $env:BARO_UNPACK"], { env })
    if (!jarValid(join(unpack, 'ffdec.jar'))) throw Error('FFDec JAR SHA-256 mismatch')
    renameSync(unpack, target)
    return jar
  } finally { rmSync(stage, { recursive: true, force: true }) }
}

function artCurrent(input) {
  try {
    verifyArt(art)
    return stampMatches(artStamp, input, digest(join(art, 'manifest.json')))
  } catch { return false }
}
function buildCurrent(input) {
  try {
    return stampMatches(path('build.local'), input, fingerprint(root, ['dist']))
  } catch { return false }
}

function main() {
  if (process.platform !== 'win32') throw Error('This launcher targets Windows; use the manual commands on other systems.')
  if (!npmCli) throw Error('Run npm run start:local (or double-click start-game.bat).')
  if (process.versions.node.split('.')[0] !== '24') throw Error('Install Node.js 24 (project CI uses 24.22.3).')
  for (const flag of flags) if (!['--prepare-only', '--regenerate-art', '--rebuild'].includes(flag))
    throw Error('Unknown option: ' + flag)

  // Lockfile and runtime changes invalidate the successful-install marker.
  const deps = fingerprint(root, ['package.json', 'package-lock.json']) + ':' + process.version + ':' + process.arch
  const depStamp = path('dependencies.local')
  if (!stampMatches(depStamp, deps, 'installed') ||
      !available(process.execPath, [npmCli, 'ls', '--depth=0'])) {
    console.log('Installing locked dependencies...')
    npm('ci')
    writeStamp(depStamp, deps, 'installed')
  }
  const input = assetInput(root)
  if (flags.has('--regenerate-art') || !artCurrent(input)) {
    if (!available('java', ['-version'])) throw Error('Java 21 is required on PATH to convert original assets.')
    if (!available('ffmpeg', ['-version'])) throw Error('FFmpeg is required on PATH to convert audio.')
    process.env.FFDEC_JAR = locateFFDec()
    console.log('Generating local original-derived assets...')
    npm('run', 'assets')
    if (!artCurrent(input)) throw Error('Conversion did not produce a matching verified asset manifest.')
  } else console.log('Reusing verified local assets.')

  const build = buildInput(root)
  if (flags.has('--rebuild') || !buildCurrent(build)) {
    console.log('Building HTML5 client...')
    npm('run', 'build')
    writeStamp(path('build.local'), build, fingerprint(root, ['dist']))
  } else console.log('Reusing verified production build.')
  if (flags.has('--prepare-only')) return
  console.log('Starting local game at http://localhost:4173 (Ctrl+C to stop).')
  npm('run', 'preview', '--', '--host', 'localhost', '--port', '4173', '--strictPort', '--open')
}

try { main() } catch (error) {
  console.error('Local startup failed:', error.message)
  process.exitCode = 1
}
