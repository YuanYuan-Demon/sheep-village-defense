// Merge only the nine indexed player shards. The representative benchmark has a different contract.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { counts, manualBossPolicy, meetsCalibrationTarget, meetsIdleTarget, readEntries, readFixture, shardEntries } from './player-calibration.ts';
import type { PlayerEntry, reviewLayout } from './player-calibration.ts';
import { reviewSeeds } from '../src/evaluation/formal-review.ts';
import type { ReviewMode } from '../src/evaluation/formal-review.ts';
import { maps } from '../src/evaluation/board-constraints.ts';
import { describeBossWave } from '../src/evaluation/wave-sampling.ts';
import { budget } from '../src/simulation/tower-attributes.ts';
import type { EvaluationStats } from '../src/evaluation/evaluation-stats.ts';

const shards = 9;
const modes = ['ordinary', 'randomBoss', 'boss'] as const;
const labels = { ordinary: '普通波', randomBoss: '随机 BOSS', boss: '关底 BOSS' };
const scopeNames = { 'reported-idle': '攻略标注挂机', manual: '手操', extreme: '极限', 'boss-only': '关底专用', unknown: '未分类' };
type Stats = Omit<EvaluationStats, 'margin'> & { margin: number | null };
type Layout = Omit<Awaited<ReturnType<typeof reviewLayout>>, ReviewMode | 'manualBoss'> & {
  ordinary: Stats; randomBoss: Stats | null; boss: Stats | null;
  manualBoss: { policy: string; randomBoss: Stats | null; boss: Stats | null } | null;
};

function checkStats(stats: Stats | null, expected: number, id: string, mode: ReviewMode) {
  const label = id + '/' + mode;
  if (!expected) return assert.equal(stats, null, label + ' must be unavailable');
  assert(stats && stats.waves === expected, label + ' sample count');
  for (const key of ['wins', 'pending', 'leaks', 'pendingUnits', 'pendingBosses', 'frameLimitWaves',
    'noProgressWaves', 'extendedWaves', 'extendedFrames', 'simulatedFrames', 'longestBattleFrames'] as const) {
    assert(Number.isSafeInteger(stats[key]) && stats[key] >= 0, label + '/' + key);
  }
  for (const key of ['leakHP', 'pendingHP', 'pendingProgress'] as const)
    assert(Number.isFinite(stats[key]) && stats[key] >= 0, label + '/' + key);
  // Infinity on a no-win row is serialized as null by the JSONL producer.
  assert(stats.wins ? Number.isFinite(stats.margin) : stats.margin === null, label + '/margin');
  if (mode === 'ordinary') {
    assert.equal(stats.bossLeaks, undefined, label + '/bossLeaks');
  } else {
    const n = stats.bossLeaks;
    assert(n !== undefined && Number.isSafeInteger(n) && n >= 0 && n <= stats.leaks, label + '/bossLeaks');
  }
  // A wave can leak several wolves and still have pending units when it stops.
  const losses = expected - stats.wins;
  assert(stats.pending === stats.frameLimitWaves + stats.noProgressWaves && stats.pending <= losses &&
    losses <= stats.pending + stats.leaks && (losses > 0 || !stats.leaks), label + ' inconsistent outcomes');
  assert(stats.leaks || stats.leakHP === 0, label + ' HP loss without a leak');
  // A pending death animation may leave no residual threat. The converse is impossible.
  assert((stats.pending || !stats.pendingUnits) && stats.pendingBosses <= stats.pendingUnits &&
    stats.pendingProgress <= stats.pendingUnits && (stats.pendingUnits || stats.pendingHP === 0),
    label + ' inconsistent residual threat');
  assert(stats.extendedWaves <= expected && stats.extendedFrames >= stats.extendedWaves &&
    (stats.extendedWaves || !stats.extendedFrames) && stats.extendedFrames <= stats.simulatedFrames &&
    stats.longestBattleFrames <= stats.simulatedFrames && stats.simulatedFrames <= expected * stats.longestBattleFrames,
    label + ' inconsistent frame counts');
}

function checkLayout(row: Layout, entry: PlayerEntry, manualBossEnabled: boolean) {
  const { id } = entry;
  const { scenario, cells } = readFixture(entry);
  const map = maps[scenario.map], { missing } = describeBossWave(map);
  const { total, panelCost } = budget(cells);
  const unavailable = {
    randomBoss: map.randomBoss.length ? null : 'no-random-boss',
    boss: missing.length ? 'missing-boss-data' : map.boss.length ? null : 'no-boss-wave',
  };
  const expected = { type: 'layout-review', status: 'completed', ...entry, map: scenario.map, score: scenario.score,
    cost: total, panelCost, requested: counts, seed: reviewSeeds.ordinary.toString(16).padStart(8, '0'),
    randomBossSeed: reviewSeeds.randomBoss, bossSeed: reviewSeeds.boss, terminationPolicy: 'adaptive',
    unavailable, missingBossData: missing, manualBossEnabled };
  for (const key of Object.keys(expected) as (keyof typeof expected)[])
    assert.deepEqual(row[key], expected[key], id + '/' + key);
  assert(Number.isFinite(row.elapsedMs) && row.elapsedMs >= 0, id + '/elapsedMs');
  checkStats(row.ordinary, counts.samples, id, 'ordinary');
  checkStats(row.randomBoss, unavailable.randomBoss ? 0 : counts.randomBossSamples, id, 'randomBoss');
  checkStats(row.boss, unavailable.boss ? 0 : counts.bossSamples, id, 'boss');
  assert.equal(row.metTarget, meetsCalibrationTarget(row.ordinary, row.randomBoss, row.boss), id + '/metTarget');
  assert.equal(row.idleMetTarget, meetsIdleTarget(entry.scope, row.ordinary), id + '/idleMetTarget');
  if (manualBossEnabled && entry.scope === 'reported-idle') {
    assert(row.manualBoss && row.manualBoss.policy === manualBossPolicy, id + '/manualBoss');
    checkStats(row.manualBoss.randomBoss, row.randomBoss?.waves ?? 0, id + '/manualBoss', 'randomBoss');
    checkStats(row.manualBoss.boss, row.boss?.waves ?? 0, id + '/manualBoss', 'boss');
  } else assert.equal(row.manualBoss, null, id + '/manualBoss');
}

function totals(layouts: Layout[], mode: ReviewMode) {
  const sum = { layouts: 0, waves: 0, wins: 0, leaks: 0, leakHP: 0, pending: 0, frameLimitWaves: 0, noProgressWaves: 0 };
  for (const row of layouts) {
    const stats = row[mode];
    if (!stats) continue;
    sum.layouts++;
    for (const key of ['waves', 'wins', 'leaks', 'leakHP', 'pending', 'frameLimitWaves', 'noProgressWaves'] as const)
      sum[key] += stats[key];
  }
  return sum;
}

function outcomes(rows: Layout[]) {
  return { passed: rows.filter(r => r.metTarget === true).length, failed: rows.filter(r => r.metTarget === false).length,
    unavailable: rows.filter(r => r.metTarget === null).length };
}

export function collectReport(input: string, commit: string) {
  assert.match(commit, /^[a-f0-9]{40}$/);
  const entries = readEntries();
  const environment = { commit, dirty: false, node: process.version, platform: process.platform, arch: process.arch };
  const byId = new Map<string, Layout>();
  let manualBossEnabled: boolean | undefined;
  const files = Array.from({ length: shards }, (_, i) => 'player-calibration-' + (i + 1) + '.jsonl');
  assert.deepEqual(fs.readdirSync(input).filter(f => /^player-calibration-\d+\.jsonl$/.test(f)).sort(), files,
    'Expected exactly nine player calibration shards');
  for (const [index, file] of files.entries()) {
    const shard = (index + 1) + '/' + shards;
    const batch = shardEntries(entries, index + 1, shards);
    const selected = batch.length;
    const lines = fs.readFileSync(path.join(input, file), 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, selected + 2, file + ' line count');
    const rows = lines.map((line, i) => {
      try { return JSON.parse(line); }
      catch (cause) { throw Error(file + ' invalid JSON at line ' + (i + 1), { cause }); }
    });
    const enabled: unknown = rows[0]?.manualBossEnabled;
    assert(typeof enabled === 'boolean', file + ' manualBossEnabled');
    manualBossEnabled ??= enabled;
    assert.deepEqual(rows[0], { type: 'environment', ...environment, shard, total: entries.length,
      selected, requested: counts, manualBossEnabled }, file + ' environment');
    assert.deepEqual(rows.at(-1), { type: 'shard-summary', shard, selected, completed: selected, errors: 0 },
      file + ' incomplete shard');
    for (const [offset, entry] of batch.entries()) {
      const row: Layout = rows[offset + 1];
      assert.equal(row?.id, entry.id, file + ' expected ' + entry.id + ' at line ' + (offset + 2));
      checkLayout(row, entry, manualBossEnabled);
      byId.set(row.id, row);
    }
  }
  assert.equal(byId.size, entries.length, 'Incomplete player layout index');
  assert(manualBossEnabled !== undefined);
  const layouts = entries.map(entry => byId.get(entry.id)!);
  const scopes = [...new Set(entries.map(row => row.scope))].sort().map(scope => {
    const rows = layouts.filter(row => row.scope === scope);
    return { scope, count: rows.length, ...outcomes(rows) };
  });
  // All ordinary samples are complete and have the same denominator.
  const idle = layouts.filter(r => r.scope === 'reported-idle');
  const idleReviewIds = idle.filter(r => r.idleMetTarget === false)
    .sort((a, b) => a.ordinary.wins - b.ordinary.wins || a.id.localeCompare(b.id)).map(r => r.id);
  const idleOutcomes = { passed: idle.filter(r => r.idleMetTarget).length, failed: idleReviewIds.length };
  return { schema: 2, ...environment, shards, requested: counts, manualBossEnabled, outcomes: outcomes(layouts), scopes, idleOutcomes,
    totals: { ordinary: totals(layouts, 'ordinary'), randomBoss: totals(layouts, 'randomBoss'), boss: totals(layouts, 'boss') },
    idleReviewIds, layouts };
}

type Report = ReturnType<typeof collectReport>;

function verdict(row: Layout) {
  if (row.metTarget !== null) return row.metTarget ? '达到阈值' : '未达到';
  return [row.unavailable.randomBoss && '无随机 BOSS 波',
    row.unavailable.boss === 'no-boss-wave' && '无关底波',
    row.missingBossData.length && '关底缺 ' + row.missingBossData.join('、')].filter(Boolean).join('，');
}

export function renderMarkdown(report: Report) {
  const { layouts, outcomes: result, manualBossEnabled } = report;
  const ratio = (s: Stats | null) => s ? s.wins + '/' + s.waves : '—';
  const lines = [
    '# 玩家阵容复测', '',
    '提交 `' + report.commit + '` · Node.js ' + report.node + ' · ' + report.platform + '/' + report.arch, '',
    report.shards + ' 个分片共 ' + layouts.length + ' 份阵容。攻略挂机阵中，' + report.idleOutcomes.passed +
      ' 份普通波达到 99% 零漏阈值，' + report.idleOutcomes.failed + ' 份待复核。零漏要求没有漏狼且全部结算。', '',
    '## 玩家挂机阵', '',
    '挂机只评普通波。' + (manualBossEnabled
      ? '已开启 BOSS 手操模拟。每个游戏秒最多点名一次可见且离出口最近的 BOSS，首个检查帧为样本下标对 25 取余。' +
        '手操模拟和全自动对照都不影响挂机判定。缺项用长横线标记。'
      : 'BOSS 手操模拟已关闭。两类 BOSS 的自动成绩见下方全自动对照。'), '',
    '| 编号 | 阵容 | 普通波挂机 | 挂机判定 |' + (manualBossEnabled ? ' 随机 BOSS 手操模拟 | 关底 BOSS 手操模拟 |' : ''),
    '|---|---|---:|---|' + (manualBossEnabled ? '---:|---:|' : ''),
  ];
  for (const row of layouts) {
    if (row.scope !== 'reported-idle') continue;
    const cells = [row.id, row.title.replaceAll('|', '\\|'), ratio(row.ordinary), row.idleMetTarget ? '达到阈值' : '待复核'];
    if (row.manualBoss) cells.push(ratio(row.manualBoss.randomBoss), ratio(row.manualBoss.boss));
    lines.push('| ' + cells.join(' | ') + ' |');
  }
  lines.push('', '## 挂机阵复核顺序', '',
    '仅按普通波零漏率从低到高排列，BOSS 波缺项也可复核。有限样本无法证明实战稳定性。', '',
    report.idleReviewIds.join('、') || '无', '', '## 三类全自动对照', '',
    result.passed + ' 份达到全自动阈值，' + result.failed + ' 份未达到，' + result.unavailable + ' 份缺项。' +
      '全自动阈值要求普通波零漏率至少 99%，随机和关底 BOSS 波均全胜。缺项不计入通过或失败。', '',
    '| 波次 | 可评阵容 | 零漏波 / 总波数 | 漏狼数 | 漏血 | 未结算波 | 帧数上限 | 停滞终止 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const mode of modes) {
    const s = report.totals[mode];
    lines.push('| ' + [labels[mode], s.layouts, s.wins + '/' + s.waves, s.leaks, s.leakHP,
      s.pending, s.frameLimitWaves, s.noProgressWaves].join(' | ') + ' |');
  }
  lines.push('', '漏狼数沿用仿真统计，包含进村和无路判漏。未结算波分为帧数上限和停滞终止。同一波可能既有漏狼又有未结算单位。', '',
    '### 全自动对照按攻略用途分组', '',
    '| 用途 | 阵容数 | 达到阈值 | 未达到 | 缺项 |', '|---|---:|---:|---:|---:|');
  for (const s of report.scopes)
    lines.push('| ' + [scopeNames[s.scope], s.count, s.passed, s.failed, s.unavailable].join(' | ') + ' |');
  lines.push('', '### 全自动阵容明细', '',
    '造价以银币计，面板只计塔。三类波次分别列出零漏波数与总波数。', '',
    '| 编号 | 阵容 | 总造价 | 面板 | 普通波 | 随机 BOSS | 关底 BOSS | 结果 |', '|---|---|---:|---:|---:|---:|---:|---|');
  for (const row of layouts)
    lines.push('| ' + [row.id, row.title.replaceAll('|', '\\|'), row.cost, row.panelCost,
      ...modes.map(mode => ratio(row[mode])), verdict(row)].join(' | ') + ' |');
  return lines.join('\n') + '\n';
}

function main() {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: player-calibration-report.ts INPUT_DIR NEW_OUTPUT_DIR');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw Error('Expected a clean checkout');
  const report = collectReport(input, git('rev-parse', 'HEAD'));
  const markdown = renderMarkdown(report);
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(output, 'report.md'), markdown);
  process.stdout.write(markdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
