'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {selectPlan,batches}=require('./automatic-impact.cjs');
const {discoverTests}=require('./test-discovery.cjs');
const A='defense-planner/tests/new.test.cjs',B='defense-planner/tests/consumer.spec.mts',
  U='defense-planner/tests/unknown.test.cjs',N='defense-planner/tests/media.test.cjs',
  D='data/tests/a.test.cjs',D2='data/tests/b.test.cjs',E='tools/flash-audit/a.test.cjs',
  F='game-client/tools/a.test.mts',F2='game-client/tools/b.test.mjs',
  M='defense-planner/src/simulation/battle.ts',S='defense-planner/src/evaluation/stability.ts',
  CSS='defense-planner/web/style.css',HTML='defense-planner/web/index.html',
  DATA='data/maps/terrain-types.json',ARCH='archive/flash-original/MainClass.swf',
  DOC='docs/general.md',VALID='docs/validation/evidence.md',CI='.github/workflows/ci.yml',
  CLIENT='game-client/src/main.ts',AUDIT='tools/flash-audit/export.cjs',SUB='tdsheepvillage-view';
const roots=[A,B,U,N,D,D2,E,F,F2];
const tracked=[...roots,M,S,CSS,HTML,DATA,ARCH,DOC,VALID,CI,CLIENT,AUDIT,SUB,'README.md','defense-planner/tsconfig.json'];
const graph=(overrides={})=>({closure(file){
  const value=overrides[file]||{};
  return {dependencies:new Set([file,...(value.dependencies||[])]),unknown:new Set(value.unknown||[]),media:!!value.media};
}});
const plan=(files,overrides={},options={})=>selectPlan(files,tracked,graph(overrides),options);
const all=[...roots].sort();
const full=p=>{
  assert.equal(p.strategy,'full-fallback');assert.deepEqual(p.selected,all);
  assert.equal(p.selectedRegressionCount,4);
  for(const job of ['quick','data','audit','client','determinism','build','regression'])assert.equal(p[job],true,job);
};
test('tracked new CJS and MTS tests are discovered without metadata',()=>{
  assert.deepEqual(discoverTests([B,A,A,'archive/old.test.cjs','.github/scripts/internal.test.cjs']).regression,[A,B].sort());
  assert.deepEqual(plan([B]).selected,[B]);
});
test('test-only exact root is selected once',()=>{const p=plan([A,A]);assert.deepEqual(p.selected,[A]);assert.equal(p.selectedRegressionCount,1);});
test('reverse dependency is selected independent of runner group',()=>{
  const p=plan([A],{[B]:{dependencies:[A]},[E]:{dependencies:[A]}});
  assert.deepEqual(p.selected,[A,B,E].sort());assert.ok(p.audit&&p.quick);
});
test('all unknown roots are included even outside modified test environment',()=>{
  const p=plan([A],{[U]:{unknown:['file-io']},[D]:{unknown:['dynamic-module']}});
  assert.deepEqual(p.selected,[A,U,D,D2].sort());assert.ok(p.data&&p.quick);
});
test('data change executes full data group without regression or unrelated jobs if graph is clear',()=>{
  const p=plan([D]);assert.deepEqual(p.selected,[D,D2]);assert.ok(p.quick&&p.data);assert.ok(!p.regression&&!p.client&&!p.audit);
});
test('client change executes entire discovered client group',()=>{
  const p=plan([F]);assert.deepEqual(p.selected,[F,F2]);assert.ok(p.client);assert.ok(!p.regression&&!p.quick);
});
test('audit change preserves standalone audit runner',()=>{const p=plan([E]);assert.deepEqual(p.selected,[E]);assert.ok(p.audit);assert.ok(!p.quick&&!p.client);});
test('battle and stability dependencies each block narrowing',()=>{
  for(const dep of [M,S]){const p=plan([A],{[A]:{dependencies:[dep]}});full(p);assert.equal(p.fallback,'core-battle-test');}
});
test('unknown changed root blocks narrowing',()=>{const p=plan([A],{[A]:{unknown:['worker']}});full(p);assert.equal(p.fallback,'opaque-changed-test');});
test('shared source and configuration preserve every non-Node gate',()=>{for(const file of [M,S,DATA,ARCH,SUB,'defense-planner/tsconfig.json'])full(plan([file]));});
test('CSS and HTML source retain artwork and site build coverage via full fallback',()=>{for(const file of [CSS,HTML]){const p=plan([file]);full(p);assert.ok(p.selected.includes(N));}});
test('mixed test and production input does not silently run only test subset',()=>{const p=plan([A,CSS]);full(p);assert.equal(p.fallback,'production-or-mixed-input');});
test('CI changes and unknown tracked files fail safe',()=>{full(plan([CI]));full(selectPlan(['new.txt'],[...tracked,'new.txt'],graph()));
  for(const file of ['.github/node-version','.github/actions/setup-ffmpeg/action.yml']){
    const p=selectPlan([file],[...tracked,file],graph());full(p);assert.equal(p.fallback,'production-or-mixed-input');
  }
});
test('deleted and rename old paths are included in full fallback',()=>{
  for(const changed of [['defense-planner/tests/removed.test.cjs'],['defense-planner/tests/old.test.cjs',A]]){const p=plan(changed);full(p);assert.equal(p.fallback,'deleted-or-renamed-path');}
});
test('manual full preserves all discovered tests and jobs',()=>{const p=plan([],{},{full:true});full(p);assert.equal(p.fallback,'manual-full');});
test('ordinary prose is exempt only without known dependency and validation docs are not exempt',()=>{
  assert.equal(plan([DOC]).strategy,'prose-or-empty');full(plan([DOC],{[A]:{dependencies:[DOC]}}));full(plan([VALID]));
});
test('empty diff and root README keep gate-only behavior',()=>{
  for(const files of [[],['README.md']]){const p=plan(files);assert.deepEqual(p.selected,[]);assert.ok(!p.quick&&!p.regression&&!p.build);}
});
test('isolated client and audit source preserve component jobs and graph additions',()=>{
  for(const [file,job] of [[CLIENT,'client'],[AUDIT,'audit']]) {
    const p=plan([file],{[A]:{dependencies:[file]},[U]:{unknown:['dynamic']}});
    assert.equal(p.strategy,'isolated-source-shadow');assert.ok(p[job]&&p.quick&&p.selected.includes(A)&&p.selected.includes(U));
  }
});
test('shadow covers full planner baseline without omitting graph candidate',()=>{
  const p=plan([A],{[U]:{unknown:['io']}},{mode:'shadow'});assert.deepEqual(p.selected,all);assert.ok(p.candidate.every(x=>p.selected.includes(x)));assert.ok(p.build&&p.determinism);
  assert.throws(()=>plan([A],{},{mode:'invalid'}),/Invalid automatic impact mode/);
});
test('matrix has exact coverage, bounded concurrency and mandatory media setup',()=>{
  const files=Array.from({length:35},(_,i)=>'test-'+i).sort(),info=new Map(files.map((f,i)=>[f,{media:i===0,unknown:new Set(i===1?['io']:[])}]));
  const matrix=batches(files,info).include;
  assert.ok(matrix.length<=4);assert.deepEqual(matrix.flatMap(b=>b.files).sort(),files);
  assert.equal(new Set(matrix.flatMap(b=>b.files)).size,files.length);
  assert.ok(matrix.some(b=>b.id==='native-media'&&b.ffmpeg&&b.files.includes(files[0])));
  assert.ok(matrix.some(b=>b.ffmpeg&&b.files.includes(files[1])));
});
test('malformed graph and unsupported new test types cannot silently omit tests',()=>{
  const p=selectPlan([A],tracked,{closure(){throw Error('broken');}});full(p);assert.equal(p.fallback,'analysis-failed');
  assert.throws(()=>selectPlan([A],[...tracked,'misc/fresh.test.cjs'],graph()),/Unsupported test entry/);
});
test('actual Scope retains full history and uses only automatic discovery selector',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../workflows/ci.yml'),'utf8'),scope=workflow.split('\n  quick:\n',1)[0];
  assert.match(scope,/fetch-depth:\s*0/);assert.match(scope,/CI_IMPACT_MODE:\s*auto/);
  assert.match(scope,/node \.github\/scripts\/automatic-impact\.cjs/);
  assert.doesNotMatch(scope,/node \.github\/scripts\/impact\.cjs|\.github\/scripts\/impact\.test\.cjs/);
  assert.ok(!fs.existsSync(path.join(__dirname,'../config/test-suites.json')));
  assert.ok(!fs.existsSync(path.join(__dirname,'../config/modules.json')));
});

test('all workflow Node setup steps use one exact version file and disable package-manager cache',()=>{
  const github=path.join(__dirname,'..'),dir=path.join(github,'workflows');
  const version=fs.readFileSync(path.join(github,'node-version'),'utf8').trim();
  assert.match(version,/^\d+\.\d+\.\d+$/);
  if(process.env.GITHUB_ACTIONS==='true')assert.equal(process.version,'v'+version);
  let total=0;
  for(const file of fs.readdirSync(dir).filter(f=>/\.ya?ml$/.test(f))){
    const yaml=fs.readFileSync(path.join(dir,file),'utf8');
    const refs=yaml.match(/uses:\s*actions\/setup-node@/g)||[];
    const shared=yaml.match(/uses:\s*actions\/setup-node@[^\r\n]+\r?\n[ \t]+with:\r?\n[ \t]+node-version-file: \.github\/node-version\r?\n[ \t]+package-manager-cache: false/g)||[];
    assert.equal(shared.length,refs.length,file);
    assert.doesNotMatch(yaml,/^\s*node-version:/m,file);
    total+=refs.length;
  }
  assert.ok(total>0,'No Node setup steps found');
});
test('shared environment inputs retain audit triggers and conditional FFmpeg setup',()=>{
  const github=path.join(__dirname,'..'),read=file=>fs.readFileSync(path.join(github,file),'utf8');
  const shadow=read('workflows/dependency-shadow.yml'),runtime=read('workflows/runtime-dependency-audit.yml');
  for(const workflow of [shadow,runtime])assert.match(workflow,/^\s*-\s*'\.github\/node-version'\s*$/m);
  assert.match(runtime,/^\s*-\s*'\.github\/actions\/setup-ffmpeg\/\*\*'\s*$/m);
  const ci=read('workflows/ci.yml');
  assert.match(ci,/name: Ensure FFmpeg for frame extraction tests\r?\n\s*if: matrix\.ffmpeg\r?\n\s*uses: \.\/\.github\/actions\/setup-ffmpeg/);
  assert.match(ci,/name: Ensure FFmpeg for synthetic art\r?\n\s*uses: \.\/\.github\/actions\/setup-ffmpeg/);
  assert.match(runtime,/name: Ensure native media dependencies\r?\n\s*uses: \.\/\.github\/actions\/setup-ffmpeg/);
  const action=read('actions/setup-ffmpeg/action.yml');
  assert.match(action,/using: composite/);assert.match(action,/shell: bash/);
  assert.match(action,/choco install ffmpeg -y --no-progress/);
  assert.match(action,/ffmpeg -version\r?\n\s*ffprobe -version/);
  assert.doesNotMatch(ci+runtime,/choco install ffmpeg/);
});
