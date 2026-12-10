'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Each invocation has its own directory. Flush complete records immediately,
// preserving earlier results if a later case throws or the process is stopped.
function createOutput(root, { strategy, mode, seed }) {
  fs.mkdirSync(root, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = fs.mkdtempSync(path.join(root, stamp + '-' + strategy + '-' + mode + '-seed' + seed + '-'));
  const layouts = path.join(dir, 'layouts');
  fs.mkdirSync(layouts);
  const report = path.join(dir, 'benchmark.jsonl');
  function append(record) { fs.appendFileSync(report, JSON.stringify(record) + '\n', 'utf8'); }
  function saveLayout(name, repetition, layout) {
    if (!/^[a-z0-9-]+$/.test(name) || !Number.isSafeInteger(repetition) || repetition < 1)
      throw new Error('Invalid benchmark layout filename');
    const relative = 'layouts/' + name + '-run-' + repetition + '.json';
    const filename = path.join(dir, relative);
    // Write then rename; a partial export never appears under the final name.
    fs.writeFileSync(filename + '.tmp', JSON.stringify(layout, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(filename + '.tmp', filename);
    return relative;
  }
  return { dir, report, append, saveLayout };
}
module.exports = { createOutput };
