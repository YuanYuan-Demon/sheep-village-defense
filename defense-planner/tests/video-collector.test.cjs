'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseIndex, selectRows, validateAction, downloaderArgs, verifyMedia, collect, parsePages, fetchPages, expandParts, verifyIdentity } = require('../scripts/video-collector.cjs');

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
    if (exe === 'yt-dlp') { downloads++; files.set(media, 'video'); files.set(info, JSON.stringify({id: row.bvid + '_p' + row.part})); }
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
    files.set(path.join(dir, 'video.info.json'), JSON.stringify({id: row.bvid, title: 'test'}));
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

const samplePages = (count = 2) => ({ code: 0, data: Array.from({length: count}, (_, i) =>
  ({page: i+1, cid: 101+i, part: 'P'+(i+1), duration: 10+i})) });

test('分P接口拒绝失败、空目录、非连续页码和重复CID', () => {
  assert.equal(parsePages(samplePages(1))[0].page, 1);
  assert.deepEqual(parsePages({...samplePages(), data: samplePages().data.reverse()}).map(p => p.page), [1,2]);
  assert.throws(() => parsePages({code:-404}), /不可用/);
  assert.throws(() => parsePages({code:0,data:[]}), /不可用/);
  const bad = samplePages(); bad.data[1].page=3;
  assert.throws(() => parsePages(bad), /Non-contiguous/);
  const dup = samplePages(); dup.data[1].cid=101;
  assert.throws(() => parsePages(dup), /duplicate/);
});

test('查询只请求指定BV的公开分P接口，HTTP失败不回退P1', async () => {
  const seen = [];
  const pages = await fetchPages(bv, async (url, options) => {
    seen.push(url); assert.equal(options.redirect, 'error');
    return {ok:true,json:async()=>samplePages(3)};
  });
  assert.equal(seen[0], 'https://api.bilibili.com/x/player/pagelist?bvid='+bv);
  assert.equal(pages.length, 3);
  await assert.rejects(fetchPages(bv, async()=>({ok:false,status:412})), /HTTP 412/);
});

test('选集合集过滤，按BV去重发现全部分P，保留已有分P事实但不复制BOSS血量', async () => {
  const rows = parse(make(bv, undefined, {collectionId:'8670291',reportedCostSilver:1440000}),
    make(bv, 2, {collectionId:'8670291',reportedBossHP:42}), make(other, 1));
  const selected = selectRows(rows, {collection:'8670291'});
  let called = 0;
  const result = await expandParts(selected, rows, {lookup:async()=>{called++;return parsePages(samplePages(3));}});
  assert.equal(called, 1);
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[1].reportedBossHP, 42);
  assert.equal(result.rows[2].reportedBossHP, undefined);
  assert.equal(result.rows[2].control, 'unknown');
  assert.equal(result.rows[2].collectionId, '8670291');
  assert.equal(result.rows[2].url, 'https://www.bilibili.com/video/'+bv+'/?p=3');
});

test('失败的BV不下载P1，目录遗漏已索引P也失败，其余BV继续', async () => {
  const rows = parse(make(bv, 3), make(other, 1));
  const result = await expandParts(rows, rows, {lookup:async()=>parsePages(samplePages(2))});
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].bvid, bv);
  assert.equal(result.rows.length, 2);
  assert.ok(result.rows.every(r=>r.bvid===other));
  const failed = await expandParts(rows, rows, {lookup:async()=>{throw Error('offline')}});
  assert.equal(failed.rows.length, 0);
  assert.equal(failed.failures.length, 2);
});

test('发现模式显式范围，下载全部P仍需授权；分P身份不匹配拒绝', () => {
  validateAction({discover:true,collection:'8670291'});
  validateAction({download:true,authorized:true,'all-parts':true,collection:'8670291'});
  assert.throws(()=>validateAction({discover:true}), /scope/);
  assert.throws(()=>validateAction({'all-parts':true}), /requires/);
  const [row] = parse(make(bv,2));
  verifyIdentity({id:bv+'_p2'},row);
  assert.throws(()=>verifyIdentity({id:bv},row),/identity mismatch/);
  assert.throws(()=>verifyIdentity({id:other+'_p2'},row),/identity mismatch/);
});

test('CI impact canary: isolated video suite parses a mocked part page', () => {
  assert.deepEqual(parsePages(samplePages(1)).map(page => page.page), [1]);
});
