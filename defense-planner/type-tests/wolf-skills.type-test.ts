import { createWolfSkills } from '../src/simulation/wolf-skills.ts';
import type { WolfSkill, SkillWolf, SkillTower } from '../src/simulation/wolf-skills.ts';
interface Wolf extends SkillWolf<Wolf,Tower> { species: string }
interface Tower extends SkillTower<Wolf> { category: string }
declare const wolf: Wolf;
const skill: WolfSkill = {kind:'summon',params:['xiaohuil',2,.5],warmup:0,cooldown:100,chance:1,health:[4],duration:1};
const system = createWolfSkills<Wolf,Tower>({activeWolves:[wolf],activeTowers:[],cloudTargets:[],minimumAbility:0,paths:null,locate:()=>{},spawnNear:()=>{},spawn:()=>{},discardClone:()=>{},clearDependents:()=>{},sealTower:()=>{},removeAlive:()=>{},childAhead:.75,castTime:37,castStopExtra:0,castInterval:250});
system.useSkill(wolf,skill,0);
// @ts-expect-error summon needs a wolf ID
system.useSkill(wolf,{...skill,params:[1,2,.5]},0);
// @ts-expect-error morph needs a species ID, not a number
system.useSkill(wolf,{...skill,kind:'morph',params:[1]},0);
// @ts-expect-error shield needs three numeric parameters
system.useSkill(wolf,{...skill,kind:'shield',params:[1000,5]},0);
// @ts-expect-error frame is numeric
system.updateSkills(wolf,'5');

import { isWolfSkill } from '../src/simulation/wolf-skills.ts';
declare const generatedSkill: unknown;
if (isWolfSkill(generatedSkill) && generatedSkill.kind === 'summon') {
  const id: string = generatedSkill.params[0];
  const count: number = generatedSkill.params[1];
  void id; void count;
  // @ts-expect-error a summon tuple's first parameter is a species ID
  const wrong: number = generatedSkill.params[0];
  void wrong;
}
