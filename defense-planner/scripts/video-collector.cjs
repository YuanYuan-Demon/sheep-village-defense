'use strict';

// Local-only collector: no npm dependencies and no network activity by default.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const ROOT = path.resolve(__dirname, '..', '..');
const CACHE = path.join(ROOT, 'video-cache');
const DEFAULT_INDEX = path.join(ROOT, 'docs', 'validation', 'video-index.jsonl');
const MEDIA = /^video\.(mp4|mkv|webm|flv|mov|avi|m4v|ts)$/i;
const priorities = new Map([['P0', 0], ['P1', 1], ['P2', 2]]);

function parseIndex(text) {
  const ids = new Set();
  return text.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    let row;
    try { row = JSON.parse(line); }
    catch { throw new Error('Invalid JSONL at line ' + (index + 1)); }
    const match = /^https:\/\/www\.bilibili\.com\/video\/(BV[A-Za-z0-9]{10})\/?(?:\?p=([1-9]\d*))?$/.exec(row?.url);
    if (!match || row.id !== match[1] + (match[2] ? '-p' + match[2] : '') || ids.has(row.id)) {
      throw new Error('Invalid or duplicate video record at line ' + (index + 1));
    }
    const part = Number(match[2] || 1);
    if (!Number.isSafeInteger(part)) throw new Error('Invalid part at line ' + (index + 1));
    ids.add(row.id);
    return [{ ...row, bvid: match[1], part, key: match[1] + '-p' + part,
      url: 'https://www.bilibili.com/video/' + match[1] + '/?p=' + part }];
  });
}

function selectRows(rows, options = {}, failed = () => false) {
  const ids = new Set(options.id || []);
  for (const id of ids) if (!rows.some(row => row.id === id)) throw new Error('Unknown --id: ' + id);
  if (options.priority && !['P0', 'P1', 'P2', 'untriaged'].includes(options.priority)) {
    throw new Error('Invalid --priority');
  }
  if (options.map && !rows.some(row => row.map === options.map)) throw new Error('Unknown --map: ' + options.map);
  if (options.collection && !rows.some(row => row.collectionId === options.collection)) throw new Error('Unknown --collection: ' + options.collection);
  const limit = options.limit === undefined ? Infinity : Number(options.limit);
  if (options.limit !== undefined && (!/^[1-9]\d*$/.test(String(options.limit)) || !Number.isSafeInteger(limit))) {
    throw new Error('--limit must be a positive integer');
  }
  const chosen = rows.filter(row =>
    row.status !== 'collection-pointer'
    && (!ids.size || ids.has(row.id))
    && (!options.map || row.map === options.map)
    && (!options.priority || row.priority === options.priority)
    && (!options.collection || row.collectionId === options.collection)
    && (!options['retry-failed'] || failed(row)));
  chosen.sort((a, b) => (priorities.get(a.priority) ?? 99) - (priorities.get(b.priority) ?? 99)
    || a.key.localeCompare(b.key, 'en', { numeric: true }));
  const keys = new Set();
  return chosen.filter(row => {
    if (keys.has(row.key)) return false;
    keys.add(row.key);
    return true;
  }).slice(0, limit);
}

function validateAction(options) {
  if ([options.download, options.probe, options.discover].filter(Boolean).length > 1) throw new Error('Choose either --download, --probe or --discover');
  if (options['all-parts'] && !(options.download || options.probe || options.discover)) throw new Error('--all-parts requires --download, --probe or --discover; use --discover to inspect parts without downloading');
  if (options.download && !options.authorized) throw new Error('--download requires --authorized for the selected videos');
  if (options['retry-failed'] && (options.probe || options.discover)) throw new Error('--retry-failed applies to downloads');
  if ((options.download || options.probe || options.discover) && !(options.all || options.id?.length
    || options.map || options.priority || options.collection || options['retry-failed'])) {
    throw new Error('Choose an explicit scope: --id, --map, --priority, --collection, --all or --retry-failed');
  }
}

// Bilibili's public pagelist endpoint returns pages for exactly one BV, not a creator's season.
function parsePages(payload) {
  if (payload?.code !== 0 || !Array.isArray(payload.data) || !payload.data.length) {
    throw new Error('B站分P目录不可用 (code=' + (payload?.code ?? 'unknown') + ')');
  }
  const pages = payload.data.map(p => {
    if (!Number.isSafeInteger(p.page) || p.page < 1 || !Number.isSafeInteger(p.cid) || p.cid < 1
      || typeof p.part !== 'string' || !Number.isFinite(p.duration) || p.duration <= 0) {
      throw new Error('Invalid page metadata');
    }
    return { page: p.page, cid: p.cid, title: p.part, durationSeconds: p.duration };
  }).sort((a,b) => a.page-b.page);
  if (pages.some((p,i) => p.page !== i+1) || new Set(pages.map(p => p.cid)).size !== pages.length) {
    throw new Error('Non-contiguous or duplicate page metadata');
  }
  return pages;
}

async function fetchPages(bvid, request = fetch) {
  if (!/^BV[A-Za-z0-9]{10}$/.test(bvid)) throw new Error('Invalid BV');
  const response = await request('https://api.bilibili.com/x/player/pagelist?bvid=' + bvid, {
    headers: { Referer: 'https://www.bilibili.com/video/' + bvid + '/' },
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('B站分P接口 HTTP ' + response.status);
  return parsePages(await response.json());
}

// --all-parts expands the selected BV, even if selected by an explicit part ID.
// Keep known per-part metadata separate from newly discovered parts.
async function expandParts(selected, index, { lookup = fetchPages, onDiscovery = () => {}, pause = () => Promise.resolve() } = {}) {
  const groups = new Map();
  for (const row of selected) {
    if (!groups.has(row.bvid)) groups.set(row.bvid, []);
    groups.get(row.bvid).push(row);
  }
  const expanded = [], failures = [];
  for (const [bvid, matches] of groups) {
    if (expanded.length || failures.length) await pause();
    const at = new Date().toISOString();
    try {
      const pages = await lookup(bvid);
      // Reject a directory which contradicts an explicitly indexed part; never silently drop known pages.
      const known = index.filter(row => row.bvid === bvid && row.status !== 'collection-pointer');
      if (known.some(row => row.part > pages.length)) throw new Error('Discovered directory omits an indexed part');
      const fallback = known.find(row => row.id === bvid) || matches[0];
      const base = { map: fallback.map, version: fallback.version, priority: fallback.priority,
        collectionId: fallback.collectionId, collectionUid: fallback.collectionUid,
        sourceUrl: fallback.sourceUrl, uploader: fallback.uploader };
      const next = pages.map(p => {
        const id = bvid + '-p' + p.page;
        const explicit = known.find(row => row.id === id);
        return { ...base, ...(explicit || {}), id, bvid, part: p.page, key: id,
          url: 'https://www.bilibili.com/video/' + bvid + '/?p=' + p.page,
          ...(explicit ? {} : { title: p.title, kind: 'unknown', control: 'unknown', status: 'discovered-part' }),
          partTitle: p.title, cid: p.cid, durationSeconds: p.durationSeconds,
          partCount: pages.length, partStatus: 'discovered' };
      });
      onDiscovery({ bvid, at, status: 'discovered', parts: pages, rows: next });
      expanded.push(...next);
    } catch (error) {
      const report = { bvid, at, status: 'discovery-failed', error: String(error.message || error) };
      failures.push(report);
      onDiscovery(report);
    }
  }
  return { rows: expanded, failures, videos: groups.size };
}
function verifyIdentity(info, row) {
  if (!row) return;
  const expected = row.bvid + '_p' + row.part;
  if (info.id !== expected && !(row.part === 1 && info.id === row.bvid)) {
    throw new Error('Video identity mismatch: expected ' + expected + ', got ' + info.id);
  }
}

function downloaderArgs(row, dir, probe = false) {
  return ['--ignore-config', '--no-playlist', '--no-overwrites', '--continue',
    '--retries', '3', '--fragment-retries', '3', '--socket-timeout', '30',
    '--sleep-requests', '1', '--sleep-interval', '2', '--max-sleep-interval', '4',
    '--write-info-json', '--no-write-playlist-metafiles', '--no-progress',
    '--output', path.join(dir, 'video.%(ext)s'),
    ...(probe ? ['--skip-download'] : ['--format', 'bv*+ba/b', '--merge-output-format', 'mp4/mkv']),
    '--', row.url];
}

function readJson(file, io = fs) {
  try { return JSON.parse(io.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function writeJson(file, value, io = fs) {
  const tmp = file + '.tmp';
  io.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  io.renameSync(tmp, file);
}

function run(exe, args, capture = false, spawn = spawnSync) {
  const result = spawn(exe, args, { shell: false, windowsHide: true,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    ...(capture ? { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 } : {}) });
  if (result.error?.code === 'ENOENT') throw new Error('缺少依赖 ' + exe + '，请安装并确认已加入 PATH（Windows: winget install --id ' + (exe === 'yt-dlp' ? 'yt-dlp.yt-dlp' : 'Gyan.FFmpeg') + ' -e）');
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(exe + ' exited with ' + (result.signal || result.status));
  return result.stdout;
}

function verifyMedia(dir, io = fs, command = run, row = null) {
  const info = readJson(path.join(dir, 'video.info.json'), io);
  if (!info || typeof info.id !== 'string' || !info.id) throw new Error('Missing or invalid video.info.json');
  verifyIdentity(info, row);
  const files = io.readdirSync(dir).filter(name => MEDIA.test(name));
  if (files.length !== 1) throw new Error('Expected exactly one final video, found ' + files.length);
  const name = files[0], file = path.join(dir, name);
  const bytes = io.statSync(file).size;
  if (!(bytes > 0)) throw new Error('Empty video');
  const data = JSON.parse(command('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,width,height:format=duration', '-of', 'json', file], true));
  const stream = data.streams?.find(s => s.codec_type === 'video' && s.width > 0 && s.height > 0);
  const seconds = Number(data.format?.duration);
  if (!stream || !Number.isFinite(seconds) || seconds <= 0) throw new Error('No valid video stream or duration');
  return { file: name, bytes, seconds, width: stream.width, height: stream.height,
    extractorId: info.id, title: info.title ?? null, uploader: info.uploader ?? null };
}

function collect(row, dir, { probe = false, io = fs, command = run } = {}) {
  io.mkdirSync(dir, { recursive: true });
  const receipt = path.join(dir, probe ? 'probe.json' : 'result.json');
  const attempt = { id: row.id, key: row.key, url: row.url, at: new Date().toISOString() };
  let report;
  try {
    if (!probe) {
      const previous = readJson(receipt, io);
      if (previous?.status === 'complete' && previous.url === row.url) {
        try {
          const verified = verifyMedia(dir, io, command, row);
          return { ...attempt, ...verified, status: 'skipped-complete' };
        } catch { /* stale receipt is not success; try normal resume */ }
      }
    }
    command('yt-dlp', downloaderArgs(row, dir, probe));
    if (probe) {
      const info = readJson(path.join(dir, 'video.info.json'), io);
      if (!info || typeof info.id !== 'string' || !info.id) throw new Error('Missing or invalid video.info.json');
      verifyIdentity(info, row);
      report = { ...attempt, status: 'metadata-only', title: info.title ?? null, extractorId: info.id };
    } else {
      report = { ...attempt, ...verifyMedia(dir, io, command, row), status: 'complete' };
    }
  } catch (error) {
    report = { ...attempt, status: 'failed', error: String(error.message || error) };
  }
  writeJson(receipt, report, io);
  return report;
}

const help = [
  'Video Collector (default: offline dry-run, no writes)',
  'node scripts/video-collector.cjs [--id ID ... | --map MAP | --priority P0 | --all]',
  '  --limit N           limit selected index records before part discovery',
  '  --collection ID     select indexed records in one collection',
  '  --discover          query all pages of selected BV IDs, save local manifests only',
  '  --all-parts         expand selected BV IDs to every discovered part before probe/download',
  '  --probe             fetch metadata only, not video (explicit scope required)',
  '  --download --authorized  download selected authorized videos (explicit scope required)',
  '  --retry-failed      select prior failed downloads, can combine with filters',
  '  --index PATH        alternate JSONL index; default docs/validation/video-index.jsonl',
  '  --help              show help',
].join('\n');

async function main(argv = process.argv.slice(2)) {
  const { values: options } = parseArgs({ args: argv, options: {
    id: { type: 'string', multiple: true }, map: { type: 'string' },
    priority: { type: 'string' }, limit: { type: 'string' }, index: { type: 'string' },
    collection: { type: 'string' }, discover: { type: 'boolean' }, 'all-parts': { type: 'boolean' },
    all: { type: 'boolean' }, probe: { type: 'boolean' }, download: { type: 'boolean' },
    authorized: { type: 'boolean' }, 'retry-failed': { type: 'boolean' }, help: { type: 'boolean' },
  }, strict: true, allowPositionals: false });
  if (options.help) { console.log(help); return 0; }
  validateAction(options);
  const rows = parseIndex(fs.readFileSync(options.index ?? DEFAULT_INDEX, 'utf8'));
  const allParts = options.discover || options['all-parts'];
  const failed = row => readJson(path.join(CACHE, row.key, 'result.json'))?.status === 'failed';
  let selected = selectRows(rows, allParts ? { ...options, 'retry-failed': false } : options, failed);
  const mode = options.download ? 'download' : options.probe ? 'probe' : options.discover ? 'discover' : 'dry-run';
  console.log(JSON.stringify({ type: 'plan', mode, selected: selected.length, cache: CACHE }));
  for (const row of selected) console.log(JSON.stringify({ type: 'selected', id: row.id, key: row.key,
    map: row.map, priority: row.priority, url: row.url }));
  if (mode === 'dry-run' || !selected.length) return 0;
  // Fail early for missing dependencies, before making any changes.
  if (mode !== 'discover') run('yt-dlp', ['--version'], true);
  if (mode === 'download') {
    run('ffmpeg', ['-version'], true);
    run('ffprobe', ['-version'], true);
  }
  fs.mkdirSync(CACHE, { recursive: true });
  const lock = path.join(CACHE, '.collector.lock');
  const fd = fs.openSync(lock, 'wx');
  try {
    let failures = 0;
    if (allParts) {
      const dir = path.join(CACHE, 'discovery');
      fs.mkdirSync(dir, { recursive: true });
      const result = await expandParts(selected, rows, {
        pause: () => new Promise(resolve => setTimeout(resolve, 1200)),
        onDiscovery: report => {
          writeJson(path.join(dir, report.bvid + '.json'), report);
          fs.appendFileSync(path.join(CACHE, 'attempts.jsonl'), JSON.stringify({ type: 'discovery', ...report }) + '\n', 'utf8');
          console.log(JSON.stringify({ type: 'discovery', bvid: report.bvid, status: report.status,
            parts: report.parts?.length, error: report.error }));
        }
      });
      failures += result.failures.length;
      selected = options['retry-failed'] ? result.rows.filter(failed) : result.rows;
      // Persist the complete resolved plan; no media request for BV with failed discovery.
      writeJson(path.join(dir, 'last-plan.json'), { mode, videos: result.videos,
        discoveryFailures: result.failures, rows: selected });
      console.log(JSON.stringify({ type: 'expanded-plan', mode, videos: result.videos,
        parts: selected.length, discoveryFailures: failures }));
      if (mode === 'discover') return failures ? 1 : 0;
    }
    for (const row of selected) {
      const report = collect(row, path.join(CACHE, row.key), { probe: mode === 'probe' });
      if (report.status === 'failed') failures++;
      fs.appendFileSync(path.join(CACHE, 'attempts.jsonl'), JSON.stringify(report) + '\n', 'utf8');
      console.log(JSON.stringify({ type: 'result', ...report }));
    }
    console.log(JSON.stringify({ type: 'summary', mode, attempted: selected.length, failures }));
    return failures ? 1 : 0;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

module.exports = { parseIndex, selectRows, validateAction, parsePages, fetchPages, expandParts, verifyIdentity, downloaderArgs, verifyMedia, collect, main };
if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
