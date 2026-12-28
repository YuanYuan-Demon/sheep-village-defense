// Only 22-01 supplies this inferred instance list. Do not use for acceptance.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { footprints, run as airborneDiagnostic } from './furnace-airborne-diagnostic.ts';
import type { DiagnosticRow } from './furnace-airborne-diagnostic.ts';
import { cellKey, position } from '../src/simulation/grid-geometry.ts';
import type { Volcano } from '../src/simulation/volcano-effects.ts';
import type { BattleEvent, BattleResult } from '../src/simulation/battle-contracts.ts';

const filename = fileURLToPath(import.meta.url);
const configs = path.resolve(path.dirname(filename), '../../data/maps/barriers.json');
type VolcanoConfig = { kindId: string; rate: number; range: number; value: number[]; x_grid: number; y_grid: number };
type Group = { samples: number; passed: number; bossLeaks: number; bossLeakHP: number; children: number; childHPMin: number | null; childHPMax: number };
type Failure = { i: number } & Pick<BattleResult, 'leaks' | 'leakHP' | 'pending' | 'termination'>;
type VolcanoRow = DiagnosticRow & { leakHP: number; failed: Failure[]; name: string; groups: Record<string, Group>; pulse: {burn: number; cloud: number}; leakTypes: Record<string, number> };
// [name, burn, cloud, use corrected rebirth HP]. pulse counts affected targets.
const ordinaryCases = [
  ['baseline',false,false,true], ['burn-only',true,false,true],
  ['cloud-only',false,true,true], ['burn+cloud',true,true,true],
] as const;
const randomBossCases = [
  ['baseline',false,false,false], ['reborn-rate',false,false,true],
  ['burn-only',true,false,false], ['burn+cloud',true,true,false],
  ['burn+cloud+reborn-rate',true,true,true],
] as const;
export function deriveVolcanoes(data: Record<string, VolcanoConfig>): Volcano[] {
  const occupied = new Set<string>();
  const sources = ([['zhangai_huoshan2','F3'],['zhangai_huoshan1','D7'],['zhangai_huoshan1','I7']] as const)
    .map(([id,anchor]) => {
      const q = data[id];
      if (!q || q.kindId !== '1' || !Number.isFinite(q.rate) || Math.round(q.rate * 10) <= 0 ||
          !Number.isFinite(q.range) || q.range <= 0 || !Array.isArray(q.value) || q.value.length !== 3 ||
          !q.value.every(v => Number.isFinite(v) && v >= 0) ||
          ![q.x_grid, q.y_grid].every(size => Number.isInteger(size) && size > 0 && size <= footprints.length))
        throw Error('Invalid volcanic config: ' + id);
      const [left, top] = position(anchor);
      for (let dy = 0; dy < q.y_grid; dy++) for (let dx = 0; dx < q.x_grid; dx++) {
        const key = cellKey(left + dx, top + dy);
        if (occupied.has(key) || !footprints.includes(key)) throw Error('Unexpected volcanic footprint: ' + key);
        occupied.add(key);
      }
      // Position.gridToSubGridSolo uses the center of the complete occupied rectangle.
      return { id, anchor, x: left + (q.x_grid - 1) / 2, y: top + (q.y_grid - 1) / 2,
        range: q.range, period: Math.ceil(2500 / Math.round(q.rate * 10)),
        ratio: q.value[0], cap: q.value[1], cloud: q.value[2] };
    });
  if (occupied.size !== footprints.length) throw Error('Incomplete volcanic footprint');
  return sources;
}

// Preserve the historical random BOSS arms. Only these controls need a temporary source edit.
export function instrumentInheritedRebirth(source: string) {
  const code = source.replace(/\r\n/g, '\n');
  const marker = 'spawnNear(wolf, wolf.data.reborn!, rebornRate, frame, false, undefined, true);';
  if (code.split(marker).length !== 2) throw Error('Diagnostic source marker changed: ' + marker);
  return code.replace(marker, marker.replace('rebornRate', 'wolf.multiplier'));
}

export async function run(samples=16, emit: (row: VolcanoRow) => void =()=>{},
    {variant:selected,mode='randomBoss',manualBoss=false}: {variant?: string; mode?: string; manualBoss?: boolean}={}): Promise<VolcanoRow[]> {
  if (!['ordinary','randomBoss','boss'].includes(mode)) throw Error('Unknown diagnostic mode');
  if (mode === 'ordinary' && manualBoss) throw Error('Manual focus requires a BOSS mode');
  const cases = mode === 'randomBoss' ? randomBossCases : ordinaryCases;
  if(selected&&!cases.some(([name])=>name===selected))throw Error('Unknown diagnostic variant');
  const volcanoes=deriveVolcanoes(JSON.parse(fs.readFileSync(configs,'utf8')).barrier.data);
  const rows: VolcanoRow[]=[];
  for(const [name,burn,cloud,reborn] of cases.filter(([n])=>!selected||n===selected)){
    let leakHP = 0;
    const failed: Failure[] = [];
    const wolves=new Map<number, Extract<BattleEvent, {type:'spawn'}>>(), groups: Record<string, Group>={}, pulse={burn:0,cloud:0};
    const group=(k: string)=>groups[k]??={samples:0,passed:0,bossLeaks:0,bossLeakHP:0,children:0,childHPMin:null,childHPMax:0};
    await airborneDiagnostic(samples,row=>{
      const result={name,...row,groups,pulse,leakHP,failed,leakTypes:row.leaksByWolf};rows.push(result);emit(result);
    },{variant:'euclidean+barrier',mode,manualBoss,
      volcanoes: burn || cloud ? { sources: volcanoes, burn, cloud } : undefined,
      instrument: reborn ? undefined : instrumentInheritedRebirth,
      observe({event:e,order,config,result,i}){
        if(e){
          if(e.type==='spawn'){
            wolves.set(e.wolf,e);
            if(e.boss && e.parent!==undefined && config.randomBossIndex!==undefined){
              const g=group(wolves.get(e.parent)?.id??'unknown');
              g.children++;
              g.childHPMin=g.childHPMin===null?e.hp:Math.min(g.childHPMin,e.hp);
              g.childHPMax=Math.max(g.childHPMax,e.hp);
            }
          }else if(e.type==='leak'){
            if(e.boss && config.randomBossIndex!==undefined){const g=group(order[config.randomBossIndex]);g.bossLeaks++;g.bossLeakHP+=e.hp;}
          }else if(e.type==='volcano-burn')pulse.burn++;
          else if(e.type==='volcano-cloud')pulse.cloud++;
        }else if(result){
          leakHP += result.leakHP;
          if (result.leaks || result.pending) failed.push({i, leaks:result.leaks, leakHP:result.leakHP,
            pending:result.pending, termination:result.termination});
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
  const {values}=parseArgs({options:{samples:{type:'string',default:'16'},variant:{type:'string'},mode:{type:'string'},'manual-boss':{type:'boolean'}}});
  run(Number(values.samples),row=>console.log(JSON.stringify(row)),{variant:values.variant,mode:values.mode,manualBoss:values['manual-boss']})
    .catch(error => { console.error(error); process.exitCode = 1; });
}
