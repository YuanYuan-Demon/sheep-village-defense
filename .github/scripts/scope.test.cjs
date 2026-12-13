'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectChecks } = require('./scope.cjs');
const both = ['tools/flash-audit/export.cjs', 'game-client/package.json'];
const check = (changed, expected, tracked = both, full = false) =>
  assert.deepEqual(selectChecks(changed, tracked, full), expected);

test('isolated audit changes and related documentation skip planner and client', () => {
  check(['tools/flash-audit/export.cjs', 'docs/validation/flash-client/plan.md', 'README.md'],
    { planner: false, audit: true, client: false });
});
test('isolated client changes skip planner and audit', () => {
  check(['game-client/src/main.ts'], { planner: false, audit: false, client: true });
});
test('both isolated components run both suites', () => {
  check(both, { planner: false, audit: true, client: true });
});
test('shared, unknown, CI, archive, submodule and planner changes conservatively run all present suites', () => {
  for (const path of ['defense-planner/src/battle.js', 'data/config.json', 'archive/flash-original/main.swf',
    'tdsheepvillage-view', '.github/workflows/ci.yml', '.github/scripts/scope.cjs', '.gitattributes',
    'docs/validation/video-index.jsonl', 'new-component/file.js']) {
    check([path, 'tools/flash-audit/export.cjs'], { planner: true, audit: true, client: true });
  }
});
test('root readme alone and empty diff only need the aggregate gate', () => {
  for (const paths of [['README.md'], []]) check(paths, { planner: false, audit: false, client: false });
});
test('manual runs all existing suites, missing components are not invoked', () => {
  check([], { planner: true, audit: true, client: true }, both, true);
  check([], { planner: true, audit: true, client: false }, [both[0]], true);
});
test('removing or renaming from shared paths still selects full checks', () => {
  check(['defense-planner/deleted.cjs', 'tools/flash-audit/new.cjs'], { planner: true, audit: true, client: true });
});
test('partial component deletion keeps checks selected; complete removal has no suite to run', () => {
  check(['game-client/package.json'], { planner: false, audit: false, client: true }, ['game-client/src/main.ts']);
  check(['game-client/package.json'], { planner: false, audit: false, client: false }, []);
});
