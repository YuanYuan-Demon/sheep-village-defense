'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { sourceShadow } = require('./runtime-source-shadow.cjs');

const source = 'defense-planner/src/board.ts', unused = 'defense-planner/web/unused.ts';
const roots = ['direct','directory','static-unknown','runtime-unknown','unrelated'].map(name =>
  `defense-planner/tests/${name}.test.cjs`);
const extraTest = 'defense-planner/tests/check.test.ts';
const tracked = [source, unused, ...roots, extraTest, 'defense-planner/src/types.d.ts'];
const graph = { closure(file) {
  return { dependencies: new Set(file === roots[0] ? [file, source] : [file]),
    unknown: new Set(file === roots[2] ? ['file-io'] : []), media: false };
} };
const observations = () => new Map([...roots, extraTest].map(file => [file, {
  group: 'regression', observed: [roots[0], roots[2], roots[3]].includes(file) ? [file, source] : [file],
  directories: file === roots[1] ? ['defense-planner/src'] : [],
  unknown: file === roots[3] ? ['opaque-execution-boundary:worker_threads'] : []
}]));

test('source shadow distinguishes a missing edge, static uncertainty and runtime-only protection', () => {
  const evidence = observations(), before = structuredClone(evidence);
  const { scenarios, summary } = sourceShadow(tracked, graph, evidence, observations());
  assert.deepEqual(evidence, before);
  assert.deepEqual(summary, { sources: 2, regressionRoots: 6, withoutObservation: 1,
    outsideStatic: 1, outsideCandidate: 1, auditUnprotected: 1, unprotected: 1 });
  const row = scenarios.find(item => item.source === source);
  assert.deepEqual(row.affected, [roots[0]]);
  assert.deepEqual(row.outsideStatic, roots.slice(1,4).sort());
  assert.deepEqual(row.outsideCandidate, [roots[1], roots[3]]);
  assert.deepEqual(row.unprotected, [roots[1]]);
  assert.equal(row.candidateCount, 2);
  assert.ok(scenarios.every(item => item.selectedCount === 6));
});

test('a missing root or malformed graph cannot produce a clean comparison', () => {
  const evidence = observations();
  evidence.delete(roots[0]);
  assert.throws(() => sourceShadow(tracked, graph, evidence, observations()), /Missing planner root/);
  assert.throws(() => sourceShadow(tracked, { closure: () => ({}) }, observations(), observations()), /fallback/);
});

test('audit-only untracked observations do not count as formal Scope protection', () => {
  const audit = observations(), scope = observations();
  audit.get(roots[1]).unknown.push('untracked-observed:cache.json');
  audit.get(roots[3]).unknown.push('untracked-observed:extra.json');
  const report = sourceShadow(tracked, graph, audit, scope);
  const row = report.scenarios.find(item => item.source === source);
  assert.deepEqual(report.runtimeUnknown, [roots[1], roots[3]]);
  assert.deepEqual(report.scopeRuntimeUnknown, [roots[3]]);
  assert.deepEqual(row.auditUnprotected, []);
  assert.deepEqual(row.unprotected, [roots[1]]);
  assert.equal(report.summary.auditUnprotected, 0);
  assert.equal(report.summary.unprotected, 1);
  scope.delete(roots[1]);
  assert.throws(() => sourceShadow(tracked, graph, audit, scope), /Missing planner root/);
});
