'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, workload, selectCases } = require('../scripts/benchmark.ts');
const B = Battle;
const S = Stability;

const groups = [
  [['lapas-102w', 'm6', 1080075], ['wolf-swamp-28w', 'm0A', 318802]],
  [["flame-furnace-144w","m0E",1493857],["silver-snake-169w","m0D",1747933]],
  [["hook-factory-90w","m12B",959436],["life-forest-398w","m0J",4001853]],
  [["fengwei-20w","m2Bw4",211260],["xiangshu-914w","m888",9195138]]
];
test('四大图核心套件各两张地图，保留原五项历史基准', () => {
  const expected = groups.flat().map(([name]) => name);
  assert.deepEqual(selectCases('core'), expected);
  assert.equal(new Set(expected).size, 8);
  assert.equal(parse(['--case', 'core']).case, 'core');
  for (let i = 0; i < groups.length; i++) {
    const group = 'group' + (i + 1);
    assert.deepEqual(selectCases(group), groups[i].map(([name]) => name));
    assert.equal(parse(['--case', group]).case, group);
  }
  assert.deepEqual(selectCases('historical'), ['aiyier-32w','andiya-10w','kaxi-22k','kaxi-22k-large','hululu-70k']);
  const all = selectCases('all');
  assert.deepEqual(selectCases('extended'), ['maien-mine-46w']);
  assert.equal(parse(['--case', 'extended']).case, 'extended');
  assert.equal(all.length, 14);
  assert.equal(new Set(all).size, 14);
  assert.ok(!expected.includes('aiyier-32w') && !expected.includes('andiya-10w'));
  assert.ok([...selectCases('historical'), ...selectCases('extended')].every(name => all.includes(name)));
  assert.ok(expected.every(name => all.includes(name)));
  assert.throws(() => selectCases('unknown'), /Unknown --case/);
});
test('核心与扩展套件采用合法玩家阵、实际预算、原库存与完整三类波型', () => {
  for (const [name, map, cost] of [...groups.flat(), ['maien-mine-46w', 'm0B', 519241]]) {
    const { board, caps } = workload(name, 'timed');
    const review = workload(name, 'review');
    const config = B.maps[map];
    assert.equal(board.scenario.map, map);
    assert.equal(board.scenario.score, config.scoreMax - 1);
    assert.deepEqual(board.cells, review.board.cells);
    assert.equal(B.budget(board.cells).total, cost);
    assert.equal(caps.silver, cost);
    assert.deepEqual(caps.gems, B.budget(board.cells).gems);
    assert.deepEqual([caps.samples, caps.randomBossSamples, caps.bossSamples], [512,128,64]);
    assert.ok(S.withinBudget(B.budget(board.cells), caps));
    assert.ok(S.validateCandidate(board, caps, () => Boolean(S.canEvaluate(board))));
    for (const id of [...config.wolves, ...config.boss, ...config.randomBoss.map(x => x[1])]) assert.ok(B.wolves[id], name + ': ' + id);
    assert.equal(S.sampleWaves(config, 1, 123).length, 1);
    assert.equal(S.sampleRandomBossWaves(config, 1, 123).length, 1);
    assert.equal(S.sampleBossWaves(config, 1, 123).length, 1);
  }
});

test('校准套件固定 13 个不同地图玩家阵，旧终止策略仅允许直接复测', () => {
  const names = selectCases('calibration');
  assert.equal(names.length, 13);
  assert.equal(new Set(names.map(name => workload(name, 'review').board.scenario.map)).size, 13);
  for (const name of names) {
    const { board, caps } = workload(name, 'review');
    assert.ok(Object.keys(board.cells).length > 0);
    assert.ok(S.withinBudget(B.budget(board.cells), caps));
  }
  assert.equal(parse(['--case', 'calibration', '--mode', 'review']).termination, 'adaptive');
  assert.equal(parse(['--case', 'calibration', '--mode', 'review', '--termination', 'legacy']).termination, 'legacy');
  assert.throws(() => parse(['--case', 'calibration']), /require --mode review/);
  assert.throws(() => parse(['--termination', 'legacy']), /require --mode review/);
  assert.throws(() => parse(['--termination', 'bad']), /Invalid --termination/);
});

test('migration benchmark rejects different workloads and review evidence without inventing a speed threshold',()=>{
  const {compareMeasurements}=require('../scripts/migration-review.ts');
  const environment={type:'environment',schema:2,gitCommit:'a'.repeat(40),gitDirty:false,node:'v24.22.3',
    platform:'win32',arch:'x64',cpu:'test',logicalCpus:4,jobs:1,options:{seed:12345}};
  const run={type:'run',case:'kaxi-22k',mode:'review',caps:{samples:512,randomBossSamples:128,bossSamples:64},
    target:.99,map:'m2A',fixture:'fixture',initialCost:100,cost:100,panelCost:100,completeReview:true,
    report:{ordinary:{waves:512,simulatedFrames:123},randomBoss:{waves:128},boss:{waves:64}},
    elapsedMs:100,cpuMs:90,cpuScope:'process',reviewWavesPerSecond:7040};
  const a={environment,run},b=structuredClone(a);
  b.environment.gitCommit='b'.repeat(40);b.run.elapsedMs=120;
  assert.equal(compareMeasurements(a,b,run.case).wallRatio,1.2);
  const changed=structuredClone(b);changed.run.report.ordinary.simulatedFrames++;
  assert.throws(()=>compareMeasurements(a,changed,run.case),/Fixed review differs/);
  const short=structuredClone(b);short.run.report.boss.waves=1;
  assert.throws(()=>compareMeasurements(a,short,run.case));
  const dirty=structuredClone(b);dirty.environment.gitDirty=true;
  assert.throws(()=>compareMeasurements(a,dirty,run.case));
  const otherSeed=structuredClone(b);otherSeed.environment.options.seed=7;
  assert.throws(()=>compareMeasurements(a,otherSeed,run.case),/options differ/);
});
