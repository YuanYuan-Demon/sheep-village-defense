import { parseArgs } from 'node:util';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createOutput } from './benchmark-output.ts';
import { isMainThread } from 'node:worker_threads';
import { runJobs, runWorker, resolveJobs } from './benchmark-parallel.ts';
import B from '../src/simulation/battle.ts';
import S from '../src/evaluation/stability.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { SearchBoard, SearchCaps, SearchResult } from '../src/evaluation/search-orchestration.ts';
import type { ReviewReport } from '../src/evaluation/formal-review.ts';
import type { EvaluationStats } from '../src/evaluation/evaluation-stats.ts';
import type { TerminationPolicy } from '../src/simulation/battle-contracts.ts';

const filename = fileURLToPath(import.meta.url);
const directory = path.dirname(filename);
const requireFixture = createRequire(import.meta.url);
type Mode = 'timed' | 'economy' | 'review';
type RequiredCaps = SearchCaps & { samples: number; randomBossSamples: number; bossSamples: number };
type CaseSpec = { map: string; fixture: string; useFixture?: boolean; caps: RequiredCaps };
type LayoutFixture = EvaluationBoard & { limits: RequiredCaps };
export type BenchmarkOptions = {
  help?: false; case: string; seconds: number; repeat: number; jobs: number | 'auto'; seed: number;
  mode: Mode; termination: TerminationPolicy; strategy: 'adaptive' | 'legacy'; cost: 'time' | 'work';
  samples?: number; 'random-boss-samples'?: number; 'boss-samples'?: number;
  'disable-ucb': boolean; 'disable-time-reward': boolean; 'disable-dynamic-destroy': boolean; 'disable-escape': boolean;
  'no-profile': boolean; 'output-dir': string; 'no-save': boolean; jsonl: boolean;
};
type LayoutStatus = 'verified-target' | 'verified-below-target' | 'unverified' | 'none';
type Output = { saveLayout: (name: string, repetition: number, layout: unknown) => string | null };
type Task = { name: string; repetition: number; index: number };
export type BenchmarkWorkerRequest = { task: Task; options: BenchmarkOptions };
export type BenchmarkWorkerResult = { record: Awaited<ReturnType<typeof run>>; layout: unknown };

const cases: Record<string, CaseSpec> = {
  'aiyier-32w': { map: 'm5', fixture: '../layouts/艾伊尔村-玩家-稳定挂机-32w.json', useFixture: true,
    caps: { silver: 378716, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'andiya-10w': { map: 'm3', fixture: '../layouts/安蒂亚村-玩家-严谨挂机-10w.json', useFixture: true,
    caps: { silver: 105196, supports: false, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'kaxi-22k': { map: 'm2A', fixture: '../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json',
    caps: { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 }, supports: false,
      samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'kaxi-22k-large': { map: 'm2A', fixture: '../layouts/卡西村-红绿蓝各两颗以内-挂机阵.json',
    caps: { silver: 22000, gems: { hong2: 2, lv2: 2, lan2: 2 }, supports: false,
      samples: 2048, randomBossSamples: 256, bossSamples: 128 } },
  'hululu-70k': { map: 'm2B', fixture: '../layouts/呼噜噜村-玩家挂机阵6w.json', useFixture: true,
    caps: { silver: 70000, supports: false, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'lapas-102w': { map: 'm6', fixture: '../layouts/拉帕斯村-玩家-普通挂机-102w.json', useFixture: true,
    caps: { silver: 1080075, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'wolf-swamp-28w': { map: 'm0A', fixture: '../layouts/沃夫沼泽-玩家-普通挂机-28w.json', useFixture: true,
    caps: { silver: 318802, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'maien-mine-46w': { map: 'm0B', fixture: '../layouts/麦恩矿山-玩家-严谨挂机-46w.json', useFixture: true,
    caps: { silver: 519241, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'flame-furnace-144w': { map: 'm0E', fixture: '../layouts/烈焰熔炉-玩家-严谨挂机-144w.json', useFixture: true,
    caps: { silver: 1493857, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'silver-snake-169w': { map: 'm0D', fixture: '../layouts/银蛇之巅-玩家-稳定挂机-169w.json', useFixture: true,
    caps: { silver: 1747933, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'hook-factory-90w': { map: 'm12B', fixture: '../layouts/虎克工厂-玩家-稳定挂机-90w.json', useFixture: true,
    caps: { silver: 959436, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'life-forest-398w': { map: 'm0J', fixture: '../layouts/生命森林-玩家-稳定挂机-398w.json', useFixture: true,
    caps: { silver: 4001853, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'fengwei-20w': { map: 'm2Bw4', fixture: '../layouts/枫威瀑布-玩家-普通挂机-20w.json', useFixture: true,
    caps: { silver: 211260, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
  'xiangshu-914w': { map: 'm888', fixture: '../layouts/香树镇-玩家-严谨挂机-914w.json', useFixture: true,
    caps: { silver: 9195138, supports: true, samples: 512, randomBossSamples: 128, bossSamples: 64 } },
};

// Keep historical workloads unchanged, and offer a balanced cross-region
// suite without repeating the same map for different sample sizes.
const groups = {
  group1: ['lapas-102w', 'wolf-swamp-28w'],
  group2: ['flame-furnace-144w', 'silver-snake-169w'],
  group3: ['hook-factory-90w', 'life-forest-398w'],
  group4: ['fengwei-20w', 'xiangshu-914w'],
};
const suites: Record<string, string[]> = {
  ...groups,
  core: Object.values(groups).flat(),
  historical: ['aiyier-32w', 'andiya-10w', 'kaxi-22k', 'kaxi-22k-large', 'hululu-70k'],
  extended: ['maien-mine-46w'],
  all: Object.keys(cases),
  calibration: Object.keys(cases).filter(name => name !== 'kaxi-22k-large'),
};

export function selectCases(name: string) {
  if (Object.hasOwn(suites, name)) return [...suites[name]];
  if (Object.hasOwn(cases, name)) return [name];
  throw new Error('Unknown --case');
}

export function parse(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    case: { type: 'string', default: 'kaxi-22k' },
    seconds: { type: 'string', default: '60' },
    repeat: { type: 'string', default: '1' },
    jobs: { type: 'string', default: '1' },
    seed: { type: 'string', default: '12345' },
    mode: { type: 'string', default: 'timed' },
    termination: { type: 'string', default: 'adaptive' },
    strategy: { type: 'string', default: 'adaptive' },
    cost: { type: 'string', default: 'time' },
    samples: { type: 'string' },
    'random-boss-samples': { type: 'string' },
    'boss-samples': { type: 'string' },
    'disable-ucb': { type: 'boolean', default: false },
    'disable-time-reward': { type: 'boolean', default: false },
    'disable-dynamic-destroy': { type: 'boolean', default: false },
    'disable-escape': { type: 'boolean', default: false },
    'no-profile': { type: 'boolean', default: false },
    'output-dir': { type: 'string', default: path.join(directory, '..', 'benchmark-results') },
    'no-save': { type: 'boolean', default: false },
    jsonl: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return { ...values, help: true as const };
  const integer = (key: string, value: string | undefined, min: number, max: number): number => {
    if (value === undefined || !/^\d+$/.test(value) || !Number.isInteger(Number(value)) || Number(value) < min || Number(value) > max)
      throw Error('Invalid --' + key);
    return Number(value);
  };
  const seconds = integer('seconds', values.seconds, 1, S.maxSearchSeconds);
  const repeat = integer('repeat', values.repeat, 1, 100);
  const seed = integer('seed', values.seed, 0, 0xffffffff);
  const jobs = values.jobs === 'auto' ? 'auto' : integer('jobs (1–256 or auto)', values.jobs, 1, 256);
  const { mode, termination, strategy, cost } = values;
  selectCases(values.case);
  if (mode !== 'timed' && mode !== 'economy' && mode !== 'review') throw new Error('Invalid --mode');
  if (termination !== 'adaptive' && termination !== 'legacy') throw new Error('Invalid --termination');
  if ((values.case === 'calibration' || termination === 'legacy') && mode !== 'review')
    throw new Error('Calibration and legacy termination require --mode review');
  if ((strategy !== 'adaptive' && strategy !== 'legacy') || (cost !== 'time' && cost !== 'work')) throw new Error('Invalid ALNS strategy/cost');
  const sampleCount = (key: 'samples' | 'random-boss-samples' | 'boss-samples') =>
    values[key] === undefined ? undefined : integer(key, values[key], key === 'samples' ? 1 : 0, S.maxSamples);
  const options: BenchmarkOptions = { ...values, seconds, repeat, seed, jobs, mode, termination, strategy, cost,
    help: values.help, samples: sampleCount('samples'), 'random-boss-samples': sampleCount('random-boss-samples'),
    'boss-samples': sampleCount('boss-samples') };
  return options;
}

export function workload(name: string, mode: Mode) {
  const spec = cases[name];
  const fixture = structuredClone(requireFixture(spec.fixture) as LayoutFixture);
  const board = mode === 'review' || spec.useFixture ? fixture : S.loadBoard(spec.map);
  const caps: RequiredCaps = { ...spec.caps, gems: spec.caps.gems ?? fixture.limits.gems };
  if (mode === 'review') caps.silver = Math.max(caps.silver, B.budget(board.cells).total);
  return { board: { ...board, limits: caps }, caps };
}

export function summary(report: ReviewReport | null) {
  const mode = (stats: EvaluationStats | null) => stats && { waves: stats.waves, wins: stats.wins, leaks: stats.leaks,
    pending: stats.pending, bossLeaks: stats.bossLeaks, leakHP: stats.leakHP,
    pendingUnits: stats.pendingUnits, pendingBosses: stats.pendingBosses, pendingHP: stats.pendingHP,
    pendingProgress: stats.pendingProgress, frameLimitWaves: stats.frameLimitWaves,
    noProgressWaves: stats.noProgressWaves, extendedWaves: stats.extendedWaves,
    extendedFrames: stats.extendedFrames, simulatedFrames: stats.simulatedFrames,
    longestBattleFrames: stats.longestBattleFrames };
  return report ? { ordinary: mode(report.stats), randomBoss: mode(report.randomBoss.stats), boss: mode(report.boss.stats) } : null;
}

export async function run(name: string, options: BenchmarkOptions, repetition: number, output?: Output | null) {
  const { board, caps } = workload(name, options.mode);
  const target = .99;
  for (const [option, key] of [['samples', 'samples'], ['random-boss-samples', 'randomBossSamples'], ['boss-samples', 'bossSamples']] as const) {
    const value = options[option];
    if (value !== undefined) caps[key] = value;
  }
  Object.assign(caps, { searchSeconds: options.seconds, searchSeed: options.seed, profile: !options['no-profile'],
    alnsStrategy: options.strategy, alnsCost: options.cost,
    alnsAblation: { ucb: !options['disable-ucb'], timeReward: !options['disable-time-reward'],
      dynamicDestroy: !options['disable-dynamic-destroy'], escape: !options['disable-escape'] } });
  board.limits = caps;
  // process.cpuUsage includes all worker threads. In parallel, use thread CPU
  // accounting when the installed Node version supports it; never attribute
  // process-wide CPU usage to an individual map.
  const cpuUsage = isMainThread ? process.cpuUsage.bind(process)
    : typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage.bind(process) : null;
  const cpu = cpuUsage?.();
  const cpuScope = isMainThread ? 'process' : cpuUsage ? 'thread' : 'unavailable';
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const result: Omit<SearchResult, 'tested'> & { tested?: number } = options.mode === 'review'
    ? { board, review: await S.evaluateLayout(board, undefined, { terminationPolicy: options.termination }) }
    : await S.search({ ...board, searchMode: options.mode }, caps, target);
  const elapsedMs = performance.now() - started;
  const cpuTime = cpuUsage?.(cpu);
  const budget = result.board ? B.budget(result.board.cells) : null;
  const cost = budget?.total ?? null;
  if (result.board) assert.ok(S.withinBudget(B.budget(result.board.cells), caps), 'over budget');
  const report = summary(result.review);
  if (report) {
    assert.ok(report.ordinary);
    assert.equal(report.ordinary!.waves, caps.samples);
    assert.equal(report.randomBoss?.waves ?? 0, caps.randomBossSamples);
    assert.equal(report.boss?.waves ?? 0, caps.bossSamples);
  }
  const timed = result.timed ?? null;
  const metTarget = report ? report.ordinary!.wins / report.ordinary!.waves >= target
    && [report.randomBoss, report.boss].every(stats => !stats || stats.wins === stats.waves) : null;
  let layoutFile: string | null = null;
  if (output && result.board) {
    const { searchMode, searchReference, report: oldReport, ...layout } = result.board as SearchBoard & { report?: unknown };
    const exported = { ...layout, schema: 2, limits: { ...caps, target: target * 100 },
      report: result.review ? { map: layout.scenario.map, score: layout.scenario.score, difficulty: 1.3,
        ...result.review, terminationPolicy: options.termination ?? 'adaptive',
        tested: result.tested, timed: timed && { ...timed, profile: undefined },
        budget: B.budget(layout.cells, layout.baseline), ground: S.routeMetrics(layout) } : null };
    layoutFile = output.saveLayout(name, repetition, exported);
  }
  return { type: 'run' as const, case: name, repetition, mode: options.mode, target, caps,
    map: board.scenario.map, fixture: cases[name].fixture, terminationPolicy: options.termination ?? 'adaptive',
    initialCost: B.budget(board.cells).total, startedAt, elapsedMs,
    cpuMs: cpuTime ? (cpuTime.user + cpuTime.system) / 1000 : null, cpuScope,
    cost, panelCost: budget?.panelCost ?? null, report, timed, completeReview: Boolean(report), metTarget,
    layoutStatus: (!result.board ? 'none' : !report ? 'unverified' : metTarget ? 'verified-target' : 'verified-below-target') as LayoutStatus, layoutFile,
    reviewWavesPerSecond: (timed ? timed.reviewWaves : report ?
      report.ordinary!.waves + (report.randomBoss?.waves ?? 0) + (report.boss?.waves ?? 0) : 0) / (elapsedMs / 1000),
    completeReviewsPerMinute: timed ? timed.reviewed / (elapsedMs / 60000) : null };
}

// Default console output is human-readable and deliberately excludes profile
// details; the same complete record is still written to the JSONL archive.
type ConsoleRecord = { type: 'environment' } | { type: 'error'; case: string; message: string } |
  { type: 'run'; case: string; elapsedMs: number; layoutStatus: LayoutStatus; cost: number | null };
export function consoleLine(record: ConsoleRecord) {
  if (record.type === 'environment') return null;
  if (record.type === 'error') return record.case + ' 失败：' + record.message;
  if (record.type !== 'run') return null;
  const status = { 'verified-target': '已达标', 'verified-below-target': '已复测未达标',
    unverified: '未完成复测', none: '无合法阵容' }[record.layoutStatus];
  const cost = record.cost == null ? '' : ' | 实际造价 ' + record.cost;
  return record.case + ' 完成 | ' + (record.elapsedMs / 1000).toFixed(1) + ' 秒 | ' + status + cost;
}

async function main(argv = process.argv.slice(2)) {
  const options = parse(argv);
  if (options.help) {
    console.log('npm run benchmark -- --case <name|core|group1|group2|group3|group4|historical|extended|all|calibration> --seconds 60 --repeat 3 [--jobs 1|auto|N] --seed 12345 --mode timed|economy|review [--termination adaptive|legacy (review only for legacy)] [--strategy adaptive|legacy] [--cost time|work] [--samples N --random-boss-samples N --boss-samples N] [--disable-ucb] [--disable-time-reward] [--disable-dynamic-destroy] [--disable-escape] [--no-profile] [--output-dir PATH] [--no-save] [--jsonl]');
    console.log('用例：' + Object.keys(cases).join(', '));
    for (const [name, selected] of Object.entries(suites)) console.log(name + ': ' + selected.join(', '));
    return;
  }
  let gitCommit: string | null = null, gitDirty: boolean | null = null;
  try {
    const git = (args: string[]) => execFileSync('git', args, {
      cwd: path.join(directory, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    gitCommit = git(['rev-parse', 'HEAD']);
    gitDirty = Boolean(git(['status', '--porcelain']));
  } catch { /* Benchmark also supports exported source without Git. */ }
  const selected = selectCases(options.case);
  const tasks = selected.flatMap(name => Array.from({ length: options.repeat }, (_, i) => ({ name, repetition: i + 1 })))
    .map((task, index) => ({ ...task, index: index + 1 }));
  const availableParallelism = os.availableParallelism();
  const jobs = resolveJobs(options.jobs, tasks.length, availableParallelism);
  const output = options['no-save'] ? null : createOutput(path.resolve(options['output-dir']), options);
  const emit = (record: ConsoleRecord & Record<string, unknown>) => {
    output?.append(record);
    const line = options.jsonl ? JSON.stringify(record) : consoleLine(record);
    if (line !== null) console.log(line);
  };
  if (output) console.error('基准结果目录：' + output.dir);
  if (!options.jsonl) console.log('并发任务：' + jobs + ' / ' + tasks.length + ' 个用例');
  emit({ type: 'environment', schema: 2, gitCommit, gitDirty, node: process.version, platform: process.platform,
    arch: process.arch, cpu: os.cpus()[0]?.model ?? null, logicalCpus: os.cpus().length, options,
    availableParallelism, jobs, taskCount: tasks.length, outputDir: output?.dir ?? null });
  let completed = 0;
  await runJobs(tasks, jobs, async task => {
    if (jobs === 1) return { record: await run(task.name, options, task.repetition, output), layout: null };
    return runWorker<BenchmarkWorkerResult>(path.join(directory, 'benchmark-worker.ts'), { task, options } satisfies BenchmarkWorkerRequest);
  }, {
    onStart(task) {
      if (!options.jsonl) console.log('[' + task.index + '/' + tasks.length + '] ' + task.name
        + (options.repeat > 1 ? ' #' + task.repetition : '') + ' 开始');
    },
    onComplete(task, { record, layout }) {
      // Only the coordinator writes files. Worker results are independent and
      // the archive is appended in completion order, with a stable task index.
      if (output && layout) record.layoutFile = output.saveLayout(task.name, task.repetition, layout);
      emit({ ...record, jobs, taskIndex: task.index });
      completed++;
    },
    onError(task, error) {
      emit({ type: 'error', case: task.name, repetition: task.repetition, taskIndex: task.index, jobs, message: error instanceof Error ? error.message : String(error) });
    },
  });
  if (!options.jsonl) console.log('全部完成：' + completed + '/' + tasks.length + ' 个用例。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === filename) main().catch(error => { console.error(error); process.exitCode = 1; });
