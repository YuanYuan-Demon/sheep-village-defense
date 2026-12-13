'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const modules = require('../config/modules.json');
const suites = require('../config/test-suites.json');
const { selectChecks } = require('./scope.cjs');

const isTest = p => /\.(?:test|spec)\.[cm]?[jt]s$/.test(p) && !p.startsWith('archive/') && !p.startsWith('.github/');
const match = (p, rule) => rule.endsWith('/') ? p.startsWith(rule) : p === rule;
const all = Object.keys(suites).sort();
function validateRegistry(tracked) {
  const found = new Set(tracked.filter(isTest)), registered = new Set();
  for (const [id, suite] of Object.entries(suites)) {
    if (!suite.inputs.length || suite.inputs.some(m => !Object.hasOwn(modules,m))) throw Error('Invalid suite inputs: '+id);
    for (const file of suite.tests) {
      if (registered.has(file) || !found.has(file)) throw Error('Duplicate or missing test: '+file);
      registered.add(file);
    }
  }
  for (const file of found) if (!registered.has(file)) throw Error('Unregistered test: '+file);
}
function classify(path) {
  const exact = Object.entries(suites).filter(([,s])=>s.tests.includes(path)).map(([id])=>id);
  if (exact.length) return { tests: exact, modules: [] };
  const hits = Object.entries(modules).filter(([,rules])=>rules.some(rule=>match(path,rule))).map(([id])=>id);
  if (hits.length) return { tests: [], modules: hits };
  // Only known prose paths are exempt. Layout indices and machine-readable
  // video indices are classified above, not treated as documentation.
  if (path === 'README.md' || path === 'defense-planner/README.md' || /^docs\/.*\.md$/.test(path))
    return { tests: [], modules: [] };
  return null;
}
function selectPlan(changed, tracked, { full=false, mode='shadow' }={}) {
  if (!['shadow','enforce'].includes(mode)) throw Error('Invalid impact mode');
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
    const selected = all.filter(id=>entry.tests.includes(id) || suites[id].inputs.some(m=>entry.modules.includes(m)));
    for (const id of selected) candidate.add(id);
    reasons[file] = selected;
  }
  if (forceFull) for (const id of all) candidate.add(id);
  const effective = new Set(candidate);
  // During rollout, never remove a check selected by the existing policy.
  const previous = selectChecks(changed,tracked,full);
  if (mode === 'shadow') {
    if (previous.planner) for (const id of all) if (!['audit','client'].includes(id)) effective.add(id);
    if (previous.audit) effective.add('audit');
    if (previous.client) effective.add('client');
  }
  const selected = [...effective].sort();
  const files = selected.filter(id=>suites[id].kind==='regression').flatMap(id=>suites[id].tests).sort();
  const ffmpeg = new Set(selected.filter(id=>suites[id].ffmpeg).flatMap(id=>suites[id].tests));
  const ordinary = files.filter(f=>!ffmpeg.has(f));
  const count = ordinary.length ? Math.min(ffmpeg.size?3:4, Math.ceil(ordinary.length/8)) : 0;
  const batches = Array.from({length:count},(_,i)=>({id:'node-'+(i+1),ffmpeg:false,files:[]}));
  ordinary.forEach((file,i)=>batches[i%count].files.push(file));
  if (ffmpeg.size) batches.push({id:'native-media',ffmpeg:true,files:[...ffmpeg].sort()});
  const actual = batches.flatMap(b=>b.files).sort();
  if (JSON.stringify(actual)!==JSON.stringify(files) || new Set(actual).size!==actual.length) throw Error('Regression plan coverage mismatch');
  return { mode, forceFull, changed, reasons, candidate:[...candidate].sort(), selected, previous,
    quick:selected.some(id=>!['audit','client'].includes(id)),
    data:effective.has('data'), audit:effective.has('audit'), client:effective.has('client'),
    determinism:effective.has('determinism'), build:effective.has('build'), regression:batches.length>0,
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
  if(process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Test impact plan ('+plan.mode+')\n\nCandidate: '+(plan.candidate.join(', ')||'none')+'\n\nExecuted: '+(plan.selected.join(', ')||'none')+'\n\nRegression files: '+plan.matrix.include.reduce((n,b)=>n+b.files.length,0)+'\n');
  const keys=['quick','data','audit','client','determinism','build','regression','matrix'];
  fs.appendFileSync(process.env.GITHUB_OUTPUT,keys.map(k=>k+'='+JSON.stringify(plan[k])+'\n').join(''));
}
module.exports={classify,selectPlan,validateRegistry};
