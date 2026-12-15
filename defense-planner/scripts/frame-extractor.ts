// Local-only decoding of completed Video Collector downloads.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { verifyMedia } from './video-collector.ts';
import type { Command } from './video-collector.ts';

const filename = fileURLToPath(import.meta.url);
type Format = 'png' | 'jpg' | 'webp' | 'webp-lossless';
type Options = {
  start?: string | number; end?: string | number; interval?: string | number;
  'every-frame'?: boolean; 'max-frames'?: string | number;
  format?: string; quality?: string | number; id?: string[]; all?: boolean; extract?: boolean;
};
export type FrameConfig = {
  start: number; end: number | null; interval: number | null; maxFrames: number;
  timestampOrigin: 'first-decoded-video-frame';
} & ({format: 'png' | 'webp-lossless'; quality?: never} | {format: 'jpg' | 'webp'; quality: number});
export type TimeBase = { numerator: number; denominator: number };
export type DecodedFrame = { index: number; file: string; pts: number; timestampSeconds: number; width: number; height: number };
export type FrameRow = DecodedFrame & { bytes: number; sha256: string };
type Receipt = { status: string; key: string; url: string; file: string; bytes: number; extractorId: string; seconds?: number };
export type FrameManifest = {
  schemaVersion: number; signature: string; config: FrameConfig;
  source: { key: string; url: string; file: string; bytes: number; sha256: string; durationSeconds: number;
    width: number; height: number; extractorId: string; title: string | null; uploader: string | null };
  ffmpegVersion: string; timeBase: TimeBase; coverage: string; frameCount: number;
  firstTimestampSeconds: number; lastTimestampSeconds: number; indexSha256: string; createdAt: string;
};
type Decoder = (file: string, dir: string, config: FrameConfig) => string;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

const CACHE = path.resolve(path.dirname(filename), '..', '..', 'video-cache');
const KEY = /^BV[A-Za-z0-9]{10}-p[1-9]\d*$/;
const SCHEMA = 1;
const FORMATS = new Map<string, { extension: string; encoder: string; lossy?: boolean }>([
  ['png', { extension: 'png', encoder: 'png' }],
  ['jpg', { extension: 'jpg', encoder: 'mjpeg', lossy: true }],
  ['webp', { extension: 'webp', encoder: 'libwebp', lossy: true }],
  ['webp-lossless', { extension: 'webp', encoder: 'libwebp' }],
]);
function formatSpec(format: string) {
  const spec = FORMATS.get(format);
  if (!spec) throw Error('Invalid --format (choose png, jpg, webp, webp-lossless)');
  return spec;
}
function encoderArgs(config: FrameConfig) {
  const spec = formatSpec(config.format);
  const args = ['-c:v', spec.encoder];
  if (config.format === 'jpg') {
    // FFmpeg MJPEG uses inverse quantizer scale, not the JPEG library's 0-100 scale.
    args.push('-q:v', String(31 - Math.round((config.quality - 1) * 29 / 99)), '-pix_fmt', 'yuvj444p');
  } else if (config.format === 'webp') {
    args.push('-lossless', '0', '-quality', String(config.quality), '-pix_fmt', 'yuv420p');
  } else if (config.format === 'webp-lossless') {
    args.push('-lossless', '1', '-quality', '75', '-pix_fmt', 'bgra');
  }
  return args;
}
const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
function hashFile(file: string) {
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    for (let n; (n = fs.readSync(fd, buffer, 0, buffer.length, null));) hash.update(buffer.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function numberOption<T extends number | null>(value: string | number | undefined, name: string, fallback: T, positive = false): number | T {
  if (value === undefined) return fallback;
  if (!/^(?:\d+)(?:\.\d+)?$/.test(String(value))) throw Error('Invalid --' + name);
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (positive && n <= 0)) throw Error('Invalid --' + name);
  return n;
}

function configuration(options: Options): FrameConfig {
  const start = numberOption(options.start, 'start', 0);
  const end = numberOption(options.end, 'end', null);
  if (end !== null && end <= start) throw Error('--end must exceed --start');
  if (options['every-frame'] && options.interval !== undefined) throw Error('Choose --interval or --every-frame');
  const interval = options['every-frame'] ? null : numberOption(options.interval, 'interval', 1, true);
  const maxFrames = numberOption(options['max-frames'], 'max-frames', 10000, true);
  if (!Number.isSafeInteger(maxFrames) || maxFrames > 100000) throw Error('--max-frames must be an integer from 1 to 100000');
  const format = options.format === 'jpeg' ? 'jpg' : options.format ?? 'png';
  const spec = formatSpec(format);
  if (!spec.lossy && options.quality !== undefined) throw Error('--quality is only supported for jpg and webp');
  const quality = spec.lossy ? numberOption(options.quality, 'quality', 95, true) : undefined;
  if (spec.lossy && (quality === undefined || !Number.isSafeInteger(quality) || quality > 100)) throw Error('--quality must be an integer from 1 to 100');
  // Preserve the original PNG config object and signature; existing PNG caches remain valid.
  // formatSpec has rejected any unknown format; preserve property order for signature compatibility.
  const base = { start, end, interval, maxFrames };
  if (format === 'jpg' || format === 'webp') {
    if (quality === undefined) throw Error('Missing image quality');
    return { ...base, format, quality, timestampOrigin: 'first-decoded-video-frame' };
  }
  return { ...base, format: format as 'png' | 'webp-lossless', timestampOrigin: 'first-decoded-video-frame' };
}

function selectCache(cache: string, options: Options) {
  const ids = options.id ?? [];
  if (options.all && ids.length) throw Error('Choose --all or --id');
  if (options.extract && !options.all && !ids.length) throw Error('--extract requires --id or --all');
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(cache, { withFileTypes: true }); }
  catch (e) { if (!(e instanceof Error) || !('code' in e) || e.code !== 'ENOENT') throw e; entries = []; }
  const keys = entries.filter(e => e.isDirectory() && KEY.test(e.name)).map(e => e.name).sort();
  for (const id of ids) {
    if (!keys.some(key => key === id || key.split('-p')[0] === id)) throw Error('Unknown cached video --id: ' + id);
  }
  return keys.filter(key => !ids.length || ids.some(id => key === id || key.split('-p')[0] === id));
}

function receiptFor(cache: string, key: string) {
  if (!KEY.test(key)) throw Error('Invalid cache key');
  const dir = path.join(cache, key);
  const receipt = readJson<Receipt>(path.join(dir, 'result.json'));
  const [bvid, partText] = key.split('-p'), part = Number(partText);
  const url = 'https://www.bilibili.com/video/' + bvid + '/?p=' + partText;
  if (!Number.isSafeInteger(part) || receipt.status !== 'complete' || receipt.key !== key || receipt.url !== url
      || !/^video\.(mp4|mkv|webm|flv|mov|avi|m4v|ts)$/i.test(receipt.file ?? '')) {
    throw Error('Missing or invalid complete collector receipt: ' + key);
  }
  return { dir, receipt, row: { key, bvid, part, url } };
}

function capture(exe: string, args: string[]): string {
  const result = spawnSync(exe, args, { shell: false, windowsHide: true, encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw Error('Missing dependency ' + exe + ' (install FFmpeg and add to PATH)');
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(exe + ' exited with ' + (result.signal || result.status) + ': ' + result.stderr.slice(-1500));
  return result.stdout;
}

function filterFor(config: FrameConfig) {
  const tests = ['gte(t,' + config.start + ')'];
  if (config.end !== null) tests.push('lt(t,' + config.end + ')');
  // Select original decoded frames, never synthesize frames with the fps filter.
  if (config.interval !== null) tests.push('if(isnan(prev_selected_t),1,gte(t-prev_selected_t+1e-9,' + config.interval + '))');
  return "setpts=PTS-STARTPTS,select='lt(selected_n," + config.maxFrames + ")*if(isnan(t),1," + tests.join('*') + ")',showinfo";
}

function decoderArgs(file: string, dir: string, config: FrameConfig) {
  return ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info', '-xerror',
    '-protocol_whitelist', 'file', '-i', file, '-map', '0:V:0', '-an', '-sn', '-dn',
    '-filter_threads', '1', '-vf', filterFor(config), '-fps_mode', 'passthrough',
    ...encoderArgs(config), '-threads:v', '1', '-f', 'image2', '-start_number', '0', '-n',
    path.join(dir, 'frame-%06d.' + formatSpec(config.format).extension)];
}

function decode(file: string, dir: string, config: FrameConfig) {
  const log = path.join(dir, 'decode.log');
  const fd = fs.openSync(log, 'wx');
  let result;
  try {
    result = spawnSync('ffmpeg', decoderArgs(file, dir, config),
      { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', fd] });
  } finally { fs.closeSync(fd); }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const size = fs.statSync(log).size, tail = Buffer.alloc(Math.min(size, 3000)), inFd = fs.openSync(log, 'r');
    try { fs.readSync(inFd, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(inFd); }
    throw Error('ffmpeg exited with ' + (result.signal || result.status) + ': ' + tail.toString('utf8'));
  }
  // showinfo writes bounded per-frame metadata; suppress large side-data logging in future
  // if needed. Reject oversized logs rather than exhaust memory or publish partial indexes.
  if (fs.statSync(log).size > 128 * 1024 * 1024) throw Error('FFmpeg metadata log too large; extract a shorter range');
  const text = fs.readFileSync(log, 'utf8');
  fs.unlinkSync(log);
  return text;
}

function frameName(index: number, format = 'png') {
  return 'frame-' + String(index).padStart(6, '0') + '.' + formatSpec(format).extension;
}
function imageNames(dir: string) {
  return fs.readdirSync(dir).filter(name => /^frame-\d+\.(png|jpg|jpeg|webp)$/i.test(name));
}

function parseShowinfo(log: string, format = 'png'): { timeBase: TimeBase; frames: DecodedFrame[] } {
  let timeBase: TimeBase | null = null;
  const frames: DecodedFrame[] = [];
  for (const line of log.split(/\r?\n/)) {
    if (!/\[Parsed_showinfo_\d+ @ /.test(line)) continue;
    const base = /config in time_base:\s*(\d+)\/(\d+)/.exec(line);
    if (base) {
      const candidate = { numerator: Number(base[1]), denominator: Number(base[2]) };
      if (!Number.isSafeInteger(candidate.numerator) || !Number.isSafeInteger(candidate.denominator)
          || candidate.numerator <= 0 || candidate.denominator <= 0
          || (timeBase && JSON.stringify(timeBase) !== JSON.stringify(candidate))) throw Error('Invalid or changed frame time base');
      timeBase = candidate;
    }
    if (!/\bn:\s*/.test(line)) continue;
    const match = /\bn:\s*(\d+)\s+pts:\s*(-?\d+)\s+pts_time:\s*\S+.*?\bs:\s*(\d+)x(\d+)/.exec(line);
    if (!match || !timeBase) throw Error('Missing decoded frame PTS or dimensions');
    const index = Number(match[1]), pts = Number(match[2]), width = Number(match[3]), height = Number(match[4]);
    if (index !== frames.length || !Number.isSafeInteger(pts) || pts < 0
        || (frames.length && pts < frames.at(-1)!.pts) || width <= 0 || height <= 0) throw Error('Invalid frame order, PTS or size');
    frames.push({ index, file: frameName(index, format), pts,
      timestampSeconds: pts * timeBase.numerator / timeBase.denominator, width, height });
  }
  if (!frames.length || !timeBase) throw Error('No selected decoded frames; check the time range');
  return { timeBase, frames };
}

function fileEvidence(dir: string, name: string) {
  const file = path.join(dir, name), stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size <= 0) throw Error('Missing or empty frame: ' + name);
  return { bytes: stat.size, sha256: hashFile(file) };
}

function verifyOutput(dir: string, signature: string, config: FrameConfig): FrameManifest {
  const manifest = readJson<FrameManifest>(path.join(dir, 'manifest.json'));
  if (manifest.schemaVersion !== SCHEMA || manifest.signature !== signature
      || JSON.stringify(manifest.config) !== JSON.stringify(config)
      || !['complete', 'limit-reached'].includes(manifest.coverage)) throw Error('Existing output manifest mismatch');
  const indexPath = path.join(dir, 'frames.jsonl');
  if (hashFile(indexPath) !== manifest.indexSha256) throw Error('Existing frame index checksum mismatch');
  const rows = fs.readFileSync(indexPath, 'utf8').trim().split('\n').map(line => JSON.parse(line) as FrameRow);
  if (rows.length !== manifest.frameCount || rows.length === 0) throw Error('Existing frame count mismatch');
  const names = imageNames(dir);
  if (names.length !== rows.length) throw Error('Existing image count mismatch');
  for (const [i, row] of rows.entries()) {
    if (row.index !== i || row.file !== frameName(i, config.format)) throw Error('Existing frame index order mismatch');
    const actual = fileEvidence(dir, row.file);
    if (row.bytes !== actual.bytes || row.sha256 !== actual.sha256) throw Error('Existing frame checksum mismatch: ' + row.file);
  }
  return manifest;
}

function extract(cache: string, key: string, config: FrameConfig, version: string, { command = capture, decoder = decode }: { command?: Command; decoder?: Decoder } = {}) {
  const { dir, receipt, row } = receiptFor(cache, key);
  const media = verifyMedia(dir, fs, command, row);
  if (media.file !== receipt.file || media.bytes !== receipt.bytes || media.extractorId !== receipt.extractorId) {
    throw Error('Collector receipt no longer matches media; revalidate with Video Collector');
  }
  const file = path.join(dir, media.file);
  if (!fs.lstatSync(file).isFile()) throw Error('Expected a regular local video file');
  const source = { key, url: row.url, file: media.file, bytes: media.bytes, sha256: hashFile(file),
    durationSeconds: media.seconds, width: media.width, height: media.height, extractorId: media.extractorId,
    title: media.title, uploader: media.uploader };
  const signature = sha(JSON.stringify({ schemaVersion: SCHEMA, key, sourceSha256: source.sha256, config, ffmpegVersion: version }));
  const parent = path.join(dir, 'frames'), target = path.join(parent, 'v' + SCHEMA + '-' + signature);
  const result = (status: string, m: FrameManifest) => ({ key, status, coverage: m.coverage, frameCount: m.frameCount, output: target });
  if (fs.existsSync(target)) return result('skipped-verified', verifyOutput(target, signature, config));
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.extract-'));
  try {
    const { timeBase, frames } = parseShowinfo(decoder(file, stage, config), config.format);
    if (frames.length > config.maxFrames) throw Error('Frame limit exceeded');
    for (const [i, frame] of frames.entries()) {
      const t = frame.timestampSeconds;
      if (t + 1e-9 < config.start || (config.end !== null && t >= config.end + 1e-9)
          || (i && config.interval !== null && t - frames[i - 1].timestampSeconds + 1e-8 < config.interval)) {
        throw Error('Decoded timestamp does not match sampling configuration');
      }
    }
    const names = imageNames(stage);
    if (names.length !== frames.length) throw Error('Decoded timestamp and image count mismatch');
    const rows = frames.map(frame => ({ ...frame, ...fileEvidence(stage, frame.file) }));
    const index = rows.map(frame => JSON.stringify(frame)).join('\n') + '\n';
    if (hashFile(file) !== source.sha256) throw Error('Source video changed during extraction');
    const manifest: FrameManifest = { schemaVersion: SCHEMA, signature, source, config, ffmpegVersion: version, timeBase,
      coverage: rows.length === config.maxFrames ? 'limit-reached' : 'complete',
      frameCount: rows.length, firstTimestampSeconds: rows[0].timestampSeconds,
      lastTimestampSeconds: rows.at(-1)!.timestampSeconds, indexSha256: sha(index),
      createdAt: new Date().toISOString() };
    fs.writeFileSync(path.join(stage, 'frames.jsonl'), index, 'utf8');
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    // Publish only a complete image/index set. Never delete or overwrite prior outputs.
    fs.renameSync(stage, target);
    return result('extracted', manifest);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

const help = [
  'Frame Extractor (offline dry-run by default; only local Video Collector cache)',
  '  --id BV...[-pN]    select one part or every cached part of a BV; repeatable',
  '  --all              select all cached parts (explicit scope for --extract)',
  '  --extract          write image frames and JSONL timestamps',
  '  --format FORMAT    png (default), jpg (jpeg alias), webp, webp-lossless',
  '  --quality N        jpg/webp only, integer 1-100 (default 95; higher is better)',
  '  --interval SECONDS minimum seconds between selected original frames (default 1)',
  '  --every-frame      retain every original decoded frame in range',
  '  --start SECONDS    inclusive, relative to first decoded video frame (default 0)',
  '  --end SECONDS      exclusive (default end of video)',
  '  --max-frames N     per-video cap (default 10000, max 100000); marked limit-reached',
  '  --cache PATH       alternate Video Collector cache root',
  '  --help             show help',
].join('\n');

function main(argv = process.argv.slice(2)) {
  const { values: options } = parseArgs({ args: argv, options: {
    id: { type: 'string', multiple: true }, all: { type: 'boolean' }, extract: { type: 'boolean' },
    interval: { type: 'string' }, 'every-frame': { type: 'boolean' },
    start: { type: 'string' }, end: { type: 'string' }, 'max-frames': { type: 'string' },
    format: { type: 'string' }, quality: { type: 'string' },
    cache: { type: 'string' }, help: { type: 'boolean' },
  }, strict: true, allowPositionals: false });
  if (options.help) { console.log(help); return 0; }
  const config = configuration(options), cache = path.resolve(options.cache ?? CACHE);
  const keys = selectCache(cache, options), mode = options.extract ? 'extract' : 'dry-run';
  console.log(JSON.stringify({ type: 'plan', mode, cache, selected: keys.length, config }));
  if (options.extract && !keys.length) throw Error('No cached videos selected; run Video Collector first');
  let version = '';
  if (options.extract) {
    version = capture('ffmpeg', ['-version']).split(/\r?\n/)[0];
    capture('ffprobe', ['-version']);
  }
  let failures = 0;
  for (const key of keys) {
    try {
      const { receipt } = receiptFor(cache, key);
      const result = options.extract ? extract(cache, key, config, version)
        : { key, status: 'receipt-complete', file: receipt.file, durationSeconds: receipt.seconds };
      console.log(JSON.stringify({ type: 'result', ...result }));
    } catch (error) {
      failures++;
      console.log(JSON.stringify({ type: 'result', key, status: 'failed', error: message(error) }));
    }
  }
  console.log(JSON.stringify({ type: 'summary', mode, selected: keys.length, failures }));
  return failures ? 1 : 0;
}

export { configuration, selectCache, receiptFor, filterFor, decoderArgs, parseShowinfo, extract, main, encoderArgs };
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  try { process.exitCode = main(); }
  catch (error) { console.error(message(error)); process.exitCode = 1; }
}
