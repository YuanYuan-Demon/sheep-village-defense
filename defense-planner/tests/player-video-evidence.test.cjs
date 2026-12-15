'use strict';
const Battle = require('../src/simulation/battle.ts');
const Stability = require('../src/evaluation/stability.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.js');

const root = path.resolve(__dirname, '../..');
const videoRows = fs.readFileSync(path.join(root, 'docs/validation/video-index.jsonl'), 'utf8')
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const video = videoRows.find(row => row.id === 'BV1xHHv6hEAM-p3');

test('拉帕斯村 1770 分盗墓老三录像：实际仿真 spawn HP 与画面一致', () => {
  assert.ok(video, 'video-index must include the sampled third part');
  assert.equal(video.kind, 'random-boss');
  assert.equal(video.reportedScore, 1770);
  assert.equal(video.reportedBossHP, 234893);

  const map = Battle.maps.m6;
  const wolf = Battle.wolves.daomu3;
  assert.equal(map.name, '拉帕斯村');
  assert.equal(map.scoreMax, 1800);
  assert.equal(wolf.name, '盗墓老三');
  assert.ok(!map.boss.includes('daomu3'), 'daomu3 is not a final-boss entry');
  assert.ok(map.randomBoss.some(([, id, difficulty]) => id === 'daomu3' && Number(difficulty) === 1.3));

  const layout = JSON.parse(fs.readFileSync(
    path.join(root, 'defense-planner/layouts/拉帕斯村-玩家-普通挂机-102w.json'), 'utf8'));
  assert.equal(layout.scenario.map, 'm6');
  assert.equal(layout.scenario.score, 1799, 'keep the formal layout baseline unchanged');

  const routes = Stability.canEvaluate(layout);
  assert.ok(routes, 'official layout must remain evaluable');
  const plan = Battle.prepare(layout, routes);
  const spawns = [];
  Battle.simulate(plan, ['daomu3'], {
    score: video.reportedScore,
    difficulty: 1.3,
    spacing: map.spacing,
    intervalMs: map.intervalMs,
    baseLevel: map.baseLevel,
    scoreScale: map.scoreScale,
    entranceRule: map.entranceRule,
    randomBossIndex: 0,
    combatSeed: 0x4c415041,
    terminationPolicy: 'adaptive',
    onEvent(event) {
      if (event.type === 'spawn') spawns.push(event);
    },
  });

  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].id, 'daomu3');
  assert.equal(spawns[0].boss, true);
  assert.equal(spawns[0].hp, video.reportedBossHP);
});
