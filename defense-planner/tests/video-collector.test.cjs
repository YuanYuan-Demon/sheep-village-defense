'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseIndex, selectRows, validateAction, downloaderArgs, verifyMedia, collect } = require('../scripts/video-collector.cjs');

const bv = 'BV1TEad6nErK', other = 'BV1Kph66BEwL';
const make = (id, part, fields = {}) => ({
  id: id + (part ? '-p' + part : ''),
  url: 'https://www.bilibili.com/video/' + id + '/' + (part ? '?p=' + part : ''),
  map: '香树镇', priority: 'P0', ...fields,
});
const parse = (...rows) => parseIndex(rows.map(row => JSON.stringify(row)).join('\n'));

test('解析分P、校验ID和来源，拒绝重复与非法路径', () => {
  const rows = parse(make(bv), make(bv, 1), make(bv, 2));
  assert.equal(rows[0].key, rows[1].key);
  assert.equal(rows[2].url, 'https://www.bilibili.com/video/' + bv + '/?p=2');
  assert.throws(() => parse(make(bv), make(bv)), /duplicate/);
  assert.throws(() => parse(make(bv, 1, { id: '../escape' })), /Invalid/);
  assert.throws(() => parse(make(bv, 1, { url: 'https://evil.test/video/' + bv })), /Invalid/);
  assert.throws(() => parseIndex('{bad}'), /JSONL/);
});

test('选择范围、优先级、去重、失败重试并排除合集导航', () => {
  const rows = parse(make(bv), make(bv, 1), make(bv, 2, { priority: 'P1' }),
    make(other, 1, { status: 'collection-pointer' }));
  assert.equal(selectRows(rows).length, 2);
  assert.equal(selectRows(rows, { priority: 'P0' }).length, 1);
  assert.deepEqual(selectRows(rows, { id: [bv + '-p2'] }).map(r => r.part), [2]);
  assert.equal(selectRows(rows, { 'retry-failed': true }, row => row.part === 2)[0].part, 2);
  assert.equal(selectRows(rows, { limit: '1' }).length, 1);
  assert.throws(() => selectRows(rows, { id: ['missing'] }), /Unknown/);
  assert.throws(() => selectRows(rows, { limit: '0' }), /positive/);
});

test('网络动作必须显式选择范围，下载必须确认授权', () => {
  validateAction({});
  validateAction({ download: true, authorized: true, all: true });
  validateAction({ probe: true, id: [bv] });
  assert.throws(() => validateAction({ download: true, all: true }), /authorized/);
  assert.throws(() => validateAction({ download: true, authorized: true }), /scope/);
  assert.throws(() => validateAction({ probe: true, download: true }), /either/);
});

test('yt-dlp 参数显式分P、禁用隐式配置和播放列表，区分探测与下载', () => {
  const [row] = parse(make(bv, 2));
  const args = downloaderArgs(row, '/cache');
  assert.ok(args.includes('--ignore-config'));
  assert.ok(args.includes('--no-playlist'));
  assert.ok(args.includes('--continue'));
  assert.ok(args.includes('--no-overwrites'));
  assert.ok(args.includes('--write-info-json'));
  assert.equal(args.at(-1), row.url);
  assert.ok(!args.includes('--skip-download'));
  assert.ok(downloaderArgs(row, '/cache', true).includes('--skip-download'));
});

function fakeIO() {
  const files = new Map();
  const io = {
    mkdirSync() {},
    readFileSync(file) {
      if (!files.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return files.get(file);
    },
    writeFileSync(file, value) { files.set(file, value); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    readdirSync(dir) { return [...files.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file)); },
    statSync(file) { return { size: files.get(file).length }; },
  };
  return { files, io };
}
const probeResult = JSON.stringify({ streams: [{ codec_type: 'video', width: 1920, height: 1080 }], format: { duration: '42.5' } });

test('成功采集、复查后跳过，丢失最终文件则不误判成功', () => {
  const [row] = parse(make(bv, 2));
  const dir = path.resolve('fake-cache'), { files, io } = fakeIO();
  const media = path.join(dir, 'video.mp4'), info = path.join(dir, 'video.info.json');
  let downloads = 0;
  const command = exe => {
    if (exe === 'yt-dlp') { downloads++; files.set(media, 'video'); files.set(info, '{"id":"test"}'); }
    else return probeResult;
  };
  assert.equal(collect(row, dir, { io, command }).status, 'complete');
  assert.equal(collect(row, dir, { io, command }).status, 'skipped-complete');
  assert.equal(downloads, 1);
  files.delete(media);
  assert.equal(collect(row, dir, { io, command }).status, 'complete');
  assert.equal(downloads, 2);
});

test('下载失败写入可重试状态；探测不生成下载完成状态', () => {
  const [row] = parse(make(bv));
  const dir = path.resolve('fake-cache'), { files, io } = fakeIO();
  const report = collect(row, dir, { io, command() { throw new Error('offline'); } });
  assert.equal(report.status, 'failed');
  assert.equal(JSON.parse(files.get(path.join(dir, 'result.json'))).status, 'failed');
  const probe = collect(row, dir, { io, probe: true, command() {
    files.set(path.join(dir, 'video.info.json'), '{"id":"test","title":"test"}');
  } });
  assert.equal(probe.status, 'metadata-only');
  assert.equal(JSON.parse(files.get(path.join(dir, 'result.json'))).status, 'failed');
});

test('部分文件、无视频流、多最终文件均不能通过媒体校验', () => {
  const dir = path.resolve('fake-cache'), { files, io } = fakeIO();
  files.set(path.join(dir, 'video.info.json'), '{"id":"test"}');
  files.set(path.join(dir, 'video.mp4.part'), 'partial');
  assert.throws(() => verifyMedia(dir, io, () => probeResult), /exactly one/);
  files.set(path.join(dir, 'video.mp4'), 'video');
  assert.throws(() => verifyMedia(dir, io, () => '{"streams":[],"format":{"duration":"1"}}'), /valid video/);
  assert.equal(verifyMedia(dir, io, () => probeResult).height, 1080);
  files.set(path.join(dir, 'video.mkv'), 'duplicate');
  assert.throws(() => verifyMedia(dir, io, () => probeResult), /exactly one/);
});
