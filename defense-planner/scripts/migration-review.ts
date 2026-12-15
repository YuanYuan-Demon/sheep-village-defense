// Paired fixed-workload benchmark: no search deadline or reduced sample counts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

type Environment = {type:'environment';schema:number;gitCommit:string;gitDirty:boolean;
  node:string;platform:string;arch:string;cpu:string;logicalCpus:number;jobs:number;options:Record<string,unknown>};
type Review = {waves:number;simulatedFrames:number;[key:string]:unknown};
type Run = {type:'run';case:string;mode:string;caps:Record<string,unknown>;target:number;map:string;
  fixture:string;initialCost:number;cost:number;panelCost:number;completeReview:boolean;
  report:{ordinary:Review;randomBoss:Review|null;boss:Review|null};elapsedMs:number;cpuMs:number|null;
  cpuScope:string;reviewWavesPerSecond:number};
type Measurement = {environment:Environment;run:Run};
export const workloads = ['kaxi-22k','hululu-70k'] as const;
const repeats = 3;
const samples = [512,128,64];
const seed = 12345;

export function compareMeasurements(base:Measurement,candidate:Measurement,name:string) {
  const a=base.environment,b=candidate.environment;
  assert.equal(a.schema,2);assert.equal(b.schema,2);
  assert.match(a.gitCommit,/^[a-f0-9]{40}$/);assert.match(b.gitCommit,/^[a-f0-9]{40}$/);
  assert.notEqual(a.gitCommit,b.gitCommit);assert.equal(a.gitDirty,false);assert.equal(b.gitDirty,false);
  for(const key of ['node','platform','arch','cpu','logicalCpus','jobs'] as const)
    assert.equal(a[key],b[key], 'Different environment: '+key);
  assert.equal(a.jobs,1);
  assert.deepEqual(a.options,b.options,'Benchmark options differ');
  assert.equal(a.options.seed,seed);
  for(const record of [base.run,candidate.run]) {
    assert.equal(record.case,name);assert.equal(record.mode,'review');assert.equal(record.completeReview,true);
    assert.deepEqual([record.report.ordinary.waves,record.report.randomBoss?.waves??0,record.report.boss?.waves??0],samples);
    assert.ok(Number.isFinite(record.elapsedMs)&&record.elapsedMs>0);
    assert.ok(Number.isFinite(record.reviewWavesPerSecond)&&record.reviewWavesPerSecond>0);
    assert.equal(record.cpuScope,'process');
  }
  for(const key of ['caps','target','map','fixture','initialCost','cost','panelCost','report'] as const)
    assert.deepEqual(base.run[key],candidate.run[key],'Fixed review differs: '+key);
  return {baseMs:base.run.elapsedMs,candidateMs:candidate.run.elapsedMs,
    wallRatio:candidate.run.elapsedMs/base.run.elapsedMs,
    baseCpuMs:base.run.cpuMs,candidateCpuMs:candidate.run.cpuMs,
    baseWavesPerSecond:base.run.reviewWavesPerSecond,candidateWavesPerSecond:candidate.run.reviewWavesPerSecond};
}
function measure(root:string,name:string,output:string):Measurement {
  const planner=path.join(root,'defense-planner');
  const typed=path.join(planner,'scripts','benchmark.ts');
  const script=fs.existsSync(typed)?typed:path.join(planner,'scripts','benchmark.cjs');
  const raw=execFileSync(process.execPath,[script,'--case',name,'--mode','review','--repeat','1',
    '--jobs','1','--seed',String(seed),'--output-dir',path.dirname(output),'--no-profile','--no-save','--jsonl'],
    {cwd:planner,encoding:'utf8',maxBuffer:16*1024*1024});
  fs.writeFileSync(output,raw);
  const lines=raw.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(lines.length,2,'Expected one environment and one completed run: '+output);
  assert.equal(lines[0].type,'environment');assert.equal(lines[1].type,'run');
  return {environment:lines[0],run:lines[1]};
}
function median(numbers:number[]) {
  const sorted=[...numbers].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}
function main(baseRoot:string,candidateRoot:string,out:string) {
  assert.ok(baseRoot&&candidateRoot&&out,'Usage: migration-review.ts BASE_ROOT CANDIDATE_ROOT OUTPUT');
  fs.mkdirSync(out,{recursive:true});
  const summary=[];
  for(const [caseIndex,name] of workloads.entries()) {
    const pairs=[];
    for(let repetition=1;repetition<=repeats;repetition++) {
      const roots={base:baseRoot,candidate:candidateRoot};
      const order = (repetition+caseIndex)%2 ? ['base','candidate'] as const : ['candidate','base'] as const;
      const measurements:Partial<Record<'base'|'candidate',Measurement>>={};
      for(const side of order) {
        console.log(name+' #'+repetition+' '+side);
        measurements[side]=measure(roots[side],name,path.join(out,name+'-'+repetition+'-'+side+'.jsonl'));
      }
      pairs.push({repetition,order,...compareMeasurements(measurements.base!,measurements.candidate!,name)});
    }
    summary.push({case:name,pairs,medianWallRatio:median(pairs.map(p=>p.wallRatio)),
      medianBaseMs:median(pairs.map(p=>p.baseMs)),medianCandidateMs:median(pairs.map(p=>p.candidateMs))});
  }
  const result={schema:1,mode:'fixed-review',seed,samples,repeats,
    note:'Wall-clock ratios are measurements, not a threshold or a timed-search quality claim.',cases:summary};
  fs.writeFileSync(path.join(out,'comparison.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {main(process.argv[2],process.argv[3],process.argv[4]);}
  catch(error){console.error(error);process.exitCode=1;}
}
