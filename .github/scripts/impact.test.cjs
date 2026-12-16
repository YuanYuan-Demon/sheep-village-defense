'use strict';
const fs=require('node:fs'), path=require('node:path');
const test=require('node:test'), assert=require('node:assert/strict');
const {selectPlan,validateRegistry}=require('./impact.cjs');
const suites=require('../config/test-suites.json');
const modules=require('../config/modules.json');
const tracked=Object.values(suites).flatMap(s=>s.tests).concat(['game-client/package.json','tools/flash-audit/export.cjs']);
const plan=(files,mode='enforce',full=false)=>selectPlan(files,tracked,{mode,full});
test('every registered file is covered exactly once in a full plan',()=>{
  const p=plan([], 'enforce', true);
  const expected=Object.values(suites).filter(s=>s.kind==='regression').flatMap(s=>s.tests).sort();
  assert.deepEqual(p.matrix.include.flatMap(b=>b.files).sort(),expected);
  assert.deepEqual(p.selected,p.shadowSelected);
  assert.equal(p.selected.length,Object.keys(suites).length);
  assert.equal(p.matrix.include.length,4);
  assert.equal(p.matrix.include.filter(b=>b.ffmpeg).length,1);
});
test('CSS, standalone video and client changes exclude unrelated suites',()=>{
  assert.deepEqual(plan(['defense-planner/web/style.css']).selected,['assets','build']);
  assert.deepEqual(plan(['defense-planner/scripts/video-collector.ts']).selected,['frames','video']);
  assert.deepEqual(plan(['game-client/src/style.css']).selected,['client']);
  assert.equal(plan(['game-client/src/style.css']).regression,false);
  assert.deepEqual(plan(['docs/寻路规则_完整版.md']).selected,[]);
});
test('web app entry and document changes select embedded artwork checks',()=>{
  const p=plan(['defense-planner/web/app.ts']);
  for(const id of ['app','assets','build']) assert.ok(p.selected.includes(id),id);
  assert.ok(suites.app.tests.includes('defense-planner/tests/gem-budget.test.cjs'));
  assert.ok(!suites.optimizer.tests.includes('defense-planner/tests/gem-budget.test.cjs'));
  const html=plan(['defense-planner/web/index.html']);
  assert.deepEqual(html.selected,['app','assets','build']);
});
test('shared battle engine and runtime data select downstream consumers',()=>{
  const p=plan(['defense-planner/src/simulation/battle.ts']);
  for(const id of ['simulation','optimizer','app','calibration','benchmark','client','determinism','build']) assert.ok(p.selected.includes(id),id);
  for(const id of ['data','audit','evidence','video','frames']) assert.ok(!p.selected.includes(id),id);
  assert.ok(plan(['defense-planner/src/data/data.js']).selected.includes('frames'));
});
test('optimizer remains a conservative determinism dependency until decoupled',()=>{
  const p=plan(['defense-planner/src/optimizer/solver-alns.ts']);
  assert.ok(p.determinism); assert.ok(p.selected.includes('optimizer')); assert.ok(!p.client);
});
test('mixed changes union, test-only changes, media setup and index routing',()=>{
  assert.deepEqual(plan(['game-client/src/main.ts','defense-planner/scripts/video-collector.ts']).selected,['client','frames','video']);
  const p=plan(['defense-planner/tests/frame-extractor.test.cjs']);
  assert.deepEqual(p.selected,['frames']);
  assert.equal(p.matrix.include[0].ffmpeg,true);
  assert.deepEqual(plan(['docs/validation/video-index.jsonl']).selected,['frames','video']);
});
test('unknown, CI, deleted shared path and rename old path fail safe',()=>{
  for(const file of ['new-component/a.js','.github/workflows/ci.yml','.gitattributes'])
    assert.equal(plan([file]).selected.length,Object.keys(suites).length);
  assert.ok(plan(['defense-planner/src/simulation/deleted.js','game-client/new.ts']).determinism);
});
test('shadow preserves every legacy check and logs candidate separately',()=>{
  const p=plan(['defense-planner/web/style.css'],'shadow');
  assert.deepEqual(p.candidate,['assets','build']);
  assert.equal(p.selected.length,Object.keys(suites).length);
  assert.deepEqual(p.selected,p.shadowSelected);
  assert.deepEqual(plan(['game-client/src/style.css'],'shadow').selected,['client']);
});
test('unregistered and removed tests block planning',()=>{
  assert.throws(()=>validateRegistry([...tracked,'defense-planner/tests/new.test.cjs']),/Unregistered/);
  assert.throws(()=>validateRegistry(tracked.slice(1)),/missing test/);
});

test('scope checkout fetches full history so stale PR base SHAs remain available',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../workflows/ci.yml'),'utf8');
  const scopeJob=workflow.split('\n  quick:\n',1)[0];
  assert.match(scopeJob,/fetch-depth:\s*0/);
  assert.doesNotMatch(scopeJob,/fetch-depth:\s*2/);
});

test('staged mode enforces only allowlisted low-risk changes and keeps shadow reference',()=>{
  const css=plan(['defense-planner/web/style.css'],'staged');
  assert.equal(css.stagedApplied,true);
  assert.equal(css.strategy,'staged-low-risk');
  assert.deepEqual(css.candidate,['assets','build']);
  assert.deepEqual(css.selected,['assets','build']);
  assert.equal(css.shadowSelected.length,Object.keys(suites).length);

  const docs=plan(['docs/solver-overview.md'],'staged');
  assert.equal(docs.stagedApplied,true);
  assert.deepEqual(docs.candidate,[]);
  assert.deepEqual(docs.selected,[]);
  assert.equal(docs.shadowSelected.length,Object.keys(suites).length);

  const benchmark=plan(['defense-planner/tests/benchmark-console.test.cjs'],'staged');
  assert.equal(benchmark.stagedApplied,true);
  assert.deepEqual(benchmark.candidate,['benchmark']);
  assert.deepEqual(benchmark.selected,['benchmark']);
  assert.equal(benchmark.shadowSelected.length,Object.keys(suites).length);

  const assets=plan(['defense-planner/tests/web-assets.test.cjs'],'staged');
  assert.equal(assets.stagedApplied,true);
  assert.equal(assets.strategy,'staged-low-risk');
  assert.deepEqual(assets.candidate,['assets']);
  assert.deepEqual(assets.selected,['assets']);
  assert.equal(assets.shadowSelected.length,Object.keys(suites).length);

  const video=plan(['defense-planner/tests/video-collector.test.cjs'],'staged');
  assert.equal(video.stagedApplied,true);
  assert.equal(video.strategy,'staged-low-risk');
  assert.deepEqual(video.candidate,['video']);
  assert.deepEqual(video.selected,['video']);
  assert.equal(video.shadowSelected.length,Object.keys(suites).length);
  assert.equal(video.selectedRegressionCount,1);
  assert.deepEqual(video.matrix.include,[{
    id:'node-1',
    ffmpeg:false,
    files:['defense-planner/tests/video-collector.test.cjs']
  }]);

  for(const file of suites.data.tests) {
    const data=plan([file],'staged');
    assert.equal(data.stagedApplied,true,file);
    assert.deepEqual(data.candidate,['data'],file);
    assert.deepEqual(data.selected,['data'],file);
    assert.equal(data.data,true,file);
    assert.equal(data.regression,false,file);
    assert.equal(data.quick,true,file);
    assert.equal(data.selectedRegressionCount,0,file);
    assert.deepEqual(data.matrix.include,[{id:'none',ffmpeg:false,files:[]}],file);
    assert.equal(data.shadowSelected.length,Object.keys(suites).length,file);
  }

  for(const file of suites.frames.tests) {
    const frames=plan([file],'staged');
    assert.equal(frames.stagedApplied,true,file);
    assert.deepEqual(frames.candidate,['frames'],file);
    assert.deepEqual(frames.selected,['frames'],file);
    assert.equal(frames.selectedRegressionCount,2,file);
    assert.equal(frames.regression,true,file);
    assert.equal(frames.quick,true,file);
    assert.deepEqual(frames.matrix.include,[{
      id:'native-media',
      ffmpeg:true,
      files:[...suites.frames.tests].sort()
    }],file);
    assert.equal(frames.shadowSelected.length,Object.keys(suites).length,file);
  }

  for(const file of suites.evidence.tests) {
    const evidence=plan([file],'staged');
    assert.equal(evidence.stagedApplied,true,file);
    assert.deepEqual(evidence.candidate,['evidence'],file);
    assert.deepEqual(evidence.selected,['evidence'],file);
    assert.equal(evidence.selectedRegressionCount,2,file);
    assert.equal(evidence.regression,true,file);
    assert.equal(evidence.quick,true,file);
    assert.deepEqual(evidence.matrix.include,[{
      id:'node-1',
      ffmpeg:false,
      files:[...suites.evidence.tests].sort()
    }],file);
    assert.equal(evidence.shadowSelected.length,Object.keys(suites).length,file);
  }

  for(const file of suites.app.tests) {
    const app=plan([file],'staged');
    assert.equal(app.stagedApplied,true,file);
    assert.deepEqual(app.candidate,['app'],file);
    assert.deepEqual(app.selected,['app'],file);
    assert.equal(app.selectedRegressionCount,suites.app.tests.length,file);
    assert.equal(app.regression,true,file);
    assert.equal(app.quick,true,file);
    assert.deepEqual(app.matrix.include,[{
      id:'node-1',
      ffmpeg:false,
      files:[...suites.app.tests].sort()
    }],file);
    assert.equal(app.shadowSelected.length,Object.keys(suites).length,file);
  }
});

test('staged mode falls back to shadow for core, unknown and mixed changes',()=>{
  for(const files of [
    ['defense-planner/src/simulation/battle.ts'],
    ['defense-planner/scripts/video-collector.ts'],
    ['defense-planner/scripts/frame-extractor.ts'],
    ['defense-planner/scripts/frame-analyzer.ts'],
    ['defense-planner/scripts/flash-combat-evidence.cjs'],
    ['defense-planner/src/simulation/flash-airborne-geometry.ts'],
    ['defense-planner/web/app.ts'],
    ['defense-planner/server/serve.ts'],
    ['defense-planner/scripts/stage-site.ts'],
    ['archive/flash-original/MainClass.swf'],
    ['docs/validation/video-index.jsonl'],
    ['data/maps/terrain.jsonl'],
    ['new-component/source.js'],
    ['defense-planner/web/style.css','defense-planner/src/simulation/battle.ts']
  ]) {
    const p=plan(files,'staged');
    assert.equal(p.stagedApplied,false,files.join(','));
    assert.equal(p.strategy,'shadow-fallback',files.join(','));
    assert.deepEqual(p.selected,p.shadowSelected,files.join(','));
  }
});

test('staged ALNS unit test changes run both independent files and preserve the full shadow baseline',()=>{
  const expected=[
    'defense-planner/tests/solver-alns-policy.test.cjs',
    'defense-planner/tests/solver-alns.test.cjs'
  ];
  assert.deepEqual([...suites.alns.tests].sort(),expected);
  for(const file of expected) {
    assert.ok(!suites.optimizer.tests.includes(file),file);
    const p=plan([file],'staged');
    assert.equal(p.stagedApplied,true,file);
    assert.equal(p.strategy,'staged-low-risk',file);
    assert.deepEqual(p.candidate,['alns'],file);
    assert.deepEqual(p.selected,['alns'],file);
    assert.deepEqual(p.shadowSelected,Object.keys(suites).sort(),file);
    assert.equal(p.selectedRegressionCount,2,file);
    assert.equal(p.quick,true,file);
    assert.equal(p.regression,true,file);
    for(const job of ['data','audit','client','determinism','build']) assert.equal(p[job],false,job);
    assert.deepEqual(p.matrix.include,[{id:'node-1',ffmpeg:false,files:expected}],file);
    assert.deepEqual(plan([file],'shadow').selected,p.shadowSelected,file);
  }
});
test('ALNS production inputs and integrated optimizer tests retain conservative staged coverage',()=>{
  for(const source of [
    'defense-planner/src/optimizer/solver-alns.ts',
    'defense-planner/src/optimizer/solver-alns-policy.ts'
  ]) {
    const p=plan([source],'staged');
    for(const id of ['alns','optimizer','determinism','build']) assert.ok(p.candidate.includes(id),id);
    assert.equal(p.stagedApplied,false,source);
    assert.deepEqual(p.selected,Object.keys(suites).sort(),source);
  }
  for(const files of [
    ['defense-planner/tests/solver-alns-pairs.test.cjs'],
    ['defense-planner/tests/solver-training-evaluation.test.cjs'],
    ['defense-planner/tests/solver-alns.test.cjs','defense-planner/src/simulation/battle.ts'],
    ['defense-planner/tests/solver-alns-policy.test.cjs','defense-planner/tests/search.test.cjs'],
    ['defense-planner/tests/solver-alns-policy.test.cjs','.github/config/test-suites.json']
  ]) {
    const p=plan(files,'staged');
    assert.equal(p.stagedApplied,false,files.join(','));
    assert.deepEqual(p.selected,Object.keys(suites).sort(),files.join(','));
  }
  const full=plan([],'staged',true);
  assert.equal(full.stagedApplied,false);
  assert.deepEqual(full.selected,Object.keys(suites).sort());
  assert.deepEqual(full.matrix.include.flatMap(b=>b.files).filter(f=>suites.alns.tests.includes(f)).sort(),[...suites.alns.tests].sort());
});


test('pathfinding regression files select the complete independent suite in staged mode',()=>{
  const expected=[
    'defense-planner/tests/flash-airborne-geometry.test.cjs',
    'defense-planner/tests/flash-astar.test.cjs',
    'defense-planner/tests/path-reservations.test.cjs'
  ].sort();
  assert.deepEqual([...suites.pathfinding.tests].sort(),expected);
  for(const file of expected) {
    assert.ok(!suites.simulation.tests.includes(file),file);
    const p=plan([file],'staged');
    assert.equal(p.stagedApplied,true,file);
    assert.equal(p.strategy,'staged-low-risk',file);
    assert.deepEqual(p.candidate,['pathfinding'],file);
    assert.deepEqual(p.selected,['pathfinding'],file);
    assert.deepEqual(p.shadowSelected,Object.keys(suites).sort(),file);
    assert.equal(p.selectedRegressionCount,expected.length,file);
    assert.equal(p.quick,true,file);
    assert.equal(p.regression,true,file);
    assert.deepEqual(p.matrix.include,[{id:'node-1',ffmpeg:false,files:expected}],file);
    assert.deepEqual(plan([file],'shadow').selected,p.shadowSelected,file);
  }
});

test('pathfinding implementation changes remain conservative',()=>{
  const source='defense-planner/src/simulation/flash-airborne-geometry.ts';
  assert.ok(modules.pathfinding.includes(source));
  const p=plan([source],'staged');
  assert.ok(p.candidate.includes('simulation'));
  assert.ok(p.candidate.includes('pathfinding'));
  assert.equal(p.stagedApplied,false);
  assert.equal(p.strategy,'shadow-fallback');
  assert.deepEqual(p.selected,p.shadowSelected);

  const wrapper='defense-planner/src/simulation/flash-airborne-geometry.ts';
  const w=plan([wrapper],'staged');
  assert.ok(w.candidate.includes('pathfinding'));
  assert.ok(w.candidate.includes('evidence'));
  assert.equal(w.stagedApplied,false);
  assert.deepEqual(w.selected,w.shadowSelected);

  const mixed=plan([suites.pathfinding.tests[0],suites.simulation.tests[0]],'staged');
  assert.equal(mixed.stagedApplied,false);
  assert.equal(mixed.strategy,'shadow-fallback');
  assert.deepEqual(mixed.selected,mixed.shadowSelected);
});

test('evaluation metrics test-only changes select exactly the two independent files',()=>{
  const expected=[
    'defense-planner/tests/defense-objective.test.cjs',
    'defense-planner/tests/evaluation-stats.test.cjs'
  ];
  assert.deepEqual([...suites.evaluationMetrics.tests].sort(),expected);
  assert.deepEqual(suites.evaluationMetrics.inputs,suites.optimizer.inputs);
  for(const file of expected) {
    assert.ok(!suites.optimizer.tests.includes(file),file);
    const p=plan([file],'staged');
    assert.equal(p.stagedApplied,true,file);
    assert.equal(p.strategy,'staged-low-risk',file);
    assert.deepEqual(p.candidate,['evaluationMetrics'],file);
    assert.deepEqual(p.selected,['evaluationMetrics'],file);
    assert.deepEqual(p.shadowSelected,Object.keys(suites).sort(),file);
    assert.equal(p.selectedRegressionCount,2,file);
    assert.equal(p.quick,true,file);
    assert.equal(p.regression,true,file);
    for(const job of ['data','audit','client','determinism','build']) assert.equal(p[job],false,job);
    assert.deepEqual(p.matrix.include,[{id:'node-1',ffmpeg:false,files:expected}],file);
    assert.deepEqual(plan([file],'shadow').selected,p.shadowSelected,file);
  }
  const both=plan(expected,'staged');
  assert.deepEqual(both.selected,['evaluationMetrics']);
  assert.equal(both.selectedRegressionCount,2);
});

test('evaluation metrics retain production input coverage and mixed/full fallback',()=>{
  for(const file of [
    'defense-planner/src/evaluation/evaluation-stats.ts',
    'defense-planner/src/evaluation/defense-objective.ts',
    'defense-planner/src/simulation/battle.ts',
    'defense-planner/src/data/data.js',
    'defense-planner/src/optimizer/solver.ts',
    'defense-planner/tsconfig.json'
  ]) {
    const p=plan([file],'staged');
    assert.ok(p.candidate.includes('evaluationMetrics'),file);
    assert.ok(p.candidate.includes('optimizer'),file);
    assert.equal(p.stagedApplied,false,file);
    assert.deepEqual(p.selected,Object.keys(suites).sort(),file);
  }
  for(const files of [
    [suites.evaluationMetrics.tests[0],suites.optimizer.tests[0]],
    [suites.evaluationMetrics.tests[0],'defense-planner/src/evaluation/evaluation-stats.ts'],
    [suites.evaluationMetrics.tests[1],'.github/config/test-suites.json']
  ]) {
    const p=plan(files,'staged');
    assert.equal(p.stagedApplied,false,files.join(','));
    assert.deepEqual(p.selected,p.shadowSelected,files.join(','));
    assert.deepEqual(p.selected,Object.keys(suites).sort());
  }
  const full=plan([],'staged',true);
  assert.equal(full.stagedApplied,false);
  assert.deepEqual(full.selected,Object.keys(suites).sort());
  assert.deepEqual(full.matrix.include.flatMap(b=>b.files).filter(f=>suites.evaluationMetrics.tests.includes(f)).sort(),[...suites.evaluationMetrics.tests].sort());
});

test('board geometry test-only changes select the complete independent suite',()=>{
  const expected=[
    'defense-planner/tests/battle-path-helpers.test.cjs',
    'defense-planner/tests/grid-geometry.test.cjs',
    'defense-planner/tests/route-graph.test.cjs',
    'defense-planner/tests/terrain.test.cjs'
  ];
  assert.deepEqual([...suites.boardGeometry.tests].sort(),expected);
  assert.deepEqual(suites.boardGeometry.inputs,suites.simulation.inputs);
  for(const file of expected) {
    assert.ok(!suites.simulation.tests.includes(file),file);
    const p=plan([file],'staged');
    assert.equal(p.stagedApplied,true,file);
    assert.equal(p.strategy,'staged-low-risk',file);
    assert.deepEqual(p.candidate,['boardGeometry'],file);
    assert.deepEqual(p.selected,['boardGeometry'],file);
    assert.deepEqual(p.shadowSelected,Object.keys(suites).sort(),file);
    assert.equal(p.selectedRegressionCount,4,file);
    assert.equal(p.quick,true,file);
    assert.equal(p.regression,true,file);
    for(const job of ['data','audit','client','determinism','build']) assert.equal(p[job],false,job);
    assert.deepEqual(p.matrix.include,[{id:'node-1',ffmpeg:false,files:expected}],file);
    assert.deepEqual(plan([file],'shadow').selected,p.shadowSelected,file);
  }
  assert.deepEqual(plan(expected,'staged').selected,['boardGeometry']);
  const union=plan([expected[0],suites.pathfinding.tests[0]],'staged');
  assert.equal(union.stagedApplied,true);
  assert.deepEqual(union.selected,['boardGeometry','pathfinding']);
  assert.equal(union.selectedRegressionCount,7);
});

test('board geometry preserves simulation production coverage and mixed/full fallback',()=>{
  for(const file of [
    'defense-planner/src/simulation/grid-geometry.ts',
    'defense-planner/src/simulation/terrain.ts',
    'defense-planner/src/simulation/route-graph.ts',
    'defense-planner/src/simulation/battle-path-helpers.ts',
    'defense-planner/src/simulation/battle.ts',
    'defense-planner/src/data/data.js',
    'data/maps/terrain-types.json',
    'defense-planner/tsconfig.json'
  ]) {
    const p=plan([file],'staged');
    assert.ok(p.candidate.includes('boardGeometry'),file);
    assert.ok(p.candidate.includes('simulation'),file);
    assert.equal(p.stagedApplied,false,file);
    assert.deepEqual(p.selected,Object.keys(suites).sort(),file);
  }
  for(const files of [
    [suites.boardGeometry.tests[0],suites.simulation.tests[0]],
    [suites.boardGeometry.tests[0],'defense-planner/src/simulation/grid-geometry.ts'],
    [suites.boardGeometry.tests[1],'.github/config/test-suites.json']
  ]) {
    const p=plan(files,'staged');
    assert.equal(p.stagedApplied,false,files.join(','));
    assert.deepEqual(p.selected,p.shadowSelected,files.join(','));
    assert.deepEqual(p.selected,Object.keys(suites).sort());
  }
  const full=plan([],'staged',true);
  assert.equal(full.stagedApplied,false);
  assert.deepEqual(full.selected,Object.keys(suites).sort());
  assert.deepEqual(full.matrix.include.flatMap(b=>b.files).filter(f=>suites.boardGeometry.tests.includes(f)).sort(),[...suites.boardGeometry.tests].sort());
});

test('combat component test-only changes select the entire independent suite',()=>{
  const expected=[
    'defense-planner/tests/damage-status.test.cjs',
    'defense-planner/tests/projectiles.test.cjs',
    'defense-planner/tests/tower-attributes.test.cjs',
    'defense-planner/tests/tower-combat.test.cjs',
    'defense-planner/tests/wolf-lifecycle.test.cjs',
    'defense-planner/tests/wolf-skills.test.cjs'
  ];
  assert.deepEqual([...suites.combatComponents.tests].sort(),expected);
  assert.deepEqual(suites.combatComponents.inputs,suites.simulation.inputs);
  for(const file of expected) {
    assert.ok(!suites.simulation.tests.includes(file),file);
    const p=plan([file],'staged');
    assert.equal(p.stagedApplied,true,file);
    assert.equal(p.strategy,'staged-low-risk',file);
    assert.deepEqual(p.candidate,['combatComponents'],file);
    assert.deepEqual(p.selected,['combatComponents'],file);
    assert.deepEqual(p.shadowSelected,Object.keys(suites).sort(),file);
    assert.equal(p.selectedRegressionCount,6,file);
    assert.equal(p.quick,true,file);
    assert.equal(p.regression,true,file);
    for(const job of ['data','audit','client','determinism','build']) assert.equal(p[job],false,job);
    assert.deepEqual(p.matrix.include,[{id:'node-1',ffmpeg:false,files:expected}],file);
    assert.deepEqual(plan([file],'shadow').selected,p.shadowSelected,file);
  }
  assert.deepEqual(plan(expected,'staged').selected,['combatComponents']);
  const union=plan([expected[0],suites.boardGeometry.tests[0]],'staged');
  assert.equal(union.stagedApplied,true);
  assert.deepEqual(union.selected,['boardGeometry','combatComponents']);
  assert.equal(union.selectedRegressionCount,10);
});

test('combat components preserve original production coverage and mixed/full fallback',()=>{
  for(const file of [
    'defense-planner/src/simulation/damage-status.ts',
    'defense-planner/src/simulation/projectiles.ts',
    'defense-planner/src/simulation/tower-attributes.ts',
    'defense-planner/src/simulation/tower-combat.ts',
    'defense-planner/src/simulation/wolf-lifecycle.ts',
    'defense-planner/src/simulation/wolf-skills.ts',
    'defense-planner/src/simulation/simulation-math.ts',
    'defense-planner/src/simulation/battle.ts',
    'defense-planner/src/data/data.js',
    'defense-planner/tsconfig.json'
  ]) {
    const p=plan([file],'staged');
    assert.ok(p.candidate.includes('combatComponents'),file);
    assert.ok(p.candidate.includes('simulation'),file);
    assert.equal(p.stagedApplied,false,file);
    assert.deepEqual(p.selected,Object.keys(suites).sort(),file);
  }
  for(const files of [
    [suites.combatComponents.tests[0],suites.simulation.tests[0]],
    [suites.combatComponents.tests[0],'defense-planner/src/simulation/damage-status.ts'],
    [suites.combatComponents.tests[1],'.github/config/test-suites.json']
  ]) {
    const p=plan(files,'staged');
    assert.equal(p.stagedApplied,false,files.join(','));
    assert.deepEqual(p.selected,p.shadowSelected,files.join(','));
    assert.deepEqual(p.selected,Object.keys(suites).sort());
  }
  const full=plan([],'staged',true);
  assert.equal(full.stagedApplied,false);
  assert.deepEqual(full.selected,Object.keys(suites).sort());
  assert.deepEqual(full.matrix.include.flatMap(b=>b.files).filter(f=>suites.combatComponents.tests.includes(f)).sort(),[...suites.combatComponents.tests].sort());
});
