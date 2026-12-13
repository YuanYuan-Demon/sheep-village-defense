'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// Only explicitly isolated paths may bypass the planner suite. Unknown paths,
// shared engine/data/archives, submodules and CI configuration fail open to all tests.
const isAudit = p => p.startsWith('tools/flash-audit/');
const isClient = p => p.startsWith('game-client/');
const isAuditDoc = p => p.startsWith('docs/validation/flash-client/');
const isIsolated = p => p === 'README.md' || isAuditDoc(p) || isAudit(p) || isClient(p);

function selectChecks(changed, tracked, full = false) {
  const planner = full || changed.some(p => !isIsolated(p));
  return {
    planner,
    audit: tracked.some(isAudit) && (planner || changed.some(p => isAudit(p) || isAuditDoc(p))),
    client: tracked.some(isClient) && (planner || changed.some(isClient)),
  };
}

function gitPaths(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\0').filter(Boolean);
}

if (require.main === module) {
  const event = process.env.GITHUB_EVENT_NAME;
  if (!['pull_request', 'workflow_dispatch'].includes(event)) throw Error('Unexpected event: ' + event);
  const full = event === 'workflow_dispatch';
  const base = process.env.BASE_SHA;
  if (!full && !/^[0-9a-f]{40}$/i.test(base || '')) throw Error('Missing PR base SHA');
  // HEAD is the checked-out merge preview. No rename detection: both old and
  // new paths are considered, and deletions cannot hide a shared change.
  const changed = full ? [] : gitPaths(['diff', '--name-only', '-z', '--no-renames', base, 'HEAD', '--']);
  const tracked = gitPaths(['ls-files', '-z']);
  const checks = selectChecks(changed, tracked, full);
  console.log(JSON.stringify({ changed, checks }, null, 2));
  fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(checks).map(([k, v]) => k + '=' + v + '\n').join(''));
}

module.exports = { selectChecks };
