// Fixed player-layout calibration. Never changes a fixture, budget, or wave sampler.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { EvaluationBoard, EvaluationMap } from '../src/evaluation/board-constraints.ts';
import type { SearchCaps } from '../src/evaluation/search-orchestration.ts';
import type { WinCount } from '../src/evaluation/evaluation-stats.ts';
import { stats, addResult } from '../src/evaluation/evaluation-stats.ts';
import type { BattleFrame, BattleTarget } from '../src/simulation/battle-contracts.ts';
import { framesPerSecond } from '../src/simulation/simulation-math.ts';

const filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(filename), '..');
export type PlayerEntry = { id: string; title: string; file: string; remark: string; scope: 'boss-only' | 'manual' | 'extreme' | 'reported-idle' | 'unknown' };
export type LayoutFixture = EvaluationBoard & { schema: number; limits: SearchCaps };
type BattleApi = Pick<typeof import('../src/simulation/battle.ts').default, 'budget' | 'simulate'> & { maps: Readonly<Record<string, EvaluationMap>> };
type StabilityApi = Pick<typeof import('../src/evaluation/stability.ts').default, 'canEvaluate' | 'validateCandidate' | 'evaluateLayout' | 'prepareTraceReview'>;
export const counts = Object.freeze({ samples: 512, randomBossSamples: 128, bossSamples: 64 });
export const manualBossPolicy = 'visible-boss-nearest-exit-1s-staggered';
export const manualBossOption = { 'manual-boss': { type: 'boolean', default: false } } as const;
export const manualBossArgs = (enabled: boolean) => enabled ? ['--manual-boss'] : [];

// The guide's idle claim covers ordinary waves only. Retain the separate
// three-family automatic benchmark even when a player uses manual focus.
export function meetsIdleTarget(scope: PlayerEntry['scope'], ordinary: WinCount) {
  return scope === 'reported-idle' && ordinary.waves === counts.samples
    ? ordinary.wins / ordinary.waves >= .99 : null;
}

// One opportunity per game second. Rotate the first click by absolute sample
// index so that all waves do not click on the same invisibility decay tick.
export function bossFocusForSample(sample: number) {
  const phase = sample % framesPerSecond;
  return ({ frame, targets }: BattleFrame) => {
    if (frame % framesPerSecond !== phase) return;
    let best: BattleTarget | undefined;
    for (const t of targets) {
      if (t.boss && t.visible && (!best || t.remaining < best.remaining)) best = t;
    }
    return best?.index;
  };
}

function manualReview(board: EvaluationBoard, mode: 'randomBoss' | 'boss', baseline: WinCount | null,
    seed: number, B: BattleApi, S: StabilityApi) {
  if (!baseline) return null;
  const review = S.prepareTraceReview(board, mode, baseline.waves, { terminationPolicy: 'adaptive' });
  if (review.seed !== seed || review.unavailableReason || review.waves.length !== baseline.waves)
    throw Error('Mismatched manual review: ' + mode);
  const result = stats();
  for (const [sample, { order, config }] of review.waves.entries())
    addResult(result, B.simulate(review.plan, order, { ...config, selectFocus: bossFocusForSample(sample) }));
  return result;
}
// Missing families are not wins. This is a calibration threshold, not a claim about unattended play.
export function meetsCalibrationTarget(ordinary: WinCount, randomBoss: WinCount | null, boss: WinCount | null) {
  return randomBoss && boss ? ordinary.wins / ordinary.waves >= .99 &&
    randomBoss.wins === randomBoss.waves && boss.wins === boss.waves : null;
}
export function parseIndex(markdown: string): PlayerEntry[] {
  const entries: PlayerEntry[] = [];
  const ids = new Set(), files = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    const cols = line.split('|').map(s => s.trim());
    if (cols[3] !== '正式布局') continue;
    const [, id, title, , link, remark] = cols;
    const match = link?.match(/^\[[^\]]+\]\(([^)]+)\)$/);
    const file = match && decodeURIComponent(match[1]);
    if (!/^\d{2}-\d{2}$/.test(id) || !title || !file || !/^[^/\\]+\.json$/.test(file) ||
        file === '.json' || ids.has(id) || files.has(file)) {
      throw new Error('Invalid or duplicate official layout entry: ' + id);
    }
    ids.add(id); files.add(file);
    const scope: PlayerEntry['scope'] = /此为 boss 波阵型|关底专用阵/.test(title + ' ' + remark) ? 'boss-only'
      : /手操/.test(title) ? 'manual'
      : /极限阵/.test(title) ? 'extreme'
      : /挂机|可挂/.test(title) ? 'reported-idle' : 'unknown';
    entries.push({ id, title, file, remark, scope });
  }
  if (!entries.length) throw new Error('No official player layouts found');
  return entries;
}
export function shardEntries<T>(entries: readonly T[], shard: number, shards: number) {
  if (!Number.isSafeInteger(shards) || shards < 1 || !Number.isSafeInteger(shard) || shard < 1 || shard > shards)
    throw new Error('Invalid shard');
  return entries.filter((_, i) => i % shards === shard - 1);
}
export async function reviewLayout(entry: PlayerEntry, fixture: LayoutFixture, B: BattleApi, S: StabilityApi,
    { manualBossEnabled = false } = {}) {
  if (fixture.schema !== 2 || !fixture.scenario || !fixture.limits) throw new Error('Invalid layout schema');
  const board = { ...fixture, limits: { ...fixture.limits, ...counts } };
  const budget = B.budget(board.cells);
  const routes = S.canEvaluate(board);
  if (!S.validateCandidate(board, board.limits, () => true, () => routes))
    throw new Error('Layout fails original budget, inventory or placement validation');
  const started = performance.now();
  const report = await S.evaluateLayout(board, undefined, { terminationPolicy: 'adaptive' });
  if (report.stats?.waves !== counts.samples) throw new Error('Incomplete ordinary review');
  if (report.randomBoss.stats && report.randomBoss.stats.waves !== counts.randomBossSamples)
    throw new Error('Incomplete random-boss review');
  if (report.boss.stats && report.boss.stats.waves !== counts.bossSamples)
    throw new Error('Incomplete final-boss review');
  const map = B.maps[board.scenario.map];
  if (!report.randomBoss.stats && map.randomBoss.length) throw new Error('Unexpected absent random-boss review');
  if (!report.boss.stats && map.boss.length && !report.boss.missing.length)
    throw new Error('Unexpected absent final-boss review');
  const unavailable = {
    randomBoss: report.randomBoss.stats ? null : 'no-random-boss',
    boss: report.boss.stats ? null : report.boss.missing.length ? 'missing-boss-data' : 'no-boss-wave',
  };
  const ordinary = report.stats, randomBoss = report.randomBoss.stats, boss = report.boss.stats;
  const metTarget = meetsCalibrationTarget(ordinary, randomBoss, boss);
  const idleMetTarget = meetsIdleTarget(entry.scope, ordinary);
  const manualBoss = manualBossEnabled && entry.scope === 'reported-idle' ? {
    policy: manualBossPolicy,
    randomBoss: manualReview(board, 'randomBoss', randomBoss, report.randomBoss.seed, B, S),
    boss: manualReview(board, 'boss', boss, report.boss.seed, B, S),
  } : null;
  const elapsedMs = performance.now() - started;
  return { type: 'layout-review', status: 'completed', ...entry, map: board.scenario.map,
    score: board.scenario.score, cost: budget.total, panelCost: budget.panelCost,
    requested: counts, seed: report.seed, randomBossSeed: report.randomBoss.seed, bossSeed: report.boss.seed,
    terminationPolicy: 'adaptive', elapsedMs, metTarget, unavailable, missingBossData: report.boss.missing,
    ordinary, randomBoss, boss, idleMetTarget, manualBossEnabled, manualBoss };
}
export function readEntries() {
  return parseIndex(fs.readFileSync(path.join(root, 'layouts', '玩家布局总索引.md'), 'utf8'));
}
export function readFixture(entry: PlayerEntry): LayoutFixture {
  return JSON.parse(fs.readFileSync(path.join(root, 'layouts', entry.file), 'utf8'));
}
async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    case: { type: 'string' }, shard: { type: 'string', default: '1/1' }, ...manualBossOption,
  } });
  const manualBossEnabled = values['manual-boss'];
  const entries = readEntries();
  if (values.case) {
    const entry = entries.find(x => x.id === values.case);
    if (!entry) throw new Error('Unknown official layout: ' + values.case);
    const { default: B } = await import('../src/simulation/battle.ts');
    const { default: S } = await import('../src/evaluation/stability.ts');
    console.log(JSON.stringify(await reviewLayout(entry, readFixture(entry), B, S, { manualBossEnabled })));
    return;
  }
  const match = values.shard.match(/^(\d+)\/(\d+)$/);
  if (!match) throw new Error('Invalid --shard (expected N/M)');
  const selected = shardEntries(entries, Number(match[1]), Number(match[2]));
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  console.log(JSON.stringify({ type: 'environment', commit: git(['rev-parse', 'HEAD']),
    dirty: Boolean(git(['status', '--porcelain'])), node: process.version, platform: process.platform,
    arch: process.arch, shard: values.shard, total: entries.length, selected: selected.length, requested: counts, manualBossEnabled }));
  let errors = 0;
  for (const entry of selected) {
    const child = spawnSync(process.execPath, [filename, '--case', entry.id, ...manualBossArgs(manualBossEnabled)],
      { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    try {
      if (child.error || child.status !== 0) throw new Error(child.error?.message || child.stderr.trim() || 'Child exit ' + child.status);
      const result = JSON.parse(child.stdout.trim());
      if (result.id !== entry.id || result.status !== 'completed' || result.manualBossEnabled !== manualBossEnabled)
        throw new Error('Invalid child result');
      console.log(JSON.stringify(result));
    } catch (error) {
      errors++;
      console.log(JSON.stringify({ type: 'layout-review', status: 'error', ...entry, message: error instanceof Error ? error.message : String(error) }));
    }
  }
  console.log(JSON.stringify({ type: 'shard-summary', shard: values.shard, selected: selected.length,
    completed: selected.length - errors, errors }));
  if (errors) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) main().catch(error => { console.error(error); process.exitCode = 1; });
