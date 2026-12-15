'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readBrowserModule } = require('../scripts/browser-module.cjs');
const Battle = require('../src/simulation/battle.ts');
const fs = require('node:fs');
const os = require('node:os');

test('only the typed battle source exists and the browser emits its implementation',()=>{
  assert.equal(fs.existsSync(path.resolve(__dirname,'../src/simulation/battle.js')),false);
  assert.equal(fs.existsSync(path.resolve(__dirname,'../src/simulation/battle.d.ts')),false);
  const source=readBrowserModule(path.resolve(__dirname,'../src/simulation/battle.js')).toString();
  assert.match(source,/function\* battleFrames/);
  assert.doesNotMatch(source,/from ['"]\.\/battle\.ts['"]/);
  assert.doesNotMatch(source,/from ['"][^'"]+\.ts['"]/);
});
test('static absent route preserves event index and the next live actor remains focusable',()=>{
  const board={width:5,height:4,terrain:[[31,20,20,20,32],[20,20,20,20,20],[31,10,10,10,32],[20,10,20,20,20]],cells:{B4:{type:'shaota',level:1}}};
  const plan=Battle.prepare(board);
  assert.equal(plan.routes.ground[0],null);
  assert.ok(plan.routes.ground[1]);
  const events=[];
  const config={score:1,difficulty:1,spacing:1,entranceRule:1,combatSeed:123,onEvent:e=>events.push(e),
    selectFocus:view=>view.targets.some(w=>w.index===1)?1:undefined};
  const result=Battle.simulate(plan,['dahuil','dahuil'],config);
  const spawns=events.filter(e=>e.type==='spawn');
  assert.deepEqual(spawns.map(e=>e.wolf),[0,1]);
  assert.equal(events.find(e=>e.type==='leak'&&e.wolf===0).reason,'no-route');
  assert.ok(events.some(e=>e.type==='focus'&&e.wolf===1&&e.towers.includes('B4')));
  assert.equal(result.pending,0);
});

test('typed data catalog preserves generated data identity',()=>{
  const data=require('../src/data/data.js');
  assert.equal(Battle.wolves,data.wolves);
  for(const id of Object.keys(data.wolves)) assert.equal(Battle.wolves[id],data.wolves[id]);
});

test('duplicate .js and .ts sources are rejected without a battle exception',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'battle-source-'));
  try {
    const sim=path.join(dir,'simulation');fs.mkdirSync(sim);
    const file=path.join(sim,'battle.js');
    fs.writeFileSync(file,'export default 1;');
    fs.writeFileSync(path.join(sim,'battle.ts'),'export default 1;');
    assert.throws(()=>readBrowserModule(file),/Duplicate browser module sources/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
