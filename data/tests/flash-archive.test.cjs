'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const test = require('node:test');

const root = path.resolve(__dirname, '../../archive/flash-original');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const maps = fs.readFileSync(path.resolve(__dirname, '../maps/terrain.jsonl'), 'utf8')
  .trim().split(/\r?\n/).map(line => JSON.parse(line));

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(filename) : [filename];
  });
}

const swfs = manifest.files.filter(entry => entry.path.endsWith('.swf'));
const byPath = new Map(swfs.map(entry => [entry.path, entry]));
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('SWF 归档清单与实际文件一一对应', () => {
  assert.equal(byPath.size, swfs.length, 'duplicate SWF entries');
  assert.equal(manifest.counts['.swf'], swfs.length);
  const actual = listFiles(root).filter(file => /\.swf$/i.test(file))
    .map(file => path.relative(root, file).split(path.sep).join('/')).sort();
  assert.deepEqual(actual, [...byPath.keys()].sort());
});

test('每个归档 SWF 的字节数、SHA-256 和版本与清单一致', () => {
  for (const entry of swfs) {
    const bytes = fs.readFileSync(path.join(root, entry.path));
    assert.equal(bytes.length, entry.bytes, entry.path);
    assert.equal(sha256(bytes), entry.sha256, entry.path);
    assert.ok(bytes.length >= 8, entry.path);
    assert.match(bytes.toString('ascii', 0, 3), /^(?:CWS|FWS|ZWS)$/, entry.path);
    assert.equal(bytes[3], entry.swf_version, entry.path);
  }
});

test('所有原版地形地图 SWF 与提取来源一致且可解压', () => {
  assert.equal(new Set(maps.map(map => map.id)).size, maps.length);
  for (const map of maps) {
    const relative = `gameUI/dynamic/${map.id}.swf`;
    const entry = byPath.get(relative);
    assert.ok(entry, `missing ${relative}`);
    for (const field of ['url', 'bytes', 'sha256']) {
      assert.equal(entry[field], map.source[field], `${relative}: ${field}`);
    }
    const bytes = fs.readFileSync(path.join(root, relative));
    assert.equal(sha256(bytes), map.source.sha256, relative);
    const signature = bytes.toString('ascii', 0, 3);
    const declaredLength = bytes.readUInt32LE(4);
    if (signature === 'CWS') {
      assert.equal(zlib.inflateSync(bytes.subarray(8)).length + 8, declaredLength, relative);
    } else {
      assert.equal(signature, 'FWS', `unsupported map compression: ${relative}`);
      assert.equal(bytes.length, declaredLength, relative);
    }
  }
});
