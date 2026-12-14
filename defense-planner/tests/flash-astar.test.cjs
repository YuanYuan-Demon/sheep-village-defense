'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),path=require('node:path');
const {find,bestExit}=require('../src/simulation/flash-astar.cjs');
const graph=()=>new Map([
  ['A1',['A2','B1']],['B1',['B2','C1','A1']],['C1',['C2','B1']],
  ['A2',['A1','B2']],['B2',['B1','A2','C2']],['C2',['C1','B2']],
]);
test('Flash A* route excludes start; weighted cells change route without mutating inputs',()=>{
  const edges=graph(),before=[...edges].map(([k,v])=>[k,[...v]]);
  assert.deepEqual(find(edges,'A1','C1'),{path:['B1','C1'],cost:200});
  const costMap=new Map([['B1',250]]);
  assert.deepEqual(find(edges,'A1','C1',{costMap}),{path:['A2','B2','C2','C1'],cost:400});
  assert.deepEqual([...costMap],[['B1',250]]);
  assert.deepEqual([...edges],before);
  assert.deepEqual(find(edges,'A1','A1'),{path:['A1'],cost:0});
  assert.equal(find(edges,'A1','C1',{maxTries:1}),null);
  assert.equal(find(edges,'A1','D1'),null);
  assert.throws(()=>find(edges,'A1','C1',{costMap:new Map([['B1',1.5]])}),/Invalid int/);
});
test('ties use right-left-down-up and strict heap comparisons; exits keep input order',()=>{
  assert.deepEqual(find(graph(),'B2','A1'),{path:['A2','A1'],cost:200});
  assert.deepEqual(bestExit({edges:graph(),exits:['C2','A2']},'B2'),
    {path:['C2'],cost:100,exit:'C2'});
});
test('custom neighbor provider controls directed traversal without mutating source edges',()=>{
  const edges=new Map([['A1',['B1']],['B1',['C1']],['C1',[]]]);
  const before=[...edges].map(([key,adjacent])=>[key,[...adjacent]]);
  const visited=[];
  const route=find(edges,'A1','C1',{neighbors:key=>{
    visited.push(key);
    return edges.get(key)??[];
  }});
  assert.deepEqual(route,{path:['B1','C1'],cost:200});
  assert.deepEqual(visited,['A1','B1']);
  assert.deepEqual([...edges],before);
});
test('a map with teleport disables the heuristic for the entire search',()=>{
  const edges=new Map([['A1',['B1','A2']],['B1',['C1']],['C1',['D1']],['A2',['D1']],['D1',[]]]);
  assert.deepEqual(find(edges,'A1','D1',{hasTeleport:true}),{path:['A2','D1'],cost:200});
  assert.deepEqual(find(edges,'A1','D1',{hasTeleport:false}),{path:['B1','C1','D1'],cost:300});
  assert.equal(find(new Map([['A1',[]],['B1',[]]]),'A1','B1'),null);
});
test('original SWF confirms global teleport heuristic, int cost, early goal and heap strictness',()=>{
  const {defaultSwf,inspect}=require('../scripts/flash-combat-evidence.cjs');
  const raw=fs.readFileSync(defaultSwf);
  const method=name=>inspect(raw,'OptimizeAStar',name);
  const exact=(m,offset,op,...args)=>assert.deepEqual(m.instructions.find(x=>x.offset===offset),{offset,op,args});
  const f=method('find');
  assert.equal(f.byteLength,793);
  exact(f,397,'getproperty','COST_STRAIGHT');exact(f,400,'convert_i');
  exact(f,409,'getproperty','costMap');exact(f,428,'convert_i');
  exact(f,446,'getproperty','teleportLib');exact(f,460,'nextname');exact(f,467,'pushtrue');
  exact(f,481,'hasnext2',21,20);exact(f,497,'iffalse',513);exact(f,509,'jump',559);
  exact(f,549,'getproperty','length');exact(f,556,'convert_i');
  exact(f,624,'ifnlt',678);exact(f,678,'jump',754);
  exact(f,704,'callproperty','openNote',5);exact(f,750,'callproperty','getPath',3);
  exact(f,753,'returnvalue');
  const around=method('getArounds');exact(around,141,'callproperty','getEndPos',1);
  exact(around,202,'returnvalue');for(const o of [271,343,415,487])exact(around,o,'callproperty','push',1);
  exact(method('aheadNote'),65,'ifnlt',127);
  const down=method('backNote');exact(down,79,'ifngt',92);exact(down,128,'ifngt',144);
  exact(method('getPath'),144,'callproperty','unshift',1);
});
