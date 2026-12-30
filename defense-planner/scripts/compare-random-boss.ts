// Run from the candidate checkout. Only the baseline simulator scores the holdout.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { selectCases, workload, summary } from './benchmark.ts';
import type { BenchmarkWorkerResult } from './benchmark.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { ReviewReport } from '../src/evaluation/formal-review.ts';
import type { EvaluationStats } from '../src/evaluation/evaluation-stats.ts';
import type { WaveSample } from '../src/evaluation/wave-sampling.ts';
import { defenseObjective, weakestMode } from '../src/evaluation/defense-objective.ts';

const candidate = path.resolve(import.meta.dirname, '..');
// Both sides must include #163 and #164. A replay under the earlier poison
// or projectile rules cannot isolate the effect of search changes.
const baselineSHA = '312a7feff1353ae6fff835bd58b98bf8142457fc';
export const holdout = [0x13d687e1, 0x4cb28153, 0x999ea672];
const original = [12345, 42, 20261228, 314159, 27183], fresh = [739391, 853963, 961748];
const affected = ['wolf-swamp-28w', 'andiya-10w', 'maien-mine-46w', 'fengwei-20w'];
type Task = { group: string; name: string; seed: number; seconds: number };
type RunRecord = BenchmarkWorkerResult['record'] & { jobs: number };
type Layout = EvaluationBoard & { report: ReviewReport | null };
type Stats = Pick<EvaluationStats, 'wins' | 'waves' | 'bossLeaks' | 'leaks' | 'pending'>;
type Result = { formal: ReturnType<typeof score>; independent: ReturnType<typeof fourSegments>; mixedWins: boolean[][];
  failureCoverage: ReturnType<typeof failureCoverage> };
const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const exec = promisify(execFile);

// Compare two ways of summarizing the same completed review offline.
// Neither the selected waves nor the holdout are inputs to the solver.
function features(w: WaveSample, rule: number, entrances: number) {
  const i = w.randomBossIndex!;
  const lane = rule !== 0 && w.soloEntrance !== undefined ? w.soloEntrance
    : rule < 0 ? Math.floor((w.entranceRolls[i] ?? 0) * entrances)
    : Math.floor(i / (rule || 1)) % entrances;
  const species = w.order[i], route = species + '/' + lane, level = route + '/' + w.difficulty;
  return [species, route, level, level + '/' + Math.floor(3 * i / w.order.length)];
}

export function failureSlot(pool: readonly WaveSample[], wave: WaveSample, rule: number, entrances: number): number {
  if (wave.randomBossIndex === undefined || pool.includes(wave)) return -1;
  if (pool.length < 8) return pool.length;
  const keys = [...pool, wave].map(w => features(w, rule, entrances));
  // There are nine rows, so base 10 encodes lexicographic order. Discard
  // the newest row on ties. A new species can only displace a duplicate.
  const counts = new Map<string, number>();
  for (const row of keys) for (const k of row) counts.set(k, (counts.get(k) ?? 0) + 1);
  const redundancy = keys.map(row => row.reduce((n, k) => n * 10 + counts.get(k)!, 0));
  const index = redundancy.lastIndexOf(Math.max(...redundancy));
  return index === pool.length ? -1 : index;
}

export function failureCoverage(waves: readonly WaveSample[], wins: readonly boolean[], rule: number, entrances: number) {
  assert.equal(waves.length, wins.length);
  const failed = waves.filter((_, i) => !wins[i]);
  const diverse: WaveSample[] = [];
  for (const wave of failed) {
    const slot = failureSlot(diverse, wave, rule, entrances);
    if (slot >= 0) diverse[slot] = wave;
  }
  function describe(pool: WaveSample[]) {
    const keys = pool.map(w => features(w, rule, entrances));
    const [species, routes, levels, phases] = [0, 1, 2, 3].map(i => new Set(keys.map(k => k[i])).size);
    return { waves: pool.map(w => waves.indexOf(w) + 1), species, routes, levels, phases };
  }
  return { failed: failed.length, first: describe(failed.slice(0, 8)), diverse: describe(diverse) };
}

export function plan(suite: string, seconds?: number, seeds?: number[]) {
  const all = selectCases('calibration');
  const tasks: Task[] = [];
  function add(group: string, maps: string[], list: number[], duration: number) {
    list.forEach((seed, i) => {
      for (const name of i % 2 ? [...maps].reverse() : maps) tasks.push({ group, name, seed, seconds: duration });
    });
  }
  if (suite === 'report') {
    assert(!seconds && !seeds, 'report uses the five published defense groups');
    const slow = ['xiangshu-914w', 'silver-snake-169w', 'flame-furnace-144w'];
    add('main60', all, original, 60);
    add('fresh60', all, fresh, 60);
    add('regular180', all.filter(name => !slow.includes(name)), original.slice(0, 3), 180);
    add('slow420', slow, original.slice(0, 3), 420);
    add('fresh180', ['aiyier-32w', 'fengwei-20w', 'andiya-10w'], fresh, 180);
  } else {
    const names = suite === 'affected' ? affected : selectCases(suite);
    add(suite, names, seeds ?? [...original, ...fresh], seconds ?? 60);
  }
  return tasks;
}

export function score(modes: Stats[]) {
  assert.equal(modes.length, 3);
  for (const s of modes) assert(s.waves > 0 && s.wins >= 0 && s.wins <= s.waves);
  const { worst } = defenseObjective(modes, .99);
  return { modes, gapPP: worst * 100, passed: worst === 0, weakest: weakestMode(modes, .99) ?? null };
}

export function fourSegments(rows: Stats[][]) {
  assert.equal(rows.length, 3);
  const totals = rows.map(parts => {
    assert.equal(parts.length, 4);
    assert(parts.every(p => p.waves === parts[0].waves));
    const sum = (key: keyof Stats) => parts.reduce((n, p) => n + (p[key] ?? 0), 0);
    return { wins: sum('wins'), waves: sum('waves'), leaks: sum('leaks'), bossLeaks: sum('bossLeaks'), pending: sum('pending') };
  });
  const segments = rows[0].map((_, i) => score(rows.map(row => row[i])));
  return { ...score(totals), segments, segmentPasses: segments.filter(s => s.passed).length };
}

async function search(root: string, out: string, task: Task) {
  const { name, seed, seconds } = task;
  const { stdout } = await exec(process.execPath, ['scripts/benchmark.ts', '--case', name, '--mode', 'timed',
    '--strategy', 'adaptive', '--cost', 'time', '--termination', 'adaptive', '--jobs', '1',
    '--seconds', String(seconds), '--seed', String(seed), '--output-dir', out, '--jsonl'], { cwd: root });
  const [env, record] = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(env.type, 'environment');
  assert.equal(record.type, 'run');
  assert.equal(record.case, name);
  assert.equal(record.jobs, 1);
  assert.equal(record.mode, 'timed');
  assert.equal(record.terminationPolicy, 'adaptive');
  assert.equal(record.target, .99);
  assert.equal(record.caps.searchSeconds, seconds);
  assert.equal(record.caps.searchSeed, seed);
  const file = record.layoutFile && path.join(env.outputDir, record.layoutFile);
  const layout: Layout | null = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  assert.equal(Boolean(layout?.report), record.completeReview);
  return { record: record as RunRecord, layout, dir: env.outputDir, commit: env.gitCommit, dirty: env.gitDirty };
}

export async function referee(root: string) {
  const url = (file: string) => pathToFileURL(path.join(root, file)).href;
  const base: typeof import('./benchmark.ts') = await import(url('scripts/benchmark.ts'));
  const constraints: typeof import('../src/evaluation/board-constraints.ts') = await import(url('src/evaluation/board-constraints.ts'));
  const review: typeof import('../src/evaluation/formal-review.ts') = await import(url('src/evaluation/formal-review.ts'));
  const sampling: typeof import('../src/evaluation/wave-sampling.ts') = await import(url('src/evaluation/wave-sampling.ts'));
  const { maps, validateCandidate, hasRoutes, routeRequirements } = constraints;
  const { ordinary, randomBoss, boss } = review.reviewSeeds;
  const fixed = [ordinary, randomBoss, boss];
  assert.equal(new Set([...fixed, ...holdout]).size, 6);
  const samplers = [sampling.sampleWaves, sampling.sampleRandomBossWaves, sampling.sampleBossWaves];

  function inputs(name: string) {
    const input = base.workload(name, 'timed');
    assert.deepEqual(input, workload(name, 'timed'), 'input board or budget differs');
    return input;
  }

  // The same fixture and cells recur across seeds. Reuse only fully
  // checked results and still compare every exported formal report.
  const checkedLayouts = new Map<string, Result>();
  async function inspect(side: Awaited<ReturnType<typeof search>>, input: ReturnType<typeof inputs>) {
    const { layout, record: r } = side;
    const { board, caps } = input;
    const meta = { dir: path.basename(side.dir), commit: side.commit, dirty: side.dirty, elapsedMs: r.elapsedMs,
      cost: r.cost, panelCost: r.panelCost, tested: r.timed?.tested, reviewed: r.timed?.reviewed, status: r.layoutStatus };
    if (!layout) {
      assert.equal(r.layoutStatus, 'none');
      return { ...meta, result: null };
    }
    const map = maps[board.scenario.map], required = routeRequirements(map);
    const actual = { ...board, cells: layout.cells };
    for (const key of ['scenario', 'terrain', 'width', 'height', 'entry', 'exit', 'barrierCells'] as const)
      assert.deepEqual(layout[key], actual[key]);
    const valid = validateCandidate(actual, caps, routes => hasRoutes(routes, required));
    assert(valid, 'illegal layout');
    assert.equal(valid.budget.total, r.cost);
    assert.equal(valid.budget.panelCost, r.panelCost);
    if (!layout.report) {
      assert.equal(r.layoutStatus, 'unverified');
      return { ...meta, result: null };
    }
    assert.equal(layout.report.seed, ordinary.toString(16).padStart(8, '0'));
    assert.equal(layout.report.randomBoss.seed, randomBoss);
    assert.equal(layout.report.boss.seed, boss);
    assert.deepEqual(json(summary(layout.report)), r.report);
    const counts = [caps.samples, caps.randomBossSamples, caps.bossSamples];
    const reports = [layout.report.stats, layout.report.randomBoss.stats, layout.report.boss.stats];
    const key = JSON.stringify([r.case, counts, actual.cells]);
    const cached = checkedLayouts.get(key);
    if (cached) {
      assert.deepEqual(json(cached.formal.modes), reports);
      assert.equal(cached.formal.passed, r.metTarget);
      return { ...meta, result: cached };
    }
    const run = review.prepareEvaluator(actual, valid.routes);
    const formal: Stats[] = [], independent: Stats[][] = [];
    const mixedWins: boolean[][] = [[], []];
    let mixed: WaveSample[] = [];
    for (const [i, sample] of samplers.entries()) {
      const n = counts[i];
      const capture = (set: number) => i === 1 ? (_wave: unknown, test: { leaks: number; pending: number }) =>
        mixedWins[set].push(!test.leaks && !test.pending) : undefined;
      const official = sample(map, n, fixed[i]);
      if (i === 1) mixed = official;
      const replay = await run(official, undefined, undefined, undefined, capture(0));
      assert.equal(replay.waves, n);
      assert.deepEqual(json(replay), reports[i], 'formal replay mismatch');
      formal.push(replay);
      // Generate one continuous stream. Never restart the seed per segment.
      const waves = sample(map, n * 4, holdout[i]);
      assert.equal(waves.length, n * 4);
      const parts = [];
      for (let j = 0; j < 4; j++) parts.push(await run(waves.slice(j * n, (j + 1) * n),
        undefined, undefined, undefined, capture(1)));
      independent.push(parts);
    }
    const checked = score(formal);
    assert.equal(checked.passed, r.metTarget);
    const result = { formal: checked, independent: fourSegments(independent), mixedWins,
      failureCoverage: failureCoverage(mixed, mixedWins[0], map.entranceRule, valid.routes.ground.length) };
    checkedLayouts.set(key, result);
    return { ...meta, result };
  }
  return { inputs, inspect };
}

export function compare(left: Result | null, right: Result | null) {
  if (!left || !right) return null;
  function change(a: Result, b: Result, key: 'formal' | 'independent') {
    const index = key === 'formal' ? 0 : 1;
    const before = a.mixedWins[index], after = b.mixedWins[index];
    assert.equal(before.length, after.length);
    return { gapReductionPP: a[key].gapPP - b[key].gapPP,
      gained: before.filter((win, i) => !win && after[i]).length,
      lost: before.filter((win, i) => win && !after[i]).length };
  }
  return { formal: change(left, right, 'formal'), independent: change(left, right, 'independent') };
}

async function main() {
  const { values } = parseArgs({ options: { baseline: { type: 'string' }, case: { type: 'string', default: 'affected' },
    seconds: { type: 'string' }, seeds: { type: 'string' }, output: { type: 'string', default: 'benchmark-results' } } });
  assert(values.baseline, 'Specify --baseline <#164 defense-planner directory>');
  const root = fs.realpathSync(values.baseline);
  assert.notEqual(root, fs.realpathSync(candidate));
  const seeds = values.seeds?.split(',').map(n => {
    assert(/^\d+$/.test(n) && Number(n) <= 0xffffffff);
    return Number(n);
  });
  const seconds = values.seconds === undefined ? undefined : Number(values.seconds);
  if (seconds !== undefined) assert(Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600);
  const tasks = plan(values.case, seconds, seeds);
  const git = async (...args: string[]) => (await exec('git', args, { cwd: root })).stdout.trim();
  assert.equal(await git('rev-parse', 'HEAD'), baselineSHA, 'wrong baseline commit');
  assert.equal(await git('status', '--porcelain'), '', 'baseline must be clean');
  const { inputs, inspect } = await referee(root);
  type Side = Awaited<ReturnType<typeof inspect>>;
  const parent = path.resolve(values.output);
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'paired-'));
  console.log(dir);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ baselineSHA, holdout, tasks }, null, 2));
  const groups = new Map<string, { base: Side; test: Side; delta: ReturnType<typeof compare> }[]>();
  for (const [i, task] of tasks.entries()) {
    const input = inputs(task.name);
    const start = (where: string) => search(where, dir, task);
    const sides = await Promise.all((i % 2 ? [candidate, root] : [root, candidate]).map(start));
    const [left, right] = i % 2 ? sides.reverse() : sides;
    assert.equal(left.commit, baselineSHA);
    assert.equal(left.dirty, false, 'baseline must be clean');
    assert.deepEqual(left.record.caps, right.record.caps);
    const base = await inspect(left, input), test = await inspect(right, input);
    const delta = compare(base.result, test.result);
    const pair = { task, base, test, delta, startSkewMs: Math.abs(Date.parse(left.record.startedAt) - Date.parse(right.record.startedAt)) };
    fs.appendFileSync(path.join(dir, 'pairs.jsonl'), JSON.stringify(pair) + '\n');
    console.log(task, delta ?? 'unverified');
    if (!groups.has(task.group)) groups.set(task.group, []);
    groups.get(task.group)!.push(pair);
  }
  for (const [group, rows] of groups) {
    const pairs = rows.filter(p => p.delta);
    for (const mode of ['formal', 'independent'] as const) {
      const gaps = pairs.map(p => p.delta![mode].gapReductionPP);
      const sides = (['base', 'test'] as const).map(side => ({
        passed: pairs.filter(p => p[side].result![mode].passed).length,
        randomBossWins: pairs.reduce((n, p) => n + p[side].result![mode].modes[1].wins, 0),
        randomBossLeaks: pairs.reduce((n, p) => n + (p[side].result![mode].modes[1].bossLeaks ?? 0), 0),
        segmentPasses: mode === 'independent' ? pairs.reduce((n, p) => n + p[side].result!.independent.segmentPasses, 0) : undefined,
      }));
      const stats = { group, mode, planned: rows.length, complete: pairs.length, sides,
        gained: pairs.reduce((n, p) => n + p.delta![mode].gained, 0),
        lost: pairs.reduce((n, p) => n + p.delta![mode].lost, 0),
        meanReductionPP: gaps.length ? gaps.reduce((a, b) => a + b) / gaps.length : null,
        improved: gaps.filter(d => d > 0).length, tied: gaps.filter(d => !d).length, worse: gaps.filter(d => d < 0).length,
        randomBossRegressions: pairs.filter(p => p.delta![mode].gapReductionPP < 0 && p.test.result![mode].weakest === 'randomBoss').length };
      console.log(stats);
      fs.appendFileSync(path.join(dir, 'summary.jsonl'), JSON.stringify(stats) + '\n');
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main().catch(e => { console.error(e); process.exitCode = 1; });
