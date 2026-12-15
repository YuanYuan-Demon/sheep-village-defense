'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const { traceWave, review } = require('../src/simulation/battle-trace.cjs');
const B = require('../src/simulation/battle.ts');
const S = require('../src/evaluation/stability.ts');

function main() {
  const { values: args } = parseArgs({ options: {
    layout: { type: 'string' }, mode: { type: 'string', default: 'all' },
    'path-mode': { type: 'string', default: 'static' },
    samples: { type: 'string' }, sample: { type: 'string' },
    'max-traces': { type: 'string', default: '3' },
    interval: { type: 'string', default: '25' },
    'max-events': { type: 'string', default: '250000' },
  } });
  const integer = (value, name, min, max) => {
    const n = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid --' + name);
    return n;
  };
  if (!args.layout) throw Error('--layout is required');
  const pathMode = args['path-mode'];
  if (!['static', 'dynamic'].includes(pathMode)) throw Error('Invalid --path-mode');
  const modes = args.mode === 'all' ? ['ordinary', 'randomBoss', 'boss'] : [args.mode];
  if (modes.some(mode => !['ordinary', 'randomBoss', 'boss'].includes(mode))) throw Error('Invalid --mode');
  if (args.sample !== undefined && modes.length !== 1) throw Error('--sample requires a single --mode');
  const { samples, randomBossSamples, bossSamples } = S.sampleDefaults;
  const defaults = { ordinary: samples, randomBoss: randomBossSamples, boss: bossSamples };
  const maxTraces = integer(args['max-traces'], 'max-traces', 0, 10000);
  const interval = integer(args.interval, 'interval', 0, 100000);
  const maxEvents = integer(args['max-events'], 'max-events', 0, 10000000);
  const board = JSON.parse(fs.readFileSync(args.layout, 'utf8'));
  const emit = row => fs.writeSync(1, JSON.stringify(row, (_, value) =>
    typeof value === 'number' && !Number.isFinite(value) ? String(value) : value) + '\n');
  for (const mode of modes) {
    const count = args.samples === undefined ? defaults[mode] : integer(args.samples, 'samples', 1, S.maxSamples);
    const selected = args.sample === undefined ? null : integer(args.sample, 'sample', 0, count - 1);
    const { plan, seed, waves, unavailableReason } = review(board, mode, count);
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
      const config = pathMode === 'dynamic' ? { ...original, pathMode } : original;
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
try { main(); } catch (error) { console.error(error.stack); process.exitCode = 1; }
