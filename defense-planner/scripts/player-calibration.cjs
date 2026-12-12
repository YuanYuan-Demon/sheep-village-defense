'use strict';
// Fixed player-layout calibration. Never changes a fixture, budget, or wave sampler.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const root = path.resolve(__dirname, '..');
const counts = Object.freeze({ samples: 512, randomBossSamples: 128, bossSamples: 64 });
function parseIndex(markdown) {
  const entries = [];
  const ids = new Set(), files = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    const cols = line.split('|').map(s => s.trim());
    if (cols[3] !== '正式布局') continue;
    const [, id, title, , link, remark] = cols;
    const match = link.match(/^\[[^\]]+\]\(([^)]+)\)$/);
    const file = match && decodeURIComponent(match[1]);
    if (!/^\d{2}-\d{2}$/.test(id) || !title || !file || !/^[^/\\]+\.json$/.test(file) ||
        file === '.json' || ids.has(id) || files.has(file)) {
      throw new Error('Invalid or duplicate official layout entry: ' + id);
    }
    ids.add(id); files.add(file);
    const scope = /此为 boss 波阵型|关底专用阵/.test(title + ' ' + remark) ? 'boss-only'
      : /手操/.test(title) ? 'manual'
      : /极限阵/.test(title) ? 'extreme'
      : /挂机|可挂/.test(title) ? 'reported-idle' : 'unknown';
    entries.push({ id, title, file, remark, scope });
  }
  if (!entries.length) throw new Error('No official player layouts found');
  return entries;
}
function shardEntries(entries, shard, shards) {
  if (!Number.isSafeInteger(shards) || shards < 1 || !Number.isSafeInteger(shard) || shard < 1 || shard > shards)
    throw new Error('Invalid shard');
  return entries.filter((_, i) => i % shards === shard - 1);
}
async function reviewLayout(entry, fixture, B, S) {
  if (fixture.schema !== 2 || !fixture.scenario || !fixture.limits) throw new Error('Invalid layout schema');
  const board = { ...fixture, limits: { ...fixture.limits, ...counts } };
  const budget = B.budget(board.cells);
  const routes = S.canEvaluate(board);
  if (!S.validateCandidate(board, board.limits, () => true, () => routes))
    throw new Error('Layout fails original budget, inventory or placement validation');
  const started = performance.now();
  const report = await S.evaluateLayout(board, undefined, { terminationPolicy: 'adaptive' });
  const elapsedMs = performance.now() - started;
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
  // Not all indexed arrays are intended for unattended play or all wave families.
  // Do not treat missing wave families as wins.
  const metTarget = randomBoss && boss ? ordinary.wins / ordinary.waves >= .99 &&
    randomBoss.wins === randomBoss.waves && boss.wins === boss.waves : null;
  return { type: 'layout-review', status: 'completed', ...entry, map: board.scenario.map,
    score: board.scenario.score, cost: budget.total, panelCost: budget.panelCost,
    requested: counts, seed: report.seed, randomBossSeed: report.randomBoss.seed, bossSeed: report.boss.seed,
    terminationPolicy: 'adaptive', elapsedMs, metTarget, unavailable, missingBossData: report.boss.missing,
    ordinary, randomBoss, boss };
}
function readEntries() {
  return parseIndex(fs.readFileSync(path.join(root, 'layouts', '玩家布局总索引.md'), 'utf8'));
}
async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { case: { type: 'string' }, shard: { type: 'string', default: '1/1' } } });
  const entries = readEntries();
  if (values.case) {
    const entry = entries.find(x => x.id === values.case);
    if (!entry) throw new Error('Unknown official layout: ' + values.case);
    require('../src/data/data.js');
    require('../src/data/terrain-data.js');
    require('../src/simulation/battle.js');
    require('../src/evaluation/stability.js');
    const fixture = JSON.parse(fs.readFileSync(path.join(root, 'layouts', entry.file), 'utf8'));
    console.log(JSON.stringify(await reviewLayout(entry, fixture, globalThis.Battle, globalThis.Stability)));
    return;
  }
  const match = values.shard.match(/^(\d+)\/(\d+)$/);
  if (!match) throw new Error('Invalid --shard (expected N/M)');
  const selected = shardEntries(entries, Number(match[1]), Number(match[2]));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  console.log(JSON.stringify({ type: 'environment', commit: git(['rev-parse', 'HEAD']),
    dirty: Boolean(git(['status', '--porcelain'])), node: process.version, platform: process.platform,
    arch: process.arch, shard: values.shard, total: entries.length, selected: selected.length, requested: counts }));
  let errors = 0;
  for (const entry of selected) {
    const child = spawnSync(process.execPath, [__filename, '--case', entry.id], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    try {
      if (child.error || child.status !== 0) throw new Error(child.error?.message || child.stderr.trim() || 'Child exit ' + child.status);
      const result = JSON.parse(child.stdout.trim());
      if (result.id !== entry.id || result.status !== 'completed') throw new Error('Invalid child result');
      console.log(JSON.stringify(result));
    } catch (error) {
      errors++;
      console.log(JSON.stringify({ type: 'layout-review', status: 'error', ...entry, message: error.message }));
    }
  }
  console.log(JSON.stringify({ type: 'shard-summary', shard: values.shard, selected: selected.length,
    completed: selected.length - errors, errors }));
  if (errors) process.exitCode = 1;
}
module.exports = { counts, parseIndex, shardEntries, reviewLayout };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
