// Local, native Node paired review. Never alters fixtures, wave counts or engine.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseIndex, counts, manualBossOption, manualBossArgs, manualBossPolicy, meetsIdleTarget, bossFocusForSample } from './player-calibration.ts';
import type { PlayerEntry, LayoutFixture } from './player-calibration.ts';
import { hash, canonical, outcome } from './battle-determinism.ts';
import type { Environment } from './battle-determinism.ts';
import type { ReviewMode } from '../src/evaluation/formal-review.ts';
import type { BattlePathMode } from '../src/simulation/battle-contracts.ts';

const filename = fileURLToPath(import.meta.url), directory = path.dirname(filename);
const requireEngine = createRequire(import.meta.url);
type Side = BattlePathMode;
type BattleEvidence = { resultHash: string; outcome: ReturnType<typeof outcome>; pendingUnits: number; leakHP: number };
type PairRow = { sample: number; input: string; static: BattleEvidence; dynamic: BattleEvidence };
type SampleInterval = { start: number; end: number };
type Task = SampleInterval & { id: string; mode: ReviewMode; inputs: string[]; manifestHash: string; key: string; file: string };
type Checkpoint = SampleInterval & { id: string; mode: ReviewMode; manifestHash: string; rows: PairRow[]; checksum: string };
type Metadata = ReturnType<typeof prepare>['metadata'];
type Manifest = { schema: number; commit: string; toolHash: string; environment: Environment; counts: typeof counts;
  chunkSize: number; terminationPolicy: string; manualBossEnabled: boolean;
  layouts: (PlayerEntry & { families: Record<ReviewMode, Metadata> })[] };
type FamilySummary = { requested: number; available: number; unavailable: Metadata['unavailable']; seed: Metadata['seed']; control: string;
  completed: number; complete: boolean; static: ReturnType<typeof summarize>; dynamic: ReturnType<typeof summarize> };
const modeNames = ['ordinary', 'randomBoss', 'boss'] as const;
const sideNames = ['static', 'dynamic'] as const;
const runChild = promisify(execFile);
const modes = { ordinary: counts.samples, randomBoss: counts.randomBossSamples, boss: counts.bossSamples };
const chunkSize = 16;
const defaultRoot = path.resolve(directory, '../..');

export function chunks(n: number): SampleInterval[] {
  return Array.from({ length: Math.ceil(n / chunkSize) }, (_, i) => ({
    start: i * chunkSize, end: Math.min(n, (i + 1) * chunkSize),
  }));
}
export function selectEntries<T extends { id: string }>(entries: T[], cases?: string) {
  if (!cases) return entries;
  const ids = cases.split(',');
  if (new Set(ids).size !== ids.length || ids.some(id => !entries.some(e => e.id === id)))
    throw Error('Unknown or duplicate --case ID');
  return ids.map(id => entries.find(e => e.id === id)!);
}
function loadEngine(root: string, manualBossEnabled: boolean) {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = git(['rev-parse', 'HEAD']);
  if (git(['status', '--porcelain', '--untracked-files=all'])) throw Error('Engine worktree must be clean');
  const planner = path.join(root, 'defense-planner');
  const battle = path.join(planner, 'src/simulation/battle.ts');
  const B = requireEngine(fs.existsSync(battle) ? battle : path.join(planner, 'src/simulation/battle.js')) as typeof import('../src/simulation/battle.ts').default;
  const stability = path.join(planner, 'src/evaluation/stability.ts');
  const S = requireEngine(fs.existsSync(stability) ? stability : path.join(planner, 'src/evaluation/stability.js')) as typeof import('../src/evaluation/stability.ts').default;
  if (!B.pathModes?.includes('dynamic') || !S.prepareTraceReview) throw Error('Unsupported engine');
  const entries = parseIndex(fs.readFileSync(path.join(planner, 'layouts', '玩家布局总索引.md'), 'utf8'));
  return { root, planner, commit, B, S, entries, git, manualBossEnabled };
}
export function prepare(engine: ReturnType<typeof loadEngine>, entry: PlayerEntry, mode: ReviewMode) {
  const { B, S, planner } = engine;
  const fixture = JSON.parse(fs.readFileSync(path.join(planner, 'layouts', entry.file), 'utf8')) as LayoutFixture;
  if (fixture.schema !== 2 || !fixture.scenario || !fixture.limits) throw Error('Invalid layout: ' + entry.id);
  const board = { ...fixture, limits: { ...fixture.limits, ...counts } };
  const routes = S.canEvaluate(board);
  if (!S.validateCandidate(board, board.limits, () => true, () => routes))
    throw Error('Layout fails hard constraints: ' + entry.id);
  const budget = B.budget(board.cells);
  const review = S.prepareTraceReview(board, mode, modes[mode], { terminationPolicy: 'adaptive' });
  if (review.waves.length !== modes[mode] && !(review.waves.length === 0 && review.unavailableReason))
    throw Error('Unexpected sample count: ' + entry.id + '/' + mode);
  if (!review.waves.length && mode === 'ordinary') throw Error('Missing ordinary waves');
  const control = engine.manualBossEnabled && entry.scope === 'reported-idle' && mode !== 'ordinary' ? manualBossPolicy : 'auto';
  // The click phase depends on the absolute sample, including after resume.
  const inputs = review.waves.map(({ order, config }, sample) => control === 'auto'
    ? hash({ board, order, config }) : hash({ board, order, config, control, sample }));
  return { board, ...review, inputs, metadata: {
    map: board.scenario.map, score: board.scenario.score, cost: budget.total, panelCost: budget.panelCost,
    fixtureHash: hash(fixture), seed: review.seed, unavailable: review.unavailableReason, inputs, control,
  } };
}
export function evaluateChunk(engine: ReturnType<typeof loadEngine>, entry: PlayerEntry, mode: ReviewMode, start: number, end: number): PairRow[] {
  const review = prepare(engine, entry, mode);
  if (!chunks(review.waves.length).some(c => c.start === start && c.end === end))
    throw Error('Invalid sample interval');
  return review.waves.slice(start, end).map(({ order, config }, i) => {
    const selectFocus = review.metadata.control === manualBossPolicy ? bossFocusForSample(start + i) : undefined;
    const evaluate = (pathMode: Side): BattleEvidence => {
      const result = engine.B.simulate(review.plan, order, { ...config, pathMode, selectFocus });
      return { resultHash: hash(result), outcome: outcome(result),
        pendingUnits: result.pendingUnits ?? result.pending ?? 0, leakHP: result.leakHP ?? 0 };
    };
    return { sample: start + i, input: review.inputs[start + i], static: evaluate('static'), dynamic: evaluate('dynamic') };
  });
}
export function validateChunk(task: Pick<Task, 'id' | 'mode' | 'start' | 'end' | 'inputs' | 'manifestHash'>, checkpoint: Checkpoint) {
  const { id, mode, start, end, inputs, manifestHash } = task;
  if (!checkpoint || checkpoint.manifestHash !== manifestHash ||
      checkpoint.id !== id || checkpoint.mode !== mode || checkpoint.start !== start ||
      checkpoint.end !== end || !Array.isArray(checkpoint.rows) || checkpoint.rows.length !== end - start ||
      checkpoint.checksum !== hash(checkpoint.rows)) throw Error('Invalid checkpoint: ' + id + '/' + mode + '/' + start);
  for (const [i, row] of checkpoint.rows.entries()) {
    if (row.sample !== start + i || row.input !== inputs[start + i]) throw Error('Checkpoint input mismatch');
    for (const side of sideNames) {
      const r = row[side], o = r?.outcome;
      if (!r || !/^[a-f0-9]{64}$/.test(r.resultHash) || !o ||
          ![o.leaks, o.bossLeaks, o.pending, o.pendingBosses, r.pendingUnits, r.leakHP]
            .every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0) ||
          !(o.termination === 'complete' || o.termination === 'frame-limit' || o.termination === 'no-progress') ||
          (o.termination === 'complete') !== !o.pending)
        throw Error('Invalid battle outcome in checkpoint');
    }
  }
  return checkpoint.rows;
}
export function summarize(rows: readonly PairRow[], side: Side) {
  const result = { waves: rows.length, wins: 0, leaks: 0, bossLeaks: 0, leakHP: 0,
    pendingWaves: 0, pendingUnits: 0, pendingBosses: 0, frameLimitWaves: 0, noProgressWaves: 0 };
  for (const row of rows) {
    const r = row[side], o = r.outcome;
    result.wins += Number(!o.leaks && !o.pending);
    result.leaks += o.leaks; result.bossLeaks += o.bossLeaks; result.leakHP += r.leakHP;
    result.pendingWaves += Number(Boolean(o.pending));
    result.pendingUnits += r.pendingUnits; result.pendingBosses += o.pendingBosses;
    result.frameLimitWaves += Number(o.termination === 'frame-limit');
    result.noProgressWaves += Number(o.termination === 'no-progress');
  }
  return result;
}
export function target(families: Record<ReviewMode, FamilySummary>, side: Side) {
  if (modeNames.some(mode => !families[mode].complete || families[mode].unavailable)) return null;
  const [o, r, b] = modeNames.map(mode => families[mode][side]);
  return o.wins / o.waves >= .99 && r.wins === r.waves && b.wins === b.waves &&
    !o.pendingWaves && !r.pendingWaves && !b.pendingWaves;
}
function atomicWrite(file: string, value: unknown) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
function outside(root: string, dir: string) {
  const rel = path.relative(root, dir);
  return rel && (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel));
}
export function reportFor(manifest: Manifest, tasks: readonly Task[], cache: ReadonlyMap<string, PairRow[]>) {
  const layouts = manifest.layouts.map(layout => {
    const families = {} as Record<ReviewMode, FamilySummary>;
    for (const mode of modeNames) {
      const m = layout.families[mode], rows = tasks.filter(t => t.id === layout.id && t.mode === mode)
        .flatMap(t => cache.get(t.key) ?? []);
      families[mode] = { requested: modes[mode], available: m.inputs.length, unavailable: m.unavailable,
        seed: m.seed, control: m.control, completed: rows.length, complete: rows.length === m.inputs.length,
        static: summarize(rows, 'static'), dynamic: summarize(rows, 'dynamic') };
    }
    return { id: layout.id, title: layout.title, file: layout.file, scope: layout.scope,
      map: layout.families.ordinary.map, score: layout.families.ordinary.score,
      cost: layout.families.ordinary.cost, panelCost: layout.families.ordinary.panelCost,
      complete: Object.values(families).every(f => f.complete), families,
      idleMetTarget: { static: meetsIdleTarget(layout.scope, families.ordinary.static),
        dynamic: meetsIdleTarget(layout.scope, families.ordinary.dynamic) },
      metTarget: { static: target(families, 'static'), dynamic: target(families, 'dynamic') } };
  });
  const total = tasks.reduce((sum, t) => sum + t.end - t.start, 0);
  const completed = [...cache.values()].reduce((sum, rows) => sum + rows.length, 0);
  return { schema: 2, commit: manifest.commit, environment: manifest.environment,
    manualBossEnabled: manifest.manualBossEnabled, manifestHash: hash(manifest), total, completed, remaining: total - completed,
    completeLayouts: layouts.filter(l => l.complete).length, layouts };
}
export function markdown(report: ReturnType<typeof reportFor>) {
  const cell = (f: FamilySummary) => f.unavailable ? '不可用 (' + f.unavailable + ')' :
    f.static.wins + '→' + f.dynamic.wins + '/' + f.completed + (f.complete ? '' : ' (未完成)');
  return ['# 固定玩家布局配对验收', '', 'Engine: ' + report.commit,
    '配对样本: ' + report.completed + '/' + report.total + '；完整布局: ' +
      report.completeLayouts + '/' + report.layouts.length, '',
    '攻略挂机只看完整普通波。' + (report.manualBossEnabled
      ? '已开启 BOSS 手操模拟。两种寻路对挂机阵都按每个游戏秒最多一次的频率点名可见且离出口最近的 BOSS。'
      : 'BOSS 手操模拟已关闭。两种寻路均使用全自动战斗。'), '',
    '| ID | 布局 | BOSS 操作 | 普通零漏 | 随机BOSS零漏 | 关底零漏 |',
    '|---|---|---|---:|---:|---:|',
    ...report.layouts.map(l => '| ' + l.id + ' | ' + l.title.replace(/\|/g, '\\|') + ' | ' +
      (l.families.randomBoss.control === manualBossPolicy ? '手操模拟' : '自动') + ' | ' +
      modeNames.map(m => cell(l.families[m])).join(' | ') + ' |'), '',
    '未完成及不可用波型不计为达标；详细漏狼、BOSS、未结算及终止原因见 report.json。', ''].join('\n');
}
async function main(argv = process.argv.slice(2)) {
  const { values: v } = parseArgs({ args: argv, options: {
    'engine-root': { type: 'string', default: defaultRoot }, out: { type: 'string' },
    jobs: { type: 'string', default: String(Math.max(1, Math.floor(os.availableParallelism() * .75))) },
    case: { type: 'string' }, worker: { type: 'string' }, 'max-chunks': { type: 'string' }, ...manualBossOption,
  } });
  const root = fs.realpathSync(path.resolve(v['engine-root']));
  const engine = loadEngine(root, v['manual-boss']);
  if (v.worker) {
    const [id, mode, a, b, commit] = v.worker.split(':');
    const entry = engine.entries.find(e => e.id === id);
    if (!entry || (mode !== 'ordinary' && mode !== 'randomBoss' && mode !== 'boss') || engine.commit !== commit) throw Error('Invalid worker request');
    const rows = evaluateChunk(engine, entry, mode, Number(a), Number(b));
    if (engine.git(['rev-parse', 'HEAD']) !== engine.commit || engine.git(['status', '--porcelain', '--untracked-files=all']))
      throw Error('Engine changed during interval');
    console.log(JSON.stringify(rows));
    return;
  }
  const jobs = Number(v.jobs);
  if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 256 || !v.out)
    throw Error('Use --out <external-directory> [--jobs N] [--case ID,ID] [--engine-root path] [--manual-boss]');
  const maxChunks = v['max-chunks'] === undefined ? Infinity : Number(v['max-chunks']);
  if (maxChunks !== Infinity && (!Number.isSafeInteger(maxChunks) || maxChunks < 1) || v['max-chunks'] !== undefined && maxChunks === Infinity)
    throw Error('Invalid --max-chunks');
  const selected = new Set(selectEntries(engine.entries, v.case).map(e => e.id));
  const out = path.resolve(v.out);
  if (!outside(root, out)) throw Error('Output must be outside engine worktree');
  fs.mkdirSync(out, { recursive: true });
  if (!outside(root, fs.realpathSync(out))) throw Error('Output resolves inside engine worktree');
  const lock = path.join(out, '.lock');
  const fd = fs.openSync(lock, 'wx');
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, host: os.hostname() }));
  fs.closeSync(fd);
  try {
    const manifest: Manifest = { schema: 1, commit: engine.commit, toolHash: hash([filename, path.join(directory, 'player-calibration.ts'), path.join(directory, 'battle-determinism.ts')]
      .map(f => fs.readFileSync(f, 'utf8'))),
      environment: { node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch },
      counts, chunkSize, terminationPolicy: 'adaptive', manualBossEnabled: engine.manualBossEnabled,
      layouts: engine.entries.map(e => ({ ...e, families: Object.fromEntries(modeNames
        .map(mode => [mode, prepare(engine, e, mode).metadata])) as Record<ReviewMode, Metadata> })) };
    const manifestFile = path.join(out, 'manifest.json');
    if (fs.existsSync(manifestFile)) {
      if (canonical(read(manifestFile)) !== canonical(manifest)) throw Error('Manifest mismatch; use another output directory');
    } else atomicWrite(manifestFile, manifest);
    const manifestHash = hash(manifest), tasks: Task[] = [], cache = new Map<string, PairRow[]>();
    for (const l of manifest.layouts) for (const mode of modeNames)
      for (const range of chunks(l.families[mode].inputs.length)) {
        const key = l.id + '-' + mode + '-' + range.start;
        const task = { ...range, key, id: l.id, mode, inputs: l.families[mode].inputs,
          manifestHash, file: path.join(out, key + '.json') };
        tasks.push(task);
        if (fs.existsSync(task.file)) cache.set(key, validateChunk(task, read<Checkpoint>(task.file)));
      }
    const pendingTasks = tasks.filter(t => selected.has(t.id) && !cache.has(t.key));
    // Optional run budget only; never changes the manifest or formal sample counts.
    const queue = pendingTasks.slice(0, maxChunks);
    const total = queue.reduce((s, t) => s + t.end - t.start, 0);
    let next = 0, done = 0, failure: unknown, stopped = false;
    const started = Date.now();
    const stop = () => { stopped = true; console.error('Stopping after active intervals; checkpoints retained'); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    const publish = () => {
      const report = reportFor(manifest, tasks, cache);
      atomicWrite(path.join(out, 'report.json'), report);
      fs.writeFileSync(path.join(out, 'report.md'), markdown(report));
      return report;
    };
    async function lane() {
      while (!stopped && !failure && next < queue.length) {
        const t = queue[next++];
        try {
          const { stdout } = await runChild(process.execPath, [filename, '--engine-root', root,
            '--worker', [t.id, t.mode, t.start, t.end, engine.commit].join(':'), ...manualBossArgs(engine.manualBossEnabled)],
            { maxBuffer: 4 * 1024 * 1024 });
          const rows = JSON.parse(stdout) as PairRow[];
          const cp = { manifestHash, id: t.id, mode: t.mode, start: t.start, end: t.end,
            rows, checksum: hash(rows) };
          validateChunk(t, cp);
          atomicWrite(t.file, cp);
          cache.set(t.key, rows);
          done += rows.length;
          const rate = done / Math.max(.001, (Date.now() - started) / 1000);
          console.error(t.key + ': ' + done + '/' + total + ' new pairs; ' + rate.toFixed(2) +
            ' pairs/s; remaining ~' + Math.ceil((total - done) / rate) + 's');
        } catch (e) { failure ??= e; }
      }
    }
    try {
      publish();
      await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, lane));
      if (engine.git(['rev-parse', 'HEAD']) !== engine.commit || engine.git(['status', '--porcelain', '--untracked-files=all']))
        throw Error('Engine worktree changed during run; do not use these results');
      const report = publish();
      console.log(JSON.stringify({ commit: report.commit, completed: report.completed, remaining: report.remaining,
        manualBossEnabled: report.manualBossEnabled, completeLayouts: report.completeLayouts, output: out }));
      if (failure) throw failure;
      if (stopped) process.exitCode = 130;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally { fs.unlinkSync(lock); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) main().catch(e => { console.error(e instanceof Error ? e.stack : e); process.exitCode = 1; });
