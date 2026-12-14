'use strict';
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const prefixes = {
  regression: 'defense-planner/tests/',
  data: 'data/tests/',
  audit: 'tools/flash-audit/',
  client: 'game-client/tools/'
};
const isTest = file => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) &&
  !file.startsWith('archive/') && !file.startsWith('.github/');

function discoverTests(tracked) {
  const groups = Object.fromEntries(Object.keys(prefixes).map(kind => [kind, []]));
  for (const file of new Set(tracked)) {
    if (!isTest(file)) continue;
    const kind = Object.keys(prefixes).find(k => file.startsWith(prefixes[k]));
    if (!kind || /[jt]sx$/.test(file)) throw Error('Unsupported test entry: ' + file);
    groups[kind].push(file);
  }
  for (const files of Object.values(groups)) files.sort();
  return groups;
}

function gitPaths(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\0').filter(Boolean);
}

module.exports = { discoverTests, gitPaths, isTest, root };
