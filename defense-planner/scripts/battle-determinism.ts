import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { BattleEvent, BattlePathMode, BattleResult, BattleConfig } from '../src/simulation/battle-contracts.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { ReviewMode } from '../src/evaluation/formal-review.ts';

const filename = fileURLToPath(import.meta.url);
const requireEngine = createRequire(import.meta.url);
export type OutcomeInput = Pick<BattleResult, 'leaks' | 'pending'> & Partial<Pick<BattleResult, 'bossLeaks' | 'pendingBosses' | 'termination'>>;
export type Environment = { platform: string; arch: string; node: string; v8: string };
type SelectedWave = { id: string; sample: number };
type FrameDigest = { count: number; hash: string };
type ScanRow = SelectedWave & { mode: ReviewMode; input: string; outcome: ReturnType<typeof outcome>; resultHash: string; result?: OutcomeInput; frames?: [number, FrameDigest][] };
export type ScanReport = { schema: number; commit: string; dirty: boolean; pathMode?: BattlePathMode; environment: Environment; rows: ScanRow[] };
type Change = { resultDifferences: number; outcomeDifferences: number; firstExact: number | null; firstOutcome: number | null };
const cases = Object.freeze([
  { id: '26-01', file: '齿轮工厂-玩家-普通挂机-44w.json', mode: 'randomBoss', count: 128 },
  { id: '26-02', file: '齿轮工厂-玩家-轻度手操-41w.json', mode: 'ordinary', count: 512 },
] as const);
export function canonical(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) return JSON.stringify({ nonfinite: String(value) });
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort()
      .filter(k => record[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(record[k])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}
export function hash(value: unknown) { return crypto.createHash('sha256').update(canonical(value)).digest('hex'); }
// Keep the same canonical representation on disk: JSON.stringify would
// silently turn Infinity (e.g. minMargin when no wolf is defeated) into null.
export function snapshotResult(result: unknown): unknown { return JSON.parse(canonical(result)); }
export function outcome(result: OutcomeInput) {
  return { leaks: result.leaks, bossLeaks: result.bossLeaks ?? 0, pending: result.pending,
    pendingBosses: result.pendingBosses ?? 0, termination: result.termination ?? null };
}
function reportPathMode(report: { pathMode?: unknown }): BattlePathMode {
  const mode = report.pathMode ?? 'static';
  if (mode !== 'static' && mode !== 'dynamic') throw Error('Invalid report path mode');
  return mode;
}
function modeMetadata(mode: BattlePathMode) { return mode === 'dynamic' ? {pathMode: mode} : {}; }
export function compareScans(reports: readonly ScanReport[], {crossVersion = false}: {crossVersion?: boolean} = {}) {
  if (reports.length < 2) throw Error('Need at least two scans');
  const first = reports[0];
  if (crossVersion && (reports.length !== 2 || reports[0].commit === reports[1].commit || reports.some(r => !/^[a-f0-9]{40}$/.test(r.commit))))
    throw Error('Cross-version gate requires two distinct commit SHAs');
  for (const report of reports) {
    if (reportPathMode(report) !== reportPathMode(first))
      throw Error('Incompatible scan path modes');
    if ((!crossVersion && report.commit !== first.commit) || report.dirty || first.dirty ||
        report.schema !== first.schema || report.rows.length !== first.rows.length)
      throw Error('Incompatible scan provenance or sample counts');
    const keys = new Set();
    for (let i = 0; i < first.rows.length; i++) {
      const a = first.rows[i], b = report.rows[i], key = b.id + ':' + b.sample;
      if (keys.has(key) || a.id !== b.id || a.sample !== b.sample || a.input !== b.input)
        throw Error('Different or duplicate wave inputs at ' + key);
      keys.add(key);
    }
  }
  const pairs = [], selected = new Map<string, SelectedWave>();
  for (let i = 0; i < reports.length; i++) for (let j = i + 1; j < reports.length; j++) {
    const a = reports[i], b = reports[j], changes: Record<string, Change> = {};
    for (const c of cases) {
      const diffs = a.rows.filter((x, k) => x.id === c.id && x.resultHash !== b.rows[k].resultHash);
      const outcomes = a.rows.filter((x, k) => x.id === c.id && canonical(x.outcome) !== canonical(b.rows[k].outcome));
      changes[c.id] = { resultDifferences: diffs.length, outcomeDifferences: outcomes.length,
        firstExact: diffs[0]?.sample ?? null, firstOutcome: outcomes[0]?.sample ?? null };
      const target = outcomes[0] ?? diffs[0];
      if (target) selected.set(target.id + ':' + target.sample, { id: target.id, sample: target.sample });
    }
    pairs.push({ a: a.environment, b: b.environment, changes });
  }
  return { schema: 1, commit: first.commit, ...modeMetadata(reportPathMode(first)),
    ...(crossVersion ? {comparisonKind:'cross-version', baseCommit:first.commit, candidateCommit:reports[1].commit} : {}),
    pairs, selected: [...selected.values()] };
}
export function requireIdenticalScans(reports: readonly ScanReport[], comparison: ReturnType<typeof compareScans>) {
  if (reports.length !== 2) throw Error('Same-runtime gate requires exactly two scans');
  const first = reports[0];
  const expected = cases.flatMap(c => Array.from({length:c.count}, (_,sample)=>[c.id,c.mode,sample]));
  for (const report of reports) {
    if (canonical(report.environment) !== canonical(first.environment) ||
        !(['platform','arch','node','v8'] as const).every(key => typeof report.environment?.[key] === 'string' && report.environment[key]))
      throw Error('Same-runtime gate requires matching platform, architecture, Node and V8');
    if (canonical(report.rows.map(row=>[row.id,row.mode,row.sample])) !== canonical(expected))
      throw Error('Same-runtime gate requires all 640 fixed samples in order');
    for (const row of report.rows) {
      if (!row.result || row.resultHash !== hash(row.result) || canonical(row.outcome) !== canonical(outcome(row.result)))
        throw Error('Invalid scan result evidence for '+row.id+':'+row.sample);
    }
  }
  if (comparison.pairs.some(pair=>Object.values(pair.changes).some(change=>change.resultDifferences || change.outcomeDifferences)))
    throw Error('Same-runtime battle determinism failed');
}
export function compareTraces(reports: readonly ScanReport[]) {
  if (reports.length < 2) throw Error('Need at least two traces');
  const first = reports[0], pairs = [];
  for (const r of reports) {
    if (reportPathMode(r) !== reportPathMode(first)) throw Error('Incompatible trace path modes');
    if (r.commit !== first.commit || r.dirty || first.dirty || r.schema !== first.schema ||
        canonical(r.rows.map(x => [x.id, x.sample, x.input])) !== canonical(first.rows.map(x => [x.id, x.sample, x.input])))
      throw Error('Incompatible trace inputs');
  }
  for (let i = 0; i < reports.length; i++) for (let j = i + 1; j < reports.length; j++) {
    const a = reports[i], b = reports[j];
    pairs.push({ a: a.environment, b: b.environment, waves: a.rows.map((x, k) => {
      const y = b.rows[k], left = new Map(x.frames), right = new Map(y.frames);
      const frames = [...new Set([...left.keys(), ...right.keys()])].sort((p,q) => p-q);
      const frame = frames.find(f => canonical(left.get(f)) !== canonical(right.get(f)));
      return { id: x.id, sample: x.sample, firstObservedFrame: frame ?? null,
        left: frame === undefined ? null : left.get(frame) ?? null,
        right: frame === undefined ? null : right.get(frame) ?? null,
        sameResult: x.resultHash === y.resultHash };
    }) });
  }
  return { schema: 1, commit: first.commit, ...modeMetadata(reportPathMode(first)), pairs };
}
export function engine(root: string) {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = git(['rev-parse', 'HEAD']), dirty = Boolean(git(['status', '--porcelain']));
  if (dirty) throw Error('Engine worktree must be clean; write reports outside it');
  const planner = path.join(root, 'defense-planner');
  type Battle = typeof import('../src/simulation/battle.ts').default;
  type Stability = typeof import('../src/evaluation/stability.ts').default;
  // The diagnostic workflow pins a pre-CommonJS engine. Its scripts register
  // globals in order, unlike the later JS and TS modules used by normal CI.
  if (commit === '025e4d9570dc8b85b8de16011eb5089731adf831') {
    for (const file of ['data/data.js', 'data/terrain-data.js', 'simulation/battle.js', 'evaluation/stability.js'])
      requireEngine(path.join(planner, 'src', file));
    const { Battle: B, Stability: S } = globalThis as typeof globalThis & { Battle?: Battle; Stability?: Stability };
    if (typeof B?.simulate !== 'function' || typeof S?.prepareTraceReview !== 'function')
      throw Error('Pinned diagnostic engine failed to initialize');
    return { planner, commit, dirty, B, S };
  }
  const battle = path.join(planner, 'src/simulation/battle.ts');
  const B = requireEngine(fs.existsSync(battle) ? battle : path.join(planner, 'src/simulation/battle.js')) as Battle;
  const stability = path.join(planner, 'src/evaluation/stability.ts');
  const S = requireEngine(fs.existsSync(stability) ? stability : path.join(planner, 'src/evaluation/stability.js')) as Stability;
  return { planner, commit, dirty, B, S };
}
function run(root: string, selection: readonly SelectedWave[] | null, trace = false, emitEvent?: (event: BattleEvent & SelectedWave) => void, pathMode: BattlePathMode = 'static') {
  if (pathMode !== 'static' && pathMode !== 'dynamic') throw Error('Invalid --path-mode');
  const { planner, commit, dirty, B, S } = engine(root);
  if (pathMode === 'dynamic' && !B.pathModes?.includes(pathMode))
    throw Error('Engine does not support dynamic path mode');
  const rows: ScanRow[] = [];
  for (const c of cases) {
    const board = JSON.parse(fs.readFileSync(path.join(planner,'layouts',c.file),'utf8')) as EvaluationBoard;
    const { plan, waves } = S.prepareTraceReview(board,c.mode,c.count);
    if (waves.length !== c.count) throw Error('Unexpected sample count for '+c.id);
    for (const [sample, {order,config: original}] of waves.entries()) {
      if (selection && !selection.some(x=>x.id===c.id&&x.sample===sample)) continue;
      const config: BattleConfig = pathMode === 'dynamic' ? {...original,pathMode} : original;
      const input = hash({board,order,config});
      const result = B.simulate(plan,order,config);
      const row: ScanRow = { id:c.id, mode:c.mode, sample, input, outcome:outcome(result), resultHash:hash(result), result:snapshotResult(result) as OutcomeInput };
      if(trace) {
        const frames = new Map<number, { hash: ReturnType<typeof crypto.createHash>; count: number }>();
        const observed = B.simulate(plan,order,{...config,traceInterval:1,traceProjectiles:true,onEvent(event) {
          let f=frames.get(event.frame);
          if(!f) frames.set(event.frame,f={hash:crypto.createHash('sha256'),count:0});
          f.hash.update(canonical(event)+'\n');f.count++;
          emitEvent?.({id:c.id,sample,...event} as BattleEvent & SelectedWave);
        }});
        if(hash(observed)!==row.resultHash) throw Error('Trace changed result for '+c.id+':'+sample);
        row.frames=[...frames].map(([frame,f]): [number, FrameDigest]=>[frame,{count:f.count,hash:f.hash.digest('hex')}]).sort((a,b)=>a[0]-b[0]);
      }
      rows.push(row);
    }
  }
  if(selection && rows.length!==selection.length) throw Error('Invalid or duplicate trace selection');
  return {schema:1,commit,dirty,...modeMetadata(pathMode),environment:{platform:process.platform,arch:process.arch,node:process.version,v8:process.versions.v8},rows};
}
function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    'engine-root':{type:'string',default:path.resolve(path.dirname(filename),'../..')},output:{type:'string'},
    compare:{type:'boolean'},'compare-traces':{type:'boolean'},'require-identical':{type:'boolean'},'compare-versions':{type:'boolean'},selection:{type:'string'},
    case:{type:'string'},sample:{type:'string'},events:{type:'string'},'path-mode':{type:'string'}
  }});
  const read = (p: string): unknown => JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  let result: unknown;
  let strict: { reports: ScanReport[]; comparison: ReturnType<typeof compareScans> } | undefined;
  if(values['compare-versions'] && (!values.compare || values['compare-traces']))
    throw Error('--compare-versions requires --compare');
  if(values['require-identical'] && (!values.compare || values['compare-traces']))
    throw Error('--require-identical requires --compare');
  if(values.compare||values['compare-traces']) {
    if (values['path-mode'] !== undefined) throw Error('Comparison reads path mode from reports');
    const reports = positionals.map(read) as ScanReport[];
    if (values.compare) {
      const comparison = compareScans(reports, {crossVersion:values['compare-versions']});
      result = comparison;
      if (values['require-identical'] || values['compare-versions']) strict = { reports, comparison };
    } else result = compareTraces(reports);
  } else {
    const selectedReport=values.selection?read(values.selection) as { selected: SelectedWave[]; pathMode?: BattlePathMode }:null;
    const selection=selectedReport?selectedReport.selected:values.case!==undefined?
      [{id:values.case,sample:Number(values.sample)}]:null;
    const pathMode=values['path-mode'] ?? (selectedReport ? reportPathMode(selectedReport) : 'static');
    if (selectedReport && pathMode !== reportPathMode(selectedReport))
      throw Error('Selection path mode does not match --path-mode');
    if (pathMode !== 'static' && pathMode !== 'dynamic') throw Error('Invalid --path-mode');
    const fd=values.events?fs.openSync(values.events,'w'):null;
    try{result=run(path.resolve(values['engine-root']),selection,Boolean(selection),fd===null?undefined:e=>fs.writeSync(fd,JSON.stringify(e)+'\n'),pathMode);}
    finally{if(fd!==null)fs.closeSync(fd);}
  }
  const json=JSON.stringify(result,null,2)+'\n';
  if(values.output)fs.writeFileSync(values.output,json);else process.stdout.write(json);
  if (strict) requireIdenticalScans(strict.reports, strict.comparison);
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {try{main()}catch(e){console.error(e instanceof Error ? e.stack : e);process.exitCode=1;}}
