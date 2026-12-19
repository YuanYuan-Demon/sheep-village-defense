'use strict';
// Audit only: compare the *static* candidate with independent observations.
// Feeding those observations into the graph first would hide missed edges.
const fs = require('node:fs');
const path = require('node:path');
const { discoverTests, gitPaths } = require('./test-discovery.cjs');
const { loadGraph, selectPlan } = require('./automatic-impact.cjs');
const { readNodeEvidence } = require('./runtime-node-evidence.cjs');
const { readEvidence } = require('./runtime-evidence.cjs');

function sourceShadow(tracked, graph, evidence, scopeEvidence) {
  const groups = discoverTests(tracked);
  const tests = new Set(Object.values(groups).flat());
  const roots = groups.regression;
  if (!roots.length || roots.some(file => evidence.get(file)?.group !== 'regression' ||
      !Array.isArray(scopeEvidence?.get(file)?.unknown)))
    throw Error('Missing planner root evidence');
  const sources = tracked.filter(file => !tests.has(file) && !file.endsWith('.d.ts') &&
    /^defense-planner\/(?:src|scripts|web)\/.+\.ts$/.test(file)).sort();
  if (!sources.length) throw Error('No planner sources to audit');
  const closures = new Map(roots.map(file => [file, graph.closure(file)]));
  const cached = { closure: file => closures.get(file) ?? graph.closure(file) };
  const runtimeUnknown = roots.filter(file => evidence.get(file).unknown.length);
  // The audit projection adds untracked paths as unknowns. Only the original
  // four-shard projection supplies unknowns to formal Scope.
  const scopeRuntimeUnknown = roots.filter(file => scopeEvidence.get(file).unknown.length);
  const scenarios = sources.map(source => {
    const plan = selectPlan([source], tracked, cached);
    if (plan.fallback !== 'production-or-mixed-input' || plan.selectedRegressionCount !== roots.length ||
        !plan.quick || !plan.determinism || !plan.build || !plan.data || !plan.client || !plan.audit)
      throw Error('Production fallback was not preserved: ' + source);
    const candidate = new Set(plan.candidate);
    const observed = roots.filter(file => {
      const row = evidence.get(file);
      return row.observed.includes(source) || row.directories.some(dir => source === dir || source.startsWith(dir + '/'));
    });
    const outsideStatic = observed.filter(file => !closures.get(file).dependencies.has(source));
    const outsideCandidate = observed.filter(file => !candidate.has(file));
    const auditUnprotected = outsideCandidate.filter(file => !runtimeUnknown.includes(file));
    const unprotected = outsideCandidate.filter(file => !scopeRuntimeUnknown.includes(file));
    return { source, affected: plan.affected.filter(file => closures.has(file)),
      candidateCount: plan.candidateRegressionCount, selectedCount: plan.selectedRegressionCount,
      observed, outsideStatic, outsideCandidate, auditUnprotected, unprotected };
  });
  const count = key => scenarios.filter(row => row[key].length).length;
  return { summary: { sources: sources.length, regressionRoots: roots.length,
    withoutObservation: sources.length - count('observed'), outsideStatic: count('outsideStatic'),
    outsideCandidate: count('outsideCandidate'), auditUnprotected: count('auditUnprotected'),
    unprotected: count('unprotected') }, runtimeUnknown, scopeRuntimeUnknown, scenarios };
}

async function main() {
  const [directory, output] = process.argv.slice(2);
  if (![directory, output].every(value => value && path.isAbsolute(value))) throw Error('Expected absolute paths');
  const base = gitPaths(['rev-parse', 'HEAD'])[0].trim(), tracked = gitPaths(['ls-files', '-z']);
  const { evidence } = readNodeEvidence(directory, { base, tracked });
  const scopeEvidence = readEvidence(directory, { base, tracked });
  const result = sourceShadow(tracked, await loadGraph(tracked), evidence, scopeEvidence);
  const report = { schema: 1, kind: 'planner-source-shadow-only', commit: base, node: process.version, ...result };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ sourceShadow: result.summary }));
  if (result.summary.unprotected) console.warn('::warning::Observed production dependencies outside shadow coverage; retain full fallback');
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { sourceShadow };
