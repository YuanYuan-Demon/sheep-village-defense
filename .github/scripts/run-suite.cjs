'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');

// The execution boundary recognizes runner environments, not business suites.
// Scope remains authoritative for the selected regression batch during migration.
function buildExecutionPlan(target, rawBatch, tracked, repositoryRoot = root) {
  if (!['regression','data','audit','client-unit'].includes(target)) throw Error('Unknown suite target');
  const groups = discoverTests(tracked);
  const allowed = groups[target === 'client-unit' ? 'client' : target];
  const files = target === 'regression' ? JSON.parse(rawBatch ?? 'null') : allowed;
  const allowedSet = new Set(allowed);
  if (!Array.isArray(files) || !files.length || new Set(files).size !== files.length ||
      files.some(file => typeof file !== 'string' || !allowedSet.has(file))) throw Error('Invalid test batch');
  const cwd = path.join(repositoryRoot, target === 'client-unit' ? 'game-client' :
    target === 'regression' ? 'defense-planner/tests' : '.');
  const args = ['--test','--test-concurrency=2',...files.map(file => path.join(repositoryRoot,file))];
  return { files, cwd, args };
}

function main() {
  const target = process.argv[2] || 'regression';
  const { files, cwd, args } = buildExecutionPlan(target, process.env.CI_TEST_FILES, gitPaths(['ls-files','-z']));
  console.log('Running', JSON.stringify(files));
  const result = spawnSync(process.execPath,args,{cwd,stdio:'inherit',env:process.env});
  if (result.error) throw result.error;
  process.exitCode = result.status === 0 ? 0 : 1;
}

if (require.main === module) main();
module.exports = { buildExecutionPlan };
