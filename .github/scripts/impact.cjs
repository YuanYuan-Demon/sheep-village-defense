'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const modules = require('../config/modules.json');
const suites = require('../config/test-suites.json');
const { selectChecks } = require('./scope.cjs');

const isTest = p => /\.(?:test|spec)\.[cm]?[jt]s$/.test(p) && !p.startsWith('archive/') && !p.startsWith('.github/');
const match = (p, rule) => rule.endsWith('/') ? p.startsWith(rule) : p === rule;
const all = Object.keys(suites).sort();

function validateRegistry(tracked, registry=suites, moduleRules=modules) {
  const found = new Set(tracked.filter(isTest)), registered = new Set();
  const jobKinds=['data','audit','client','determinism','build'];
  for (const [id, rules] of Object.entries(moduleRules)) {
    if (!Array.isArray(rules) || !rules.length || rules.some(rule=>typeof rule!=='string'||!rule.length) ||
        new Set(rules).size!==rules.length) throw Error('Invalid module rules: '+id);
  }
  for (const id of jobKinds) if (registry[id]?.kind!==id) throw Error('Missing or invalid job suite: '+id);
  for (const [id, suite] of Object.entries(registry)) {
    if (suite.kind!=='regression' && (!jobKinds.includes(id)||suite.kind!==id)) throw Error('Invalid suite kind: '+id);
    if (typeof suite.stagedTestOnly!=='boolean' ||
        (suite.stagedTestOnly && !['regression','data'].includes(suite.kind))) throw Error('Invalid staged policy: '+id);
    if (!Array.isArray(suite.inputs)||!suite.inputs.length||new Set(suite.inputs).size!==suite.inputs.length||
        suite.inputs.some(m=>!Object.hasOwn(moduleRules,m))) throw Error('Invalid suite inputs: '+id);
    if (!Array.isArray(suite.tests) || (['determinism','build'].includes(suite.kind)?suite.tests.length!==0:!suite.tests.length) ||
        (suite.kind==='regression'?typeof suite.ffmpeg!=='boolean':Object.hasOwn(suite,'ffmpeg')))
      throw Error('Invalid suite test configuration: '+id);
    for (const file of suite.tests) {
      if (registered.has(file) || !found.has(file)) throw Error('Duplicate or missing test: '+file);
      registered.add(file);
    }
  }
  for (const file of found) if (!registered.has(file)) throw Error('Unregistered test: '+file);
}

function classify(path) {
  const exact = Object.entries(suites).filter(([,s])=>s.tests.includes(path)).map(([id])=>id);
  if (exact.length) return { tests: exact, modules: [], suites: [] };

  // Stylesheets affect embedded game artwork as well as the production
  // bundle. Keep the focused artwork regression suite alongside the build.
  if (/^defense-planner\/web\/.+\.css$/i.test(path))
    return { tests: [], modules: ['webAssets'], suites: ['build'] };

  const hits = Object.entries(modules).filter(([,rules])=>rules.some(rule=>match(path,rule))).map(([id])=>id);
  if (hits.length) return { tests: [], modules: hits, suites: [] };

  // Only known prose files are exempt. Machine-readable validation inputs
  // and Flash evidence paths are classified by their module rules above.
  if (path === 'README.md' || path === 'defense-planner/README.md' || /^docs\/.*\.md$/.test(path))
    return { tests: [], modules: [], suites: [] };
  return null;
}

function isLowRiskPath(path) {
  if (path === 'README.md' || path === 'defense-planner/README.md') return true;
  if (/^docs\/(?!validation\/).*\.md$/i.test(path)) return true;
  if (/^defense-planner\/web\/.+\.css$/i.test(path)) return true;
  // A suite must explicitly opt in via the validated registry. Production
  // changes and all other tests retain the conservative shadow path.
  return Object.values(suites).some(suite=>suite.stagedTestOnly===true && suite.tests.includes(path));
}

function selectPlan(changed, tracked, { full=false, mode='shadow' }={}) {
  if (!['shadow','staged','enforce'].includes(mode)) throw Error('Invalid impact mode');
  validateRegistry(tracked);
  const candidate = new Set(), reasons = {};
  let forceFull = full;
  for (const file of changed) {
    const entry = classify(file);
    if (!entry || entry.modules.includes('ci')) {
      forceFull = true;
      reasons[file] = ['all (unknown or CI infrastructure)'];
      continue;
    }
    const selected = all.filter(id =>
      entry.tests.includes(id) || entry.suites.includes(id) ||
      suites[id].inputs.some(m=>entry.modules.includes(m))
    );
    for (const id of selected) candidate.add(id);
    reasons[file] = selected;
  }
  if (forceFull) for (const id of all) candidate.add(id);

  const previous = selectChecks(changed,tracked,full);
  const shadow = new Set(candidate);
  if (previous.planner) for (const id of all) if (!['audit','client'].includes(id)) shadow.add(id);
  if (previous.audit) shadow.add('audit');
  if (previous.client) shadow.add('client');
  const shadowSelected = [...shadow].sort();

  const stagedApplied = mode === 'staged' && !forceFull && changed.length > 0 &&
    changed.every(isLowRiskPath);
  let selected;
  if (mode === 'shadow') selected = shadowSelected;
  else if (mode === 'staged') selected = stagedApplied ? [...candidate].sort() : shadowSelected;
  else selected = [...candidate].sort();

  const strategy = mode === 'staged'
    ? (stagedApplied ? 'staged-low-risk' : 'shadow-fallback')
    : mode;
  const files = selected.filter(id=>suites[id].kind==='regression').flatMap(id=>suites[id].tests).sort();
  const ffmpeg = new Set(selected.filter(id=>suites[id].ffmpeg).flatMap(id=>suites[id].tests));
  const ordinary = files.filter(f=>!ffmpeg.has(f));
  const count = ordinary.length ? Math.min(ffmpeg.size?3:4, Math.ceil(ordinary.length/8)) : 0;
  const batches = Array.from({length:count},(_,i)=>({id:'node-'+(i+1),ffmpeg:false,files:[]}));
  ordinary.forEach((file,i)=>batches[i%count].files.push(file));
  if (ffmpeg.size) batches.push({id:'native-media',ffmpeg:true,files:[...ffmpeg].sort()});
  const actual = batches.flatMap(b=>b.files).sort();
  if (JSON.stringify(actual)!==JSON.stringify(files) || new Set(actual).size!==actual.length) throw Error('Regression plan coverage mismatch');

  const regressionCount = ids => ids.filter(id=>suites[id].kind==='regression')
    .reduce((n,id)=>n+suites[id].tests.length,0);
  return {
    mode, strategy, stagedApplied, forceFull, changed, reasons,
    candidate:[...candidate].sort(), shadowSelected, selected, previous,
    candidateRegressionCount:regressionCount([...candidate]),
    shadowRegressionCount:regressionCount(shadowSelected),
    selectedRegressionCount:regressionCount(selected),
    quick:selected.some(id=>!['audit','client'].includes(id)),
    data:selected.includes('data'), audit:selected.includes('audit'),
    client:selected.includes('client'), determinism:selected.includes('determinism'),
    build:selected.includes('build'), regression:batches.length>0,
    matrix:{include:batches.length?batches:[{id:'none',ffmpeg:false,files:[]}]}
  };
}

function gitPaths(args) {
  return execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024}).split('\0').filter(Boolean);
}

if(require.main===module) {
  const event=process.env.GITHUB_EVENT_NAME, base=process.env.BASE_SHA;
  if (!['pull_request','workflow_dispatch'].includes(event)) throw Error('Unexpected event: '+event);
  const full=event==='workflow_dispatch';
  if (!full && !/^[0-9a-f]{40}$/i.test(base||'')) throw Error('Missing PR base SHA');
  const changed=full?[]:gitPaths(['diff','--name-only','-z','--no-renames',base,'HEAD','--']);
  const plan=selectPlan(changed,gitPaths(['ls-files','-z']),{full,mode:process.env.CI_IMPACT_MODE||'shadow'});
  console.log(JSON.stringify(plan,null,2));
  if(process.env.GITHUB_STEP_SUMMARY) {
    const list=ids=>ids.length?ids.join(', '):'none';
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '### Test impact plan ('+plan.mode+')\n\n' +
      '- Strategy: '+plan.strategy+'\n' +
      '- Candidate: '+list(plan.candidate)+' ('+plan.candidateRegressionCount+' regression files)\n' +
      '- Shadow reference: '+list(plan.shadowSelected)+' ('+plan.shadowRegressionCount+' regression files)\n' +
      '- Actually selected: '+list(plan.selected)+' ('+plan.selectedRegressionCount+' regression files)\n');
  }
  const keys=['quick','data','audit','client','determinism','build','regression','matrix'];
  fs.appendFileSync(process.env.GITHUB_OUTPUT,keys.map(k=>k+'='+JSON.stringify(plan[k])+'\n').join(''));
}
module.exports={classify,isLowRiskPath,selectPlan,validateRegistry};
