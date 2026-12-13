'use strict';

// Compare two completed, indexed exports. Keep original files and their hashes intact.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [a, b] = process.argv.slice(2).map(p => fs.realpathSync(p));
assert(a && b && a !== b, 'Supply two distinct export directories');
function files(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => path.relative(dir, path.join(f.parentPath, f.name))).sort();
}
function fontContent(bytes) {
  // OpenType table directory: head checksum, checkSumAdjustment, created and modified.
  const copy = Buffer.from(bytes);
  for (let i = 0; i < copy.readUInt16BE(4); i++) {
    const pos = 12 + 16 * i;
    if (copy.toString('ascii', pos, pos + 4) !== 'head') continue;
    const head = copy.readUInt32BE(pos + 8);
    assert.equal(copy.readUInt32BE(head + 12), 0x5f0f3cf5);
    copy.fill(0, pos + 4, pos + 8);
    copy.fill(0, head + 8, head + 12);
    copy.fill(0, head + 20, head + 36);
    return copy;
  }
  throw new Error('Missing TrueType head');
}
for (const name of ['classes.json', 'services.json', 'summary.json']) {
  assert(fs.readFileSync(path.join(a, name)).equals(fs.readFileSync(path.join(b, name))), name);
}
const counts = { as: 0, pcode: 0, assets: 0, fontMetadataOnly: 0 };
for (const group of ['MainClass', 'TDSheepMain', 'aux']) {
  for (const format of ['as', 'pcode', 'assets']) {
    const dir = path.join('raw', group, format);
    const names = files(path.join(a, dir));
    assert.deepEqual(names, files(path.join(b, dir)));
    for (const file of names) {
      const left = fs.readFileSync(path.join(a, dir, file));
      const right = fs.readFileSync(path.join(b, dir, file));
      if (left.equals(right)) counts[format]++;
      else {
        assert(format === 'assets' && file.endsWith('.ttf') && fontContent(left).equals(fontContent(right)), file);
        counts.fontMetadataOnly++;
      }
    }
  }
}
console.log(counts);
