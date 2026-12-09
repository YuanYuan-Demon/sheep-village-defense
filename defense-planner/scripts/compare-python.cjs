'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const result = spawnSync(process.execPath, ['--test', path.join(__dirname, '../tests/solver-alns.test.cjs')], {
  stdio: 'inherit', env: { ...process.env, SHEEP_COMPARE_PYTHON: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
