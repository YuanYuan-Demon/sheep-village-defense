'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');
const groups = discoverTests(gitPaths(['ls-files','-z']));
const target = process.argv[2] || 'regression';
if (!['regression','data','audit','client-unit'].includes(target)) throw Error('Unknown suite target');
const allowed = groups[target === 'client-unit' ? 'client' : target];
const files = target === 'regression' ? JSON.parse(process.env.CI_TEST_FILES || 'null') : allowed;
if (!Array.isArray(files) || !files.length || new Set(files).size !== files.length ||
    files.some(file => !allowed.includes(file))) throw Error('Invalid test batch');
const cwd = path.join(root, target === 'client-unit' ? 'game-client' : target === 'regression' ? 'defense-planner/tests' : '.');
const args = ['--test','--test-concurrency=2', ...files.map(file => path.join(root,file))];
console.log('Running', JSON.stringify(files));
const result = spawnSync(process.execPath, args, { cwd, stdio:'inherit', env:process.env });
if (result.error) throw result.error;
process.exitCode = result.status === 0 ? 0 : 1;
