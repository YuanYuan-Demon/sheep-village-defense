'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = fs.realpathSync(path.resolve(__dirname, '../..'));
const archive = path.join(root, 'archive/flash-original');
const manifest = require(path.join(archive, 'manifest.json'));
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const entries = ['TDSheepMain', 'MainClass'];

function verify() {
  const names = new Set();
  for (const { path: name, bytes, sha256 } of manifest.files) {
    const file = path.join(archive, name);
    assert.equal(fs.statSync(file).size, bytes, name);
    assert.equal(sha(file), sha256, name);
    const base = path.basename(name).toLowerCase();
    assert(!names.has(base), 'Duplicate archive basename: ' + base);
    names.add(base);
    if (entries.includes(path.parse(name).name)) console.log(name, bytes, sha256);
  }
  console.log('Verified files:', names.size);
}

function exportSwfs(jar, out) {
  assert.equal(sha(jar), '3f1b1993a8ab34d4910192931236074d2c69db23e23d69cd16848c851b1995c3',
    'Expected the JAR from the FFDec 26.6.0 ZIP');
  const parent = fs.realpathSync(path.dirname(out));
  assert(path.relative(root, parent).split(path.sep)[0] === '..' || path.isAbsolute(path.relative(root, parent)),
    'Use a new directory outside this checkout');
  fs.mkdirSync(out, { mode: 0o700 }); // Reject existing output, including symlinks.
  const aux = path.join(out, 'aux-input');
  fs.mkdirSync(aux);
  const inputs = new Map(entries.map(name => [name, path.join(archive, name + '.swf')]));
  for (const { path: name } of manifest.files) {
    if (name.endsWith('.swf') && !inputs.has(path.parse(name).name)) {
      fs.copyFileSync(path.join(archive, name), path.join(aux, path.basename(name)));
    }
  }
  inputs.set('aux', aux);
  const groups = {
    pcode: ['-format', 'script:pcode', '-export', 'script'],
    as: ['-format', 'script:as', '-export', 'script'],
    assets: ['-export', 'image,shape,morphshape,movie,font,font4,sound,binaryData,symbolClass,text']
  };
  for (const [name, input] of inputs) {
    for (const [kind, args] of Object.entries(groups)) {
      const dir = path.join(out, 'raw', name, kind);
      fs.mkdirSync(dir, { recursive: true });
      const log = dir + '.log';
      console.log('Exporting', name, kind, log);
      const fd = fs.openSync(log, 'wx');
      try {
        const result = spawnSync('java', ['-Xmx4g', '-Djava.awt.headless=true', '-jar', jar,
          '-onerror', 'abort', ...args, dir, input], { stdio: ['ignore', fd, fd] });
        if (result.error) throw result.error;
        assert.equal(result.status, 0, log);
      } finally {
        fs.closeSync(fd);
      }
      const report = fs.readFileSync(log, 'utf8');
      assert(report.trim().endsWith('OK'), log);
      if (name === 'aux') {
        assert.equal((report.match(/^Export finished: /gm) || []).length, fs.readdirSync(aux).length, log);
      }
    }
  }
}

verify();
if (process.argv.length === 4) exportSwfs(path.resolve(process.argv[2]), path.resolve(process.argv[3]));
else assert.equal(process.argv.length, 2, 'node export.cjs [ffdec.jar new-output-dir]');
