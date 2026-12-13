'use strict';

// Local metadata only. Do not copy AS, operands with arbitrary strings or assets into reports.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const manifest = require('../../archive/flash-original/manifest.json');
const raw = path.join(fs.realpathSync(process.argv[2]), 'raw');
const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const unique = xs => [...new Set(xs)].sort();
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const groups = { MainClass: 413, TDSheepMain: 33, aux: 1768 };
const classes = [];
const main = new Map();
const assets = [];
const base = 'com.kingdowin.TDSheep.';
const swfs = new Map(manifest.files.filter(f => f.path.endsWith('.swf')).map(f => [path.basename(f.path), f.path]));
function list(folder) {
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => path.relative(folder, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort();
}

for (const [group, expected] of Object.entries(groups)) {
  const dir = path.join(raw, group);
  for (const format of ['as', 'pcode', 'assets']) {
    const log = read(path.join(dir, format + '.log'));
    assert(log.trim().endsWith('OK'), group + '/' + format);
    if (format !== 'assets') assert.equal((log.match(/^Exported script /gm) || []).length, expected);
  }
  const source = list(path.join(dir, 'as'));
  const code = list(path.join(dir, 'pcode'));
  assert.equal(code.length, expected);
  assert.deepEqual(source, code.map(s => s.replace(/\.pcode$/, '.as')).sort());
  for (const file of list(path.join(dir, 'assets'))) {
    assets.push({ group, file, sha256: hash(path.join(dir, 'assets', file)) });
  }
  for (const rel of code) {
    const script = rel.replace(/\.pcode$/, '.as');
    const as = read(path.join(dir, 'as', script));
    const pc = read(path.join(dir, 'pcode', rel));
    assert(as.trim() && pc.trim() && !/decompilation (error|failed|timed out)|not decompiled/i.test(as), rel);
    const swf = swfs.get(group === 'aux' ? rel.split('/')[0] : group + '.swf');
    assert(swf, rel);
    const name = rel.split('scripts/').at(-1).replace(/\.pcode$/, '').replaceAll('/', '.');
    const declarations = [...pc.matchAll(/^\s*(?:(?:public|internal|dynamic|final) )*(?:class|interface) ([\p{L}\p{N}_$]+)/gmu)].map(m => m[1]);
    assert(declarations.length, rel);
    // Keep package imports distinct from references in AVM2 instructions.
    const imports = unique([...pc.matchAll(/^\s*import ([\p{L}\p{N}_.$]+);/gmu)].map(m => m[1]));
    const refs = unique([...pc.matchAll(/QName\(PackageNamespace\("([\p{L}\p{N}_.$]+)"\),"([\p{L}\p{N}_$]+)"\)/gu)]
      .map(m => m[1] + '.' + m[2]).filter(s => s !== name));
    classes.push({ swf, name, declarations, imports, refs });
    if (group === 'MainClass') main.set(name, { as, pc });
  }
}

const services = require('./services.cjs')(main);
const moduleOf = name => name.startsWith(base) ? name.slice(base.length).split('.')[0] : 'external';
const modules = {};
const names = new Set(main.keys());
for (const item of classes.filter(c => c.swf === 'MainClass.swf')) {
  const key = moduleOf(item.name);
  const row = modules[key] ??= { scripts: 0, edges: {} };
  row.scripts++;
  for (const ref of item.refs.filter(r => names.has(r))) {
    const target = moduleOf(ref);
    row.edges[target] = (row.edges[target] || 0) + 1;
  }
}
const summary = {
  scripts: classes.length, swfsWithScripts: new Set(classes.map(c => c.swf)).size,
  declarations: classes.reduce((n, c) => n + c.declarations.length, 0),
  distinctScriptNames: new Set(classes.map(c => c.name)).size, assets: assets.length,
  services: services.length, withCalls: services.filter(s => s.calls.length).length,
  calls: services.flatMap(s => s.calls).length, modules
};
for (const [key, report] of Object.entries({ classes, assets, services, summary })) {
  fs.writeFileSync(path.join(raw, '..', key + '.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(summary);
