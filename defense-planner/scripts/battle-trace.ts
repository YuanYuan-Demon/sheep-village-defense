import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { traceWave } from '../src/simulation/battle-trace.ts';
import { prepareTraceReview } from '../src/evaluation/formal-review.ts';
import B from '../src/simulation/battle.ts';
import { sampleDefaults, maxSamples } from '../src/evaluation/limits.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { BattleConfig } from '../src/simulation/battle-contracts.ts';
import type { ReviewMode } from '../src/evaluation/formal-review.ts';

function main() {
  const { values: args } = parseArgs({ options: {
    layout: { type: 'string' }, mode: { type: 'string', default: 'all' },
    'path-mode': { type: 'string', default: 'static' },
    samples: { type: 'string' }, sample: { type: 'string' },
    'max-traces': { type: 'string', default: '3' },
    interval: { type: 'string', default: '25' },
    'max-events': { type: 'string', default: '250000' },
  } });
  const integer = (value: string | undefined, name: string, min: number, max: number) => {
    const n = Number(value);
    if (value === undefined || !/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid --' + name);
    return n;
  };
  if (!args.layout) throw Error('--layout is required');
  const pathMode = args['path-mode'];
  if (pathMode !== 'static' && pathMode !== 'dynamic') throw Error('Invalid --path-mode');
  const mode = args.mode;
  if (mode !== 'all' && mode !== 'ordinary' && mode !== 'randomBoss' && mode !== 'boss') throw Error('Invalid --mode');
  const modes: ReviewMode[] = mode === 'all' ? ['ordinary', 'randomBoss', 'boss'] : [mode];
  if (args.sample !== undefined && modes.length !== 1) throw Error('--sample requires a single --mode');
  const { samples, randomBossSamples, bossSamples } = sampleDefaults;
  const defaults = { ordinary: samples, randomBoss: randomBossSamples, boss: bossSamples };
  const maxTraces = integer(args['max-traces'], 'max-traces', 0, 10000);
  const interval = integer(args.interval, 'interval', 0, 100000);
  const maxEvents = integer(args['max-events'], 'max-events', 0, 10000000);
  const board = JSON.parse(fs.readFileSync(args.layout, 'utf8')) as EvaluationBoard;
  const emit = (row: unknown) => fs.writeSync(1, JSON.stringify(row, (_, value) =>
    typeof value === 'number' && !Number.isFinite(value) ? String(value) : value) + '\n');
  for (const mode of modes) {
    const count = args.samples === undefined ? defaults[mode] : integer(args.samples, 'samples', 1, maxSamples);
    const selected = args.sample === undefined ? null : integer(args.sample, 'sample', 0, count - 1);
    const { plan, seed, waves, unavailableReason } = prepareTraceReview(board, mode, count);
    if (unavailableReason) {
      if (args.mode !== 'all') throw Error('Wave mode is unavailable: ' + mode + ' (' + unavailableReason + ')');
      emit({ type: 'mode-summary', mode, seed, status: 'unavailable', reason: unavailableReason,
        requested: count, scanned: 0, failed: null, traced: 0, leaks: null, pendingWaves: null });
      continue;
    }
    assert.equal(waves.length, count, 'Trace sample count must match requested count');
    if (selected !== null && selected >= waves.length) throw Error('Sample is not available');
    let scanned = 0, failed = 0, traced = 0, leaks = 0, pendingWaves = 0;
    for (const [sample, { order, config: original }] of waves.entries()) {
      if (selected !== null && sample !== selected) continue;
      const config: BattleConfig = pathMode === 'dynamic' ? { ...original, pathMode } : original;
      const baseline = B.simulate(plan, order, config);
      scanned++;
      leaks += baseline.leaks;
      pendingWaves += Number(Boolean(baseline.pending));
      failed += Number(Boolean(baseline.leaks || baseline.pending));
      if (selected === null && (!(baseline.leaks || baseline.pending) || traced >= maxTraces)) continue;
      const key = { mode, sample };
      emit({ type: 'wave-start', ...key, schema: 1, map: board.scenario.map, layout: args.layout,
        seed, order, config, randomBoss: config.randomBossIndex === undefined ? null : order[config.randomBossIndex] });
      const report = traceWave(plan, order, config, { interval, maxEvents,
        write: event => emit({ ...key, ...event }) });
      assert.deepEqual(report.result, baseline, 'Trace must not change battle results');
      emit({ type: 'wave-end', ...key, ...report });
      traced++;
    }
    emit({ type: 'mode-summary', mode, seed, ...(pathMode === 'dynamic' ? { pathMode } : {}), status: 'complete', requested: count,
      scanned, failed, traced, leaks, pendingWaves });
  }
}
try { main(); } catch (error) { console.error(error instanceof Error ? error.stack : error); process.exitCode = 1; }
