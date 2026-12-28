// Diagnostic only. The m0E obstacle footprint, pulse centers, status timeline,
// and BFS routes are approximations; do not use for acceptance.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { run as airborneDiagnostic } from './furnace-airborne-diagnostic.ts';
import type { DiagnosticGlobals, DiagnosticRow } from './furnace-airborne-diagnostic.ts';
import type { BattleEvent } from '../src/simulation/battle-contracts.ts';

const filename = fileURLToPath(import.meta.url);
const configs = path.resolve(path.dirname(filename), '../../data/maps/barriers.json');
type VolcanoConfig = { kindId: string; rate: number; range: number; value: number[] };
type Volcano = { id: string; x: number; y: number; range: number; period: number; ratio: number; cap: number; cloud: number };
type Effects = { burn: boolean; cloud: boolean; reborn: boolean };
type Group = { samples: number; passed: number; bossLeaks: number; bossLeakHP: number; children: number; childHPMin: number | null; childHPMax: number };
type VolcanoRow = DiagnosticRow & { name: string; groups: Record<string, Group>; pulse: {burn: number; cloud: number}; leakTypes: Record<string, number> };
const ordinaryCases = [
  ['baseline',false,false,true], ['burn-only',true,false,true],
  ['cloud-only',false,true,true], ['burn+cloud',true,true,true],
] as const;
const bossCases = [
  ['baseline',false,false,false], ['reborn-rate',false,false,true],
  ['burn-only',true,false,false], ['burn+cloud',true,true,false],
  ['burn+cloud+reborn-rate',true,true,true],
] as const;
export function deriveVolcanoes(data: Record<string, VolcanoConfig>): Volcano[] {
  return ([['zhangai_huoshan2',6,3],['zhangai_huoshan1',3.5,6.5],['zhangai_huoshan1',8.5,6.5]] as const)
    .map(([id,x,y])=>{
      const q=data[id];
      if(!q || q.kindId!=='1' || !Number.isFinite(q.rate) || q.rate<=0 ||
         !Number.isFinite(q.range) || !Array.isArray(q.value) || q.value.length!==3 ||
         !q.value.every(v=>Number.isFinite(v)&&v>=0) || Math.round(q.rate*10)<=0)
        throw Error('Invalid volcanic config: '+id);
      return {id,x,y,range:q.range,period:Math.ceil(2500/Math.round(q.rate*10)),
        ratio:q.value[0],cap:q.value[1],cloud:q.value[2]};
    });
}
function replaceOnce(source: string, from: string, to: string) {
  if (source.split(from).length!==2) throw Error('Diagnostic source marker changed: '+from);
  return source.replace(from,to);
}
export function instrumentBattle(code: string,g: DiagnosticGlobals,volcanoes: readonly Volcano[],{burn,cloud,reborn}: Effects) {
  // Git checkout may use CRLF on Windows; keep exact markers in canonical LF form.
  code=code.replace(/\r\n/g,'\n');
  g.diagnosticVolcanoes=volcanoes;g.diagnosticEffects={burn,cloud};
  // Keep the original five experimental arms comparable after the production HP correction.
  if(!reborn) code=replaceOnce(code,
    'spawnNear(wolf, wolf.data.reborn!, rebornRate, frame, false, undefined, true);',
    'spawnNear(wolf, wolf.data.reborn!, wolf.multiplier, frame, false, undefined, true);');
  if(burn||cloud){
    code=replaceOnce(code,
      'const hasThermal = roster.some((tower) => tower.firePower || tower.frostPower);',
      'const hasThermal = globalThis.diagnosticEffects.burn || roster.some((tower) => tower.firePower || tower.frostPower);');
    code=replaceOnce(code,'      fireTowers(frame);\n      moveBullets(frame);',`      fireTowers(frame);
      for(const volcano of globalThis.diagnosticVolcanoes){
        // Assume first check is frame 0, countdown initialized before combat.
        if((frame+1)%volcano.period!==0)continue;
        if(globalThis.diagnosticEffects.burn)for(const wolf of activeWolves){
          const dist=Math.trunc(Math.trunc(Math.hypot(wolf.x-volcano.x,wolf.y-volcano.y)*1000)-wolf.data.width/3);
          if(wolf.hp<=0||wolf.invincible||frame<wolf.invisibleUntil||dist>=volcano.range)continue;
          wolf.burn+=Math.min(wolf.maxHP*volcano.ratio,volcano.cap)**2;
          onEvent?.({type:'diagnostic-volcano-burn',frame,wolf:wolf.index});
        }
        if(globalThis.diagnosticEffects.cloud)for(const tower of activeTowers){
          const dist=Math.trunc(Math.trunc(Math.hypot(tower.x-volcano.x,tower.y-volcano.y)*1000)-350);
          if(dist>=volcano.range)continue;
          tower.volcanicCloudUntil=Math.max(tower.volcanicCloudUntil??0,frame+1+toFrames(volcano.cloud));
          tower.extraShots=0;
          // Positive-range callbacks also need cancellation under diagnostic cloud.
          tower.combo=null;
          onEvent?.({type:'diagnostic-volcano-cloud',frame,tower:tower.key});
        }
      }
      moveBullets(frame);`);
  }
  return code;
}
// Only the diagnostic's temporary combat module receives the hypothetical cloud lock.
export function instrumentTowerCombat(code: string) {
  return replaceOnce(code.replace(/\r\n/g,'\n'),
    "      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;",
    "      if(frame < (tower.volcanicCloudUntil??0)){if(frame>0&&frame-1<tower.ready)tower.ready++;return;}\n      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;");
}
export async function run(samples=16, emit: (row: VolcanoRow) => void =()=>{},
    {variant:selected,mode='randomBoss'}: {variant?: string; mode?: string}={}): Promise<VolcanoRow[]> {
  if (mode!=='ordinary' && mode!=='randomBoss') throw Error('Unknown diagnostic mode');
  const cases = mode==='ordinary' ? ordinaryCases : bossCases;
  if(selected&&!cases.some(([name])=>name===selected))throw Error('Unknown diagnostic variant');
  const volcanoes=deriveVolcanoes(JSON.parse(fs.readFileSync(configs,'utf8')).barrier.data);
  const rows: VolcanoRow[]=[];
  for(const [name,burn,cloud,reborn] of cases.filter(([n])=>!selected||n===selected)){
    const wolves=new Map<number, Extract<BattleEvent, {type:'spawn'}>>(), groups: Record<string, Group>={}, pulse={burn:0,cloud:0};
    const group=(k: string)=>groups[k]??={samples:0,passed:0,bossLeaks:0,bossLeakHP:0,children:0,childHPMin:null,childHPMax:0};
    await airborneDiagnostic(samples,row=>{
      const result={name,...row,groups,pulse,leakTypes:row.leaksByWolf};rows.push(result);emit(result);
    },{variant:'euclidean+barrier',mode,
      instrument:(code,g,tempSrc)=>{
        if(cloud){
          const file=path.join(tempSrc,'simulation/tower-combat.ts');
          fs.writeFileSync(file,instrumentTowerCombat(fs.readFileSync(file,'utf8')));
        }
        return instrumentBattle(code,g,volcanoes,{burn,cloud,reborn});
      },
      observe({event:e,order,config,result}){
        if(e){
          if(e.type==='spawn'){
            wolves.set(e.wolf,e);
            if(e.boss&&e.parent!==undefined){
              const g=group(wolves.get(e.parent)?.id??'unknown');
              g.children++;
              g.childHPMin=g.childHPMin===null?e.hp:Math.min(g.childHPMin,e.hp);
              g.childHPMax=Math.max(g.childHPMax,e.hp);
            }
          }else if(e.type==='leak'){
            if(e.boss){const g=group(order[config.randomBossIndex!]);g.bossLeaks++;g.bossLeakHP+=e.hp;}
          }else if(e.type==='diagnostic-volcano-burn')pulse.burn++;
          else if(e.type==='diagnostic-volcano-cloud')pulse.cloud++;
        }else if(result){
          if (config.randomBossIndex!==undefined) {
            const g=group(order[config.randomBossIndex]);g.samples++;
            g.passed+=!result.leaks&&!result.pending?1:0;
          }
          wolves.clear();
        }
      }
    });
  }
  return rows;
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  const {values}=parseArgs({options:{samples:{type:'string',default:'16'},variant:{type:'string'},mode:{type:'string'}}});
  run(Number(values.samples),row=>console.log(JSON.stringify(row)),{variant:values.variant,mode:values.mode})
    .catch(error => { console.error(error); process.exitCode = 1; });
}
