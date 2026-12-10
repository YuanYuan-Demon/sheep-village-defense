'use strict';
const fs=require('node:fs');
const path=require('node:path');
function getPointer(root,pointer) {
  if(pointer==='')return root;
  if(!pointer.startsWith('/'))throw new Error('无效 JSON Pointer: '+pointer);
  return pointer.slice(1).split('/').map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~')).reduce((v,k)=>{
    if(v===null||typeof v!=='object'||!Object.hasOwn(v,k))throw new Error('缺失 JSON Pointer: '+pointer);
    return v[k];
  },root);
}
function escapePointer(key){return String(key).replace(/~/g,'~0').replace(/\//g,'~1');}
function extractExtra(sources) {
  const groups={
    'towers/walls.json':[['frontline','sys_config','/building/wall'],['nightmare','dream_config','/dm_building/wall']],
    'maps/barriers.json':[['barrier','sys_config','/barrier']],
    'items/catalog.json':[['card','sys_config','/properties/card'],['snarp','sys_config','/properties/snarp']],
    'items/exchanges.json':[['exchange_properties','sys_config','/exchange_properties']],
    'progression/rewards.json':[
      ...['everyday_gift','feed_gift','free_gift','level_up_gift','pass_map_gift','user_online_gift','user_reward'].map(k=>[k,'sys_config','/'+k]),
      ['dm_gift','dream_config','/dm_gift']
    ],
    'progression/tasks.json':['user_task','user_guide'].map(k=>[k,'sys_config','/'+k]),
    'progression/workers.json':[['slaves','sys_config','/slaves']],
    'other/events.json':[['ploy','sys_config','/ploy']],
    'other/system-settings.json':Object.keys(sources.sys_config.system_simple).filter(k=>!['mixtrue_gem_need_gold','mixture_gem'].includes(k)).sort().map(k=>[k,'sys_config','/system_simple/'+escapePointer(k)]),
    'other/client-config.json':['broadcast_templates','msg_templates','return_msg_config','version_ctrl','is_super','user_costcoin'].map(k=>[k,'sys_config','/'+k])
  };
  return Object.fromEntries(Object.entries(groups).map(([file,specs])=>[file,Object.fromEntries(specs.map(([name,source,json_pointer])=>[name,{source,json_pointer,data:getPointer(sources[source],json_pointer)}]))]));
}
function reconstructSources(manifest,readFile) {
  const roots={sys_config:{},dream_config:{},dream_waves:{},wavegen_freq:{}};
  const covered=new Map(Object.keys(roots).map(k=>[k,new Set()]));
  const fail=msg=>{throw new Error(msg);};
  function insert(source,pointer,value){
    if(!Object.hasOwn(roots,source))fail('未知配置来源: '+source);
    if(!pointer.startsWith('/'))fail('需指定非根记录路径: '+pointer);
    if(value===undefined)fail('缺失数据: '+source+pointer);
    const paths=covered.get(source);
    for(const p of paths)if(p===pointer||p.startsWith(pointer+'/')||pointer.startsWith(p+'/'))fail('重复或重叠配置: '+source+pointer+' / '+p);
    paths.add(pointer);
    const keys=pointer.slice(1).split('/').map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~'));
    let target=roots[source];
    for(const key of keys.slice(0,-1)){
      if(!Object.hasOwn(target,key))Object.defineProperty(target,key,{value:{},enumerable:true,writable:true,configurable:true});
      target=target[key];
    }
    Object.defineProperty(target,keys.at(-1),{value,enumerable:true,writable:true,configurable:true});
  }
  for(const f of manifest.files){
    if(['flash_terrain','flash_terrain_types'].includes(f.source))continue;
    const raw=readFile(f.file);
    if(f.format==='jsonl'){
      const rows=raw.trim().split('\n').filter(Boolean).map(JSON.parse);
      if(rows.length!==f.records)fail('记录数与清单不符: '+f.file);
      for(const row of rows)insert(f.source,f.json_pointer+'/'+escapePointer(row.id),row.data);
    }else if(f.format==='json'){
      const obj=JSON.parse(raw);
      if(f.source){
        if(obj.source!==f.source||obj.json_pointer!==f.json_pointer)fail('来源与清单不符: '+f.file);
        insert(f.source,f.json_pointer,obj.data);
      }else{
        const sections=Object.values(obj);
        if(sections.length!==f.sections)fail('段数与清单不符: '+f.file);
        for(const section of sections)insert(section.source,section.json_pointer,section.data);
      }
    }else fail('未知格式: '+f.file);
  }
  return roots;
}
if(require.main===module){
  const root=path.resolve(__dirname,'../..');
  const assets=path.join(root,'tdsheepvillage-view/src/assets');
  const sources=Object.fromEntries(['sys_config','dream_config'].map(n=>[n,JSON.parse(fs.readFileSync(path.join(assets,n+'.json'),'utf8'))]));
  for(const [file,data] of Object.entries(extractExtra(sources))){
    const target=path.join(root,'data',file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,JSON.stringify(data,null,2)+'\n');
  }
}
module.exports={extractExtra,reconstructSources};
