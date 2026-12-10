'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../scripts/benchmark.cjs');
const { resolveJobs, runJobs } = require('../scripts/benchmark-parallel.cjs');

test('并发参数默认串行、支持 auto 并限制实际任务数', () => {
  assert.equal(parse([]).jobs, 1);
  assert.equal(parse(['--jobs', '8']).jobs, 8);
  assert.equal(parse(['--jobs', 'auto']).jobs, 'auto');
  for (const bad of ['0', '1.5', '257', 'foo']) assert.throws(() => parse(['--jobs', bad]), /Invalid --jobs/);
  // Node parseArgs rejects a separate dash-prefixed argument before our
  // range validation. Use the inline form to exercise our negative check.
  assert.throws(() => parse(['--jobs=-1']), /Invalid --jobs/);
  assert.throws(() => parse(['--jobs', '-1']), { code: 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' });
  assert.equal(resolveJobs('auto', 8, 20), 8);
  assert.equal(resolveJobs(8, 2, 20), 2);
  assert.equal(resolveJobs(1, 8, 20), 1);
});
test('调度限制并发、按完成顺序回调，任务异常后停止领取并等待在途任务', async () => {
  const started = [], completed = [], errors = [], release = new Map();
  const p = runJobs([1, 2, 3, 4], 2, task => new Promise((resolve, reject) => release.set(task, { resolve, reject })), {
    onStart: task => started.push(task),
    onComplete: task => completed.push(task),
    onError: task => errors.push(task),
  });
  assert.deepEqual(started, [1, 2]);
  release.get(2).resolve('ok');
  await Promise.resolve();
  assert.deepEqual(started, [1, 2, 3]);
  release.get(3).reject(new Error('failure'));
  await Promise.resolve();
  assert.deepEqual(errors, [3]);
  release.get(1).resolve('ok');
  await assert.rejects(p, /failure/);
  assert.deepEqual(completed, [2, 1]);
  assert.deepEqual(started, [1, 2, 3]);
});
test('真实 Node worker 并行复测独立归档，结果与串行一致', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sheep-bench-parallel-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cli = path.join(__dirname, '../scripts/benchmark.cjs');
  function invoke(jobs) {
    const stdout = execFileSync(process.execPath, [cli, '--case', 'group1', '--mode', 'review',
      '--samples', '1', '--random-boss-samples', '1', '--boss-samples', '1', '--jobs', String(jobs),
      '--output-dir', root, '--jsonl'], { encoding: 'utf8', timeout: 120000 });
    const records = stdout.trim().split('\n').map(JSON.parse);
    const [env, ...runs] = records;
    assert.equal(env.jobs, jobs);
    assert.equal(env.taskCount, 2);
    assert.equal(runs.length, 2);
    assert.deepEqual(new Set(runs.map(x => x.taskIndex)), new Set([1,2]));
    assert.deepEqual(fs.readFileSync(path.join(env.outputDir, 'benchmark.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), records);
    for (const record of runs) {
      assert.equal(record.jobs, jobs);
      assert.equal(record.completeReview, true);
      assert.ok(record.layoutFile);
      const layout = JSON.parse(fs.readFileSync(path.join(env.outputDir, record.layoutFile), 'utf8'));
      assert.equal(layout.schema, 2);
      assert.equal(layout.scenario.map, record.map);
      assert.equal(layout.report.stats.wins, record.report.ordinary.wins);
      if (jobs === 1) assert.equal(record.cpuScope, 'process');
      else {
        assert.ok(['thread', 'unavailable'].includes(record.cpuScope));
        if (record.cpuScope === 'unavailable') assert.equal(record.cpuMs, null);
        else assert.ok(record.cpuMs >= 0);
      }
    }
    return Object.fromEntries(runs.map(record => [record.case, { cost: record.cost, report: record.report, metTarget: record.metTarget }]));
  }
  assert.deepEqual(invoke(2), invoke(1));
});
