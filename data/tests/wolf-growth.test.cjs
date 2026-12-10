'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {extract}=require('../scripts/extract-wolf-growth.cjs');
const dir=path.resolve(__dirname,'../wolves');
const json=file=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const jsonl=file=>fs.readFileSync(path.join(dir,file),'utf8').trim().split('\n').map(JSON.parse);
function checkGrowth(rules,items,skills,assert) {
  const c=rules.data;
  assert(rules.source==='sys_config' && rules.json_pointer==='/camp_system_simple','来源定位');
  assert(items.length===95 && new Set(items.map(x=>x.id)).size===95,'道具数量与唯一性');
  const byId=new Map(items.map(x=>[x.id,x]));
  const ids=new Set(skills.map(x=>x.id));
  assert(items.filter(x=>x.data.skid).length===87,'技能书数量');
  for(const x of items) if(x.data.skid) assert(ids.has(x.data.skid),`缺少技能 ${x.data.skid}`);
  const totems=['tt_A','tt_B','tt_C','tt_D'];
  for(const [i,name] of ['木质图腾','石质图腾','黄金图腾','琥珀图腾'].entries()) assert(byId.get(totems[i])?.display_name===name,`图腾 ${name}`);
  for(const [i,grade] of ['A','B','C'].entries()){
    let a=0,b=0;
    for(let lv=1;lv<=9;lv++){
      const mat=c.skill_lvup_spend[grade][lv].tame;
      const low=mat[totems[i]]??0,high=mat[totems[i+1]]??0;
      assert(low===[1,2,3,4,5,5,5,10,20][lv-1] && high===[0,0,0,1,2,3,4,5,10][lv-1],`${grade} ${lv}→${lv+1} 材料`);
      assert(Object.keys(mat).every(k=>byId.has(k)),`${grade} ${lv} 材料引用`);
      a+=low;b+=high;
    }
    assert(a===55&&b===25,`${grade} 满级总材料`);
    assert(c.skill_grade_score[grade][10]===[1.2,1.4,1.6][i],`${grade} 满级倍率`);
  }
  assert(c.skill_grade_score.X2[1]===0.9 && c.skill_grade_score.Z7[1]===4,'法师狼先天倍率');
  const p=Math.round(5417*15*c.wolf_worth_factor[2]*c.skill_grade_score.X2[1]*c.skill_grade_score.Z7[1]);
  assert(p===19014,'法师狼截图初始战力');
  const withSkills=Math.round(5417*15*0.065*0.9*4*c.skill_grade_score.A[6]*c.skill_grade_score.A[1]);
  assert(withSkills===20740,'法师狼闪烁6级及抗冰1级截图战力');
  assert(c.pk_arena_succ_factor===0.12&&c.pk_arena_failed_factor===0.06,'竞技场经验系数');
  assert(c.wolf_lv_max===70,'配置等级上限');
  assert(c.arena_step.wolf.at(-1)===290521080,'保留完整匹配阈值');
  assert(c.conflict_skill_kind.some(g=>g.includes('blink')&&g.includes('sprint')),'技能互斥');
  for(const [i,exp] of [8100,18000,36000,70000].entries()) assert(byId.get('wexp_'+['A','B','C','D'][i]).data.experience===exp,'经验书');
}
test('狼队规则、道具关联和游戏截图回归',()=>{
  const skills=['active','resistances','other'].flatMap(n=>jsonl('skills/'+n+'.jsonl'));
  checkGrowth(json('camp-rules.json'),jsonl('items.jsonl'),skills,assert.ok);
});
test('清单记录与导出一致',()=>{
  const manifest=json('../manifest.json');
  assert.equal(manifest.counts.wolf_items,jsonl('items.jsonl').length);
  assert.equal(manifest.files.find(x=>x.file==='wolves/items.jsonl').records,manifest.counts.wolf_items);
  assert.equal(manifest.files.find(x=>x.file==='wolves/camp-rules.json').json_pointer,'/camp_system_simple');
});
const source=path.resolve(dir,'../../tdsheepvillage-view/src/assets/sys_config.json');
test('已初始化子模块时逐字段核对原始配置',{skip:!fs.existsSync(source)},()=>{
  const {rules,items}=extract(JSON.parse(fs.readFileSync(source,'utf8')));
  assert.deepEqual(json('camp-rules.json'),rules);
  assert.deepEqual(jsonl('items.jsonl'),items);
});
