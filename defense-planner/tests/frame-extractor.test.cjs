'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { configuration, selectCache, receiptFor, decoderArgs, parseShowinfo, extract, main } = require('../scripts/frame-extractor.ts');

const bv = 'BV1TEad6nErK', key = bv + '-p2';
const url = 'https://www.bilibili.com/video/' + bv + '/?p=2';
const version = 'ffmpeg version test';
function fixture(t) {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'frame extractor 测试-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const dir = path.join(cache, key);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'video.mkv');
  const receipt = { id: key, key, url, status: 'complete', file: 'video.mkv', extractorId: bv + '_p2' };
  fs.writeFileSync(path.join(dir, 'video.info.json'), JSON.stringify({ id: receipt.extractorId, title: 'fixture' }));
  fs.writeFileSync(file, 'fake-video');
  const writeReceipt = changes => fs.writeFileSync(path.join(dir, 'result.json'),
    JSON.stringify({ ...receipt, bytes: fs.statSync(file).size, ...changes }));
  writeReceipt();
  return { cache, dir, file, writeReceipt };
}
const log = (pts = [250, 750]) => [
  '[Parsed_showinfo_2 @ 0x123] config in time_base: 1/1000, frame_rate: 1/0',
  ...pts.map((p, i) => '[Parsed_showinfo_2 @ 0x123] n: ' + i + ' pts: ' + p +
    ' pts_time:0.123 fmt:yuv420p s:32x24 i:P iskey:1 type:I'),
].join('\n');
const command = exe => {
  assert.equal(exe, 'ffprobe');
  return JSON.stringify({ streams: [{ codec_type: 'video', width: 32, height: 24 }], format: { duration: '2' } });
};
const decoder = (_file, dir, config) => {
  const extension = config.format === 'png' ? 'png' : config.format === 'jpg' ? 'jpg' : 'webp';
  for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(dir, 'frame-00000' + i + '.' + extension), 'fake-image-' + i);
  return log([250, 1250]);
};
function indexOf(result) {
  return fs.readFileSync(path.join(result.output, 'frames.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
}

test('validate time ranges, sampling, integer cap and explicit extraction scope', () => {
  assert.deepEqual(configuration({}), { start: 0, end: null, interval: 1, maxFrames: 10000, format: 'png',
    timestampOrigin: 'first-decoded-video-frame' });
  assert.equal(configuration({ 'every-frame': true }).interval, null);
  for (const options of [{ start: '-1' }, { start: 'NaN' }, { interval: '0' }, { interval: '1;bad' },
    { start: '2', end: '2' }, { 'max-frames': '1.5' }, { 'max-frames': '100001' },
    { 'every-frame': true, interval: '1' }]) assert.throws(() => configuration(options));
  assert.throws(() => selectCache('not-a-cache', { extract: true }), /requires/);
});

test('select real cached parts including discovered parts, not discovery or arbitrary paths', t => {
  const { cache } = fixture(t);
  for (const name of [bv + '-p1', bv + '-p3', 'discovery', 'unrelated']) fs.mkdirSync(path.join(cache, name));
  assert.deepEqual(selectCache(cache, { id: [bv] }), [bv + '-p1', key, bv + '-p3']);
  assert.deepEqual(selectCache(cache, { id: [key, key] }), [key]);
  assert.throws(() => selectCache(cache, { id: ['../'] }), /Unknown/);
  assert.throws(() => selectCache(cache, { all: true, id: [key] }), /Choose/);
  assert.equal(main(['--cache', cache, '--id', key]), 0);
  assert.equal(fs.existsSync(path.join(cache, key, 'frames')), false);
  assert.throws(() => receiptFor(cache, '../other'), /Invalid cache key/);
});

test('filter selects original decoded frames and does not use fps resampling', () => {
  const args = decoderArgs('file with spaces.mkv', 'output folder', configuration({ start: '0.2', end: '1.6', interval: '0.5' }));
  assert.equal(args[args.indexOf('-i') + 1], 'file with spaces.mkv');
  assert.equal(args[args.indexOf('-map') + 1], '0:V:0');
  assert.equal(args[args.indexOf('-fps_mode') + 1], 'passthrough');
  assert.match(args[args.indexOf('-vf') + 1], /setpts=PTS-STARTPTS,select=.*gte\(t,0\.2\).*lt\(t,1\.6\).*prev_selected_t.*showinfo/);
  assert.ok(!args[args.indexOf('-vf') + 1].includes('fps='));
});

test('timestamp comes from integer PTS and time base, not rounded pts_time or frame index', () => {
  const result = parseShowinfo(log([250, 750, 1500]));
  assert.deepEqual(result.timeBase, { numerator: 1, denominator: 1000 });
  assert.deepEqual(result.frames.map(f => f.timestampSeconds), [.25, .75, 1.5]);
  assert.equal(result.frames[2].file, 'frame-000002.png');
  assert.throws(() => parseShowinfo(log([750, 250])), /Invalid frame/);
  assert.throws(() => parseShowinfo(log().replace('n: 1', 'n: 3')), /Invalid frame/);
  assert.throws(() => parseShowinfo(log().replace('pts: 250', 'pts: NOPTS')), /Missing decoded/);
  assert.throws(() => parseShowinfo(log().split('\n')[0]), /No selected/);
});

test('extract writes manifest, index and images atomically; verified rerun skips, settings/source changes create separate output', t => {
  const { cache, file } = fixture(t);
  const config = configuration({});
  const first = extract(cache, key, config, version, { command, decoder });
  assert.equal(first.status, 'extracted');
  assert.equal(first.coverage, 'complete');
  assert.deepEqual(indexOf(first).map(f => f.timestampSeconds), [.25, 1.25]);
  const manifest = JSON.parse(fs.readFileSync(path.join(first.output, 'manifest.json')));
  assert.equal(manifest.source.key, key);
  assert.equal(manifest.source.url, url);
  assert.match(manifest.source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(manifest.frameCount, 2);
  assert.equal(extract(cache, key, config, version, { command, decoder() { assert.fail('must skip'); } }).status, 'skipped-verified');
  const capped = extract(cache, key, configuration({ 'max-frames': '2' }), version, { command, decoder });
  assert.equal(capped.coverage, 'limit-reached');
  assert.notEqual(capped.output, first.output);
  fs.writeFileSync(file, 'fake-other'); // same length; source hash must still change
  const other = extract(cache, key, config, version, { command, decoder });
  assert.notEqual(other.output, first.output);
  assert.ok(fs.existsSync(first.output));
});

test('invalid or failed collector receipt, stale media and wrong part identity are rejected', t => {
  const { cache, dir, file, writeReceipt } = fixture(t);
  const attempt = () => extract(cache, key, configuration({}), version, { command, decoder });
  writeReceipt({ status: 'failed' });
  assert.throws(attempt, /complete collector receipt/);
  writeReceipt({ file: '../video.mkv' });
  assert.throws(attempt, /complete collector receipt/);
  writeReceipt();
  fs.appendFileSync(file, 'changed-size');
  assert.throws(attempt, /receipt no longer matches/);
  writeReceipt();
  fs.writeFileSync(path.join(dir, 'video.info.json'), JSON.stringify({ id: bv + '_p1' }));
  assert.throws(attempt, /identity mismatch/);
  assert.equal(fs.existsSync(path.join(dir, 'frames')), false);
});

test('decoder failure, missing images and source mutation cannot publish partial output', t => {
  const { cache, dir, file } = fixture(t);
  const attempt = decoder => extract(cache, key, configuration({}), version, { command, decoder });
  assert.throws(() => attempt(() => { throw Error('decode failed'); }), /decode failed/);
  assert.throws(() => attempt(() => log([250, 1250])), /count mismatch/);
  assert.throws(() => attempt((input, stage, config) => {
    decoder(input, stage, config);
    return log([250, 750]);
  }), /sampling configuration/);
  assert.throws(() => attempt((input, stage, config) => {
    const output = decoder(input, stage, config);
    fs.writeFileSync(file, 'fake-other');
    return output;
  }), /changed during extraction/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'frames')), []);
});

test('corrupted cached images and index do not silently skip or overwrite', t => {
  const { cache } = fixture(t);
  const attempt = () => extract(cache, key, configuration({}), version, { command, decoder });
  const first = attempt(), image = path.join(first.output, 'frame-000000.png');
  fs.writeFileSync(image, 'fake-image-X');
  assert.throws(attempt, /checksum mismatch/);
  assert.equal(fs.readFileSync(image, 'utf8'), 'fake-image-X');
  fs.writeFileSync(image, 'fake-image-0');
  fs.appendFileSync(path.join(first.output, 'frames.jsonl'), '\n');
  assert.throws(attempt, /index checksum/);
});

const available = ['ffmpeg', 'ffprobe'].every(exe => spawnSync(exe, ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0);
test('native FFmpeg: VFR timestamps, range sampling, every-frame and cap, actual PNG output',
  { skip: !available && !process.env.FRAME_EXTRACTOR_REQUIRE_FFMPEG ? 'FFmpeg/ffprobe not installed' : false }, t => {
    assert.ok(available, 'FFmpeg/ffprobe required for native integration test');
    const { cache, file, writeReceipt } = fixture(t);
    const encode = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-f', 'lavfi',
      '-i', 'color=c=red:s=32x24:r=4:d=2', '-vf', "select='not(eq(n,2)+eq(n,5))'",
      '-fps_mode', 'passthrough', '-c:v', 'ffv1', file], { encoding: 'utf8', windowsHide: true });
    assert.equal(encode.status, 0, encode.stderr);
    writeReceipt();
    const native = options => extract(cache, key, configuration(options), 'ffmpeg integration');
    const all = native({ 'every-frame': true });
    assert.deepEqual(indexOf(all).map(f => f.timestampSeconds), [0, .25, .75, 1, 1.5, 1.75]);
    const range = native({ start: '0.2', end: '1.6', interval: '0.5' });
    assert.deepEqual(indexOf(range).map(f => f.timestampSeconds), [.25, .75, 1.5]);
    assert.equal(indexOf(range)[0].width, 32);
    assert.equal(indexOf(range)[0].height, 24);
    const image = fs.readFileSync(path.join(range.output, 'frame-000000.png'));
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const capped = native({ 'every-frame': true, 'max-frames': '2' });
    assert.equal(capped.coverage, 'limit-reached');
    assert.deepEqual(indexOf(capped).map(f => f.timestampSeconds), [0, .25]);
    assert.throws(() => native({ start: '3' }), /No selected decoded frames/);
  });

test('formats and quality validate; aliases normalize; legacy PNG config stays identical', () => {
  assert.deepEqual(configuration({ format: 'png' }), configuration({}));
  assert.deepEqual(configuration({ format: 'jpeg' }), configuration({ format: 'jpg' }));
  assert.equal(configuration({ format: 'jpg' }).quality, 95);
  assert.equal(configuration({ format: 'webp', quality: '90' }).quality, 90);
  assert.equal(configuration({ format: 'webp-lossless' }).quality, undefined);
  for (const options of [{ format: 'gif' }, { format: '../png' }, { quality: '90' },
    { format: 'webp-lossless', quality: '90' }, { format: 'jpg', quality: '0' },
    { format: 'jpg', quality: '100.5' }, { format: 'webp', quality: '101' }]) {
    assert.throws(() => configuration(options), /--format|--quality/);
  }
  const args = (format, quality) => decoderArgs('input', 'output', configuration({ format, quality }));
  assert.equal(args('jpg', '100')[args('jpg', '100').indexOf('-q:v') + 1], '2');
  assert.equal(args('jpg', '1')[args('jpg', '1').indexOf('-q:v') + 1], '31');
  assert.equal(args('webp', '85')[args('webp', '85').indexOf('-quality') + 1], '85');
  assert.equal(args('webp-lossless')[args('webp-lossless').indexOf('-lossless') + 1], '1');
});

test('compressed formats preserve PTS, use distinct cache signatures, and validate files on rerun', t => {
  const { cache } = fixture(t);
  const options = [{}, { format: 'jpg' }, { format: 'jpg', quality: '85' },
    { format: 'webp' }, { format: 'webp-lossless' }];
  const results = options.map(o => extract(cache, key, configuration(o), version, { command, decoder }));
  assert.equal(new Set(results.map(r => r.output)).size, options.length);
  for (const [i, result] of results.entries()) {
    const config = configuration(options[i]);
    const rows = indexOf(result);
    assert.deepEqual(rows.map(r => r.pts), [250, 1250]);
    assert.match(rows[0].file, config.format === 'png' ? /\.png$/ : config.format === 'jpg' ? /\.jpg$/ : /\.webp$/);
    assert.equal(extract(cache, key, config, version, { command, decoder() { assert.fail('must skip'); } }).status, 'skipped-verified');
  }
  const jpg = results[1];
  fs.writeFileSync(path.join(jpg.output, 'frame-000000.jpg'), 'bad-image');
  assert.throws(() => extract(cache, key, configuration(options[1]), version, { command, decoder }), /checksum mismatch/);
  const webp = results[3];
  fs.writeFileSync(path.join(webp.output, 'frame-000000.png'), 'unexpected');
  assert.throws(() => extract(cache, key, configuration(options[3]), version, { command, decoder }), /image count mismatch/);
});

test('native FFmpeg: all formats keep identical VFR PTS and dimensions, lossless WebP preserves RGB pixels',
  { skip: !available && !process.env.FRAME_EXTRACTOR_REQUIRE_FFMPEG ? 'FFmpeg/ffprobe not installed' : false }, t => {
    assert.ok(available, 'FFmpeg/ffprobe required for native integration test');
    const { cache, file, writeReceipt } = fixture(t);
    const encode = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-f', 'lavfi',
      '-i', 'testsrc2=s=64x48:r=4:d=2', '-vf', "select='not(eq(n,2)+eq(n,5))'",
      '-fps_mode', 'passthrough', '-c:v', 'ffv1', file], { encoding: 'utf8', windowsHide: true });
    assert.equal(encode.status, 0, encode.stderr);
    writeReceipt();
    const configs = [{}, { format: 'jpg', quality: '95' }, { format: 'webp', quality: '90' }, { format: 'webp-lossless' }];
    const outputs = configs.map(options => extract(cache, key, configuration({ ...options, 'every-frame': true }), 'ffmpeg integration'));
    const baseline = indexOf(outputs[0]);
    const pixels = (dir, name) => {
      const result = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', path.join(dir, name),
        '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { windowsHide: true });
      assert.equal(result.status, 0, result.stderr?.toString());
      assert.equal(result.stdout.length, 64 * 48 * 3);
      return result.stdout;
    };
    for (const [i, output] of outputs.entries()) {
      const rows = indexOf(output);
      assert.deepEqual(rows.map(r => [r.pts, r.timestampSeconds, r.width, r.height]),
        baseline.map(r => [r.pts, r.timestampSeconds, r.width, r.height]));
      for (const [j, row] of rows.entries()) {
        const file = fs.readFileSync(path.join(output.output, row.file));
        if (i === 1) assert.equal(file.subarray(0, 2).toString('hex'), 'ffd8');
        if (i >= 2) {
          assert.equal(file.subarray(0, 4).toString(), 'RIFF');
          assert.equal(file.subarray(8, 12).toString(), 'WEBP');
        }
        const rgb = pixels(output.output, row.file);
        if (i === 3) assert.deepEqual(rgb, pixels(outputs[0].output, baseline[j].file));
      }
    }
  });

test('typed extractor preserves legacy PNG signature field order and quality only for lossy formats',()=>{
  assert.deepEqual(Object.keys(configuration({})),['start','end','interval','maxFrames','format','timestampOrigin']);
  assert.deepEqual(Object.keys(configuration({format:'jpg'})),['start','end','interval','maxFrames','format','quality','timestampOrigin']);
});
