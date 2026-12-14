'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { analyzeGraph, analyzable } = require('./dependency-graph.cjs');
const { cruiseTracked } = require('./cruise-adapter.cjs');
const { discoverTests, gitPaths, root } = require('./test-discovery.cjs');
const { selectChecks } = require('./scope.cjs');

const jobs = ['quick','data','audit','client','determinism','build'];
const prose = file => file === 'README.md' || file === 'defense-planner/README.md' ||
  /^docs\/(?!validation\/).*\.md$/i.test(file);
const css = file => /^defense-planner\/web\/.+\.css$/i.test(file);
const shared = file => /^(?:\.github\/|archive\/|data\/|defense-planner\/(?:src|layouts)\/|docs\/validation\/)/.test(file) ||
  file === 'tdsheepvillage-view' || /(?:^|\/)(?:package(?:-lock)?\.json|\.npmrc|\.gitattributes|\.gitmodules|\.gitignore|tsconfig[^/]*\.json)$/.test(file);
const known = file => /^(?:defense-planner\/(?:scripts|web|server)\/|tools\/flash-audit\/|game-client\/)/.test(file);
const core = file => /^defense-planner\/src\/(?:simulation\/battle\.js|evaluation\/stability\.js)$/.test(file);
const sorted = values => [...new Set(values)].sort();

function batches(files, info) {
  const native = files.filter(f => info.get(f).media);
  const ordinary = files.filter(f => !info.get(f).media);
  const count = ordinary.length ? Math.min(native.length ? 3 : 4, Math.ceil(ordinary.length / 8)) : 0;
  const result = Array.from({ length: count }, (_, i) => ({ id: 'node-' + (i + 1), ffmpeg: false, files: [] }));
  ordinary.forEach((file, i) => {
    const batch = result[i % count];
    batch.files.push(file);
    // If the graph cannot prove media is unnecessary, check availability too.
    batch.ffmpeg ||= info.get(file).unknown.size > 0;
  });
  if (native.length) result.push({ id: 'native-media', ffmpeg: true, files: native });
  if (JSON.stringify(sorted(result.flatMap(b => b.files))) !== JSON.stringify(sorted(files)) ||
      result.flatMap(b => b.files).length !== files.length) throw Error('Regression plan coverage mismatch');
  return { include: result.length ? result : [{ id: 'none', ffmpeg: false, files: [] }] };
}

function selectPlan(changed, tracked, graph, { full = false, mode = 'auto' } = {}) {
  if (!['auto','shadow'].includes(mode)) throw Error('Invalid impact mode');
  const groups = discoverTests(tracked), kind = new Map();
  for (const [id, files] of Object.entries(groups)) for (const file of files) kind.set(file, id);
  const all = sorted(kind.keys()), changedSet = new Set(changed), trackedSet = new Set(tracked);
  const info = new Map(all.map(file => [file, graph.closure(file)]));
  const affected = all.filter(file => [...changedSet].some(c => info.get(file).dependencies.has(c)));
  const uncertain = all.filter(file => info.get(file).unknown.size);
  const candidate = sorted([...affected, ...uncertain]);
  const previous = selectChecks(changed, tracked, full);
  const baseline = new Set(all.filter(file => previous.planner ||
    (kind.get(file) === 'audit' && previous.audit) || (kind.get(file) === 'client' && previous.client)));
  const shadowTests = sorted([...baseline, ...affected, ...uncertain]);
  const testOnly = changed.length > 0 && changed.every(file => kind.has(file));
  const coreTest = testOnly && changed.some(file => [...info.get(file).dependencies].some(core));
  const docOnly = changed.length > 0 && changed.every(prose) && affected.length === 0;
  const cssOnly = changed.length > 0 && changed.every(css);
  let strategy = 'graph-auto', fallback = null, selected = candidate;
  let forceAllJobs = false;
  if (full) fallback = 'manual-full';
  else if (changed.some(file => !trackedSet.has(file))) fallback = 'deleted-or-renamed-path';
  else if (!testOnly && changed.some(file => shared(file))) fallback = 'shared-or-infrastructure-input';
  else if (coreTest) fallback = 'core-battle-test';
  else if (!testOnly && !docOnly && !cssOnly &&
    (changed.some(file => kind.has(file)) || changed.some(file => !known(file)))) fallback = 'mixed-or-unknown-input';
  else if (!testOnly && !docOnly && changed.length && changed.some(file =>
    !affected.some(test => info.get(test).dependencies.has(file)))) fallback = 'unproven-input';
  if (fallback) {
    selected = all; strategy = 'full-fallback'; forceAllJobs = true;
  } else if (!changed.length || docOnly) {
    selected = []; strategy = 'prose-or-empty';
  } else if (mode === 'shadow') {
    selected = shadowTests; strategy = 'shadow';
  } else if (testOnly) {
    strategy = 'graph-test';
  } else {
    strategy = 'graph-source';
  }

  const selectedSet = new Set(selected);
  const checks = Object.fromEntries(jobs.map(job => [job, false]));
  if (forceAllJobs) for (const job of jobs) checks[job] = true;
  else if (strategy !== 'prose-or-empty') {
    if (!testOnly && !cssOnly && previous.planner) {
      // Non-test planner inputs may affect the non-Node workflow checks.
      // Keep those independent jobs conservative; the graph narrows regression files.
      for (const job of jobs) checks[job] = true;
    }
    if (mode === 'shadow' && previous.planner) for (const job of jobs) checks[job] = true;
    checks.build ||= cssOnly;
    checks.audit ||= previous.audit && !testOnly && !cssOnly;
    checks.client ||= previous.client && !testOnly && !cssOnly;
    for (const job of ['data','audit','client']) checks[job] ||= groups[job].some(f => selectedSet.has(f));
    // These jobs run their entire discovered test group and additional native checks.
    for (const job of ['data','audit','client']) if (checks[job]) for (const file of groups[job]) selectedSet.add(file);
    checks.quick ||= checks.data || checks.build || checks.determinism || groups.regression.some(f => selectedSet.has(f));
  }
  selected = sorted(selectedSet);
  const regressionFiles = groups.regression.filter(file => selectedSet.has(file));
  const count = files => files.filter(file => kind.get(file) === 'regression').length;
  return {
    mode, strategy, fallback, changed,
    candidate, affected, uncertain,
    uncertainty: Object.fromEntries(uncertain.map(file => [file, sorted(info.get(file).unknown)])),
    shadowTests, selected,
    candidateRegressionCount: count(candidate),
    shadowRegressionCount: count(shadowTests),
    selectedRegressionCount: regressionFiles.length,
    ...checks, regression: regressionFiles.length > 0, matrix: batches(regressionFiles, info)
  };
}

async function main() {
  const event = process.env.GITHUB_EVENT_NAME, base = process.env.BASE_SHA;
  if (!['pull_request','workflow_dispatch'].includes(event)) throw Error('Unexpected event: ' + event);
  const full = event === 'workflow_dispatch';
  if (!full && !/^[0-9a-f]{40}$/i.test(base || '')) throw Error('Missing PR base SHA');
  const tracked = gitPaths(['ls-files','-z']);
  const changed = full ? [] : gitPaths(['diff','--name-only','-z','--no-renames',base,'HEAD','--']);
  const read = file => {
    const absolute = path.join(root, file);
    if (!fs.lstatSync(absolute).isFile()) throw Error('Cannot analyze non-regular source: ' + file);
    return fs.readFileSync(absolute, 'utf8');
  };
  const entries = tracked.filter(file=>analyzable(file)&&/\.[cm]?[jt]sx?$/.test(file));
  const start=process.hrtime.bigint();
  const cruiseModules=await cruiseTracked(tracked,root,entries);
  const graph = analyzeGraph(tracked, read, {cruiseModules});
  const legacy = analyzeGraph(tracked,read,{legacy:true});
  const roots=discoverTests(tracked).regression;
  const comparison={
    regressionRoots:roots.length,
    legacyUncertain:roots.filter(file=>legacy.closure(file).unknown.size).length,
    libraryUncertain:roots.filter(file=>graph.closure(file).unknown.size).length,
    cruiseEntries:entries.length,
    cruiseMissing:entries.filter(file=>cruiseModules.get(file).unknown.has('cruise-missing-entry')),
    analysisMs:Number(process.hrtime.bigint()-start)/1e6,
    perReason:{}
  };
  for (const file of roots) for (const reason of new Set([...graph.closure(file).unknown].map(x=>x.split(': ')[1]?.split(':')[0])))
    comparison.perReason[reason]=(comparison.perReason[reason]||0)+1;
  console.log('Dependency comparison '+JSON.stringify(comparison));
  const plan = selectPlan(changed, tracked, graph, { full, mode: process.env.CI_IMPACT_MODE || 'shadow' });
  console.log(JSON.stringify(plan, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Automatic dependency analysis\n\n' +
    '- Strategy: ' + plan.strategy + (plan.fallback ? ' (' + plan.fallback + ')' : '') + '\n' +
    '- Static affected roots: ' + plan.affected.length + '\n' +
    '- Uncertain roots conservatively included: ' + plan.uncertain.length + '\n' +
    '- Candidate / shadow / selected regression files: ' + plan.candidateRegressionCount +
      ' / ' + plan.shadowRegressionCount + ' / ' + plan.selectedRegressionCount + '\n' +
    '- Selected test files:\n' + plan.selected.map(file => '  - ' + file).join('\n') + '\n');
  const keys = [...jobs,'regression','matrix'];
  fs.appendFileSync(process.env.GITHUB_OUTPUT, keys.map(k => k + '=' + JSON.stringify(plan[k]) + '\n').join(''));
}
if (require.main === module) main().catch(error=>{ console.error(error); process.exitCode=1; });
module.exports = { selectPlan, batches };
