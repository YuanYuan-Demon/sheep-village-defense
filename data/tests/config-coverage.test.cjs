'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {extractExtra,reconstructSources}=require('../scripts/extract-extra-config.cjs');
const dataDir=path.resolve(__dirname,'..');
const assets=path.resolve(dataDir,'../tdsheepvillage-view/src/assets');
const readFile=file=>fs.readFileSync(path.join(dataDir,file),'utf8');
const manifest=JSON.parse(readFile('manifest.json'));
const names=['sys_config','dream_config','dream_waves','wavegen_freq'];
const available=names.every(n=>fs.existsSync(path.join(assets,n+'.json')));
const readSources=()=>Object.fromEntries(names.map(n=>[n,JSON.parse(fs.readFileSync(path.join(assets,n+'.json'),'utf8'))]));
test('完整配置清单可无重叠重建四份配置',()=>{
  const configs=reconstructSources(manifest,readFile);
  assert.deepEqual(Object.keys(configs),names);
  const s=configs.sys_config;
  assert.equal(Object.keys(s.properties.card).length,manifest.counts.general_cards);
  assert.equal(Object.keys(s.properties.snarp).length,manifest.counts.trap_items);
  assert.equal(Object.keys(s.barrier).length,manifest.counts.barriers);
  assert.equal(Object.keys(s.exchange_properties).length,manifest.counts.exchange_entries);
  assert.equal(Object.keys(s.slaves).length,manifest.counts.worker_types);
  assert.equal(Object.keys(s.system_simple).length,62);
  assert.deepEqual(s.user_costcoin,{});
  assert.deepEqual(s.user_reward,[]);
  assert.equal(Object.keys(s.wolfs).length,225);
  assert.equal(Object.keys(s.skill.monsterSkill).length,221);
  assert.equal(Object.keys(s.skill_package).length,87);
});
test('重叠来源路径会被拒绝',()=>{
  const f={file:'fixture.json',format:'json',sections:2};
  const section={source:'sys_config',json_pointer:'/a',data:{b:1}};
  const fixture=JSON.stringify({a:section,b:{source:'sys_config',json_pointer:'/a/b',data:1}});
  assert.throws(()=>reconstructSources({files:[f]},()=>fixture),/重复或重叠/);
});
test('固定子模块原始配置与所有已整理数据完全等值',{skip:!available},()=>{
  const originals=readSources();
  assert.deepEqual(reconstructSources(manifest,readFile),originals);
  for(const [file,value] of Object.entries(extractExtra(originals)))assert.deepEqual(JSON.parse(readFile(file)),value);
});

test('CI impact canary: original configuration submodule is available', () => {
  assert.equal(available, true);
});
