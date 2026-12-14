'use strict';
const BattleData = require('../src/data/data.js');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { PathReservations } = require('../src/simulation/path-reservations.cjs');
require('../src/data/data.js');
const cells = ['A1','B1','C1','A2','B2','C2'];
const make = () => new PathReservations(cells);

test('all modeled wolves preserve integer charm from the original data, including extreme values', () => {
  const read = name => fs.readFileSync(path.join(__dirname,'../../data/wolves',name+'.jsonl'),'utf8')
    .trim().split(/\r?\n/).map(JSON.parse);
  const front = read('frontline'), ids = new Set(front.map(x=>x.id));
  const source = read('camp').filter(x=>!ids.has(x.id))
    .concat(read('random-bosses'),read('nightmare-bosses'),read('stage-bosses'),front)
    .filter(x=>x.data.speed>0&&x.data.hp_factor);
  const wolves = BattleData.wolves;
  assert.deepEqual(Object.keys(wolves),source.map(x=>x.id));
  for (const row of source) {
    assert.ok(Number.isInteger(row.data.charm),row.id);
    assert.equal(wolves[row.id].charm,row.data.charm,row.id);
  }
  assert.ok(source.some(x=>x.data.charm>0));
  assert.ok(source.some(x=>x.data.charm===0));
  assert.ok(source.some(x=>x.data.charm < -100));
});

test('shared ground/air ledger adds signed charm and returns only the consumed node', () => {
  const wave=make(), p=['B1','C1'];
  wave.reserve('ground',p,-20);
  p[0]='A1';
  wave.reserve('air',['B1','C2'],10);
  assert.deepEqual(wave.snapshot(),new Map([['B1',10],['C1',20],['C2',-10]]));
  wave.shift('ground','B1');
  assert.equal(wave.snapshot().get('B1'),-10);
  assert.deepEqual(wave.remaining('ground'),['C1']);
  assert.equal(wave.clear('air'),2);
  assert.deepEqual(wave.snapshot(),new Map([['C1',20]]));
  wave.shift('ground','C1');
  assert.equal(wave.has('ground'),false);
  assert.equal(wave.clear('ground'),0);
  assert.equal(wave.snapshot().size,0);
});

test('replanning returns old costs before searching and preserves the next node when mid-segment', () => {
  const wave=make();
  wave.reserve(0,['B1','C1'],-20);
  wave.reserve(1,['B1','C2'],-15);
  const result=wave.replan(0,'A1',-20,(start,costs)=>{
    assert.equal(start,'B1');
    assert.deepEqual(costs,new Map([['B1',15],['C2',15]]));
    costs.set('A1',900);
    return {path:['B2','C2'],cost:215,exit:'C2'};
  });
  assert.deepEqual(result.path,['B1','B2','C2']);
  assert.deepEqual(wave.snapshot(),new Map([['B1',35],['C2',35],['B2',20]]));
  result.path.pop();
  assert.deepEqual(wave.remaining(0),['B1','B2','C2']);
  assert.equal(wave.replan(0,'B1',-20,()=>null),null);
  assert.equal(wave.has(0),false);
  assert.deepEqual(wave.snapshot(),new Map([['B1',15],['C2',15]]));
  wave.clear(1);
  assert.equal(wave.snapshot().size,0);
});

test('death, exit, revival and wave isolation do not leave or duplicate reservations', () => {
  const wave=make(), other=make();
  wave.reserve(0,['B1','B1','C1'],-114514);
  assert.equal(wave.snapshot().get('B1'),229028);
  wave.shift(0,'B1');
  assert.equal(wave.snapshot().get('B1'),114514);
  wave.clear(0); // death
  assert.equal(wave.snapshot().size,0);
  wave.reserve(0,['C1'],0); // revive, including zero charm
  assert.equal(wave.has(0),true);
  assert.equal(other.snapshot().size,0);
  wave.shift(0,'C1'); // exit
  assert.equal(wave.snapshot().size,0);
  assert.equal(wave.has(0),false);
});

test('preview, failed mutations and externally edited snapshots leave live state unchanged', () => {
  const wave=make();
  wave.reserve(0,['B1'],-20);
  const before=wave.snapshot();
  assert.deepEqual(wave.replan(0,'A1',-20,(start,costs)=>{
    assert.equal(start,'A1'); assert.equal(costs.size,0);
    return {path:['C1'],cost:100};
  },{checkOnly:true}),{path:['C1'],cost:100});
  assert.throws(()=>wave.shift(0,'C1'),/Unexpected/);
  assert.throws(()=>wave.reserve(0,['B2'],-1),/reserved/);
  assert.throws(()=>wave.reserve(1,['C1','Z99'],-10),/outside/);
  assert.throws(()=>wave.reserve(1,['B1'],-2147483647),/range/);
  assert.throws(()=>wave.reserve(1,['B1'],.5),/Invalid/);
  wave.snapshot().clear();
  wave.remaining(0).pop();
  assert.deepEqual(wave.snapshot(),before);
  assert.deepEqual(wave.remaining(0),['B1']);
});

test('MAP_CHECK resets costs, not owners; old refunds affect new searches and residual is accounted',()=>{
  const wave=make();
  wave.reserve('ground',['B1','C1','C1'],-20);
  wave.reserve('air',['C1','C2'],10);
  assert.equal(wave.resetCosts(),2);
  assert.equal(wave.snapshot().size,0);
  assert.deepEqual(wave.remaining('ground'),['B1','C1','C1']);
  assert.throws(()=>wave.assertSettled(),/Unreleased/);
  wave.shift('ground','B1');
  assert.equal(wave.snapshot().get('B1'),-20);
  wave.reserve('new',['B1','C1'],-5);
  wave.clear('air');
  wave.clear('new');
  wave.clear('ground');
  assert.deepEqual(wave.snapshot(),new Map([['B1',-20],['C1',-30],['C2',10]]));
  wave.assertSettled();
});
test('a second MAP_CHECK reset discards earlier drift but keeps all remaining owners',()=>{
  const wave=make();
  wave.reserve(1,['B1','C1'],-5);
  wave.resetCosts();
  wave.shift(1,'B1');
  wave.reserve(2,['C1','C2'],10);
  wave.resetCosts();
  wave.clear(1);
  wave.clear(2);
  assert.deepEqual(wave.snapshot(),new Map([['C1',5],['C2',10]]));
  wave.assertSettled();
});

test('reached history can reinsert nodes without charging, drift composes with MAP_CHECK',()=>{
  const wave=make();
  wave.reserve(0,['B1','C1'],-5);
  wave.shift(0,'B1');
  wave.prependReached(0,'B1',-5);
  assert.deepEqual(wave.remaining(0),['B1','C1']);
  assert.deepEqual(wave.snapshot(),new Map([['C1',5]]));
  wave.shift(0,'B1');
  assert.equal(wave.snapshot().get('B1'),-5);
  wave.resetCosts();
  wave.prependReached(0,'B1',-5);
  wave.clear(0);
  assert.deepEqual(wave.snapshot(),new Map([['B1',-5],['C1',-5]]));
  wave.assertSettled();
});

test('原版 unshiftPathPoint 显式扣款，与不扣款的 reached 回退区分',()=>{
  const wave=make();
  wave.reserve(0,['B1','C1'],-5);
  wave.prependCharged(0,'C1',-5);
  assert.deepEqual(wave.remaining(0),['C1','B1','C1']);
  assert.equal(wave.snapshot().get('C1'),10);
  wave.clear(0);
  wave.assertSettled();
  assert.equal(wave.snapshot().size,0);
});
