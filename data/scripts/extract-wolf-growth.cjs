'use strict';
const fs = require('node:fs');
const path = require('node:path');
function extract(config) {
  if (!config.camp_system_simple || !config.properties?.tame) throw new Error('缺少狼队养成原始配置');
  const rules = {source:'sys_config',json_pointer:'/camp_system_simple',data:config.camp_system_simple};
  const items = Object.keys(config.properties.tame).sort().map(id=>{
    const data=config.properties.tame[id];
    return {id,display_name:data.name.split('^').at(-1),data};
  });
  return {rules,items};
}
if (require.main === module) {
  const root=path.resolve(__dirname,'../..');
  const source=path.join(root,'tdsheepvillage-view/src/assets/sys_config.json');
  const {rules,items}=extract(JSON.parse(fs.readFileSync(source,'utf8')));
  const dir=path.join(root,'data/wolves');
  fs.writeFileSync(path.join(dir,'camp-rules.json'),JSON.stringify(rules,null,2)+'\n');
  fs.writeFileSync(path.join(dir,'items.jsonl'),items.map(x=>JSON.stringify(x)).join('\n')+'\n');
}
module.exports={extract};
