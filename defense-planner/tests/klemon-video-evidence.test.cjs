'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const root = path.resolve(__dirname, '../..');
const index = fs.readFileSync(path.join(root, 'docs/validation/video-index.jsonl'), 'utf8')
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const video = index.find(row => row.id === 'BV17r42147KB-p1');

test('克勒蒙村魔术师加林录像：技能提示、BOSS 数据及实际 spawn HP 一致', () => {
  assert.ok(video, 'video-index must include the inspected original MP4');
  assert.equal(video.kind, 'stage-boss');
  assert.equal(video.version, '怀旧服');
  assert.equal(video.reportedBossHP, 500000);
  assert.equal(video.reportedCostSilver, 1980000);
  assert.equal(video.videoFrameRate, 25);
  assert.equal(video.videoFrameCount, 2604);
  assert.equal(video.videoSha256,
    'db4cfd8627c21e96efb2c0dc3e79436f926e78b21d16047e12192201e1df6c32');

  const map = Battle.maps.m0G;
  const wolf = Battle.wolves.mssjl;
  assert.equal(map.name, '克勒蒙村');
  assert.ok(map.boss.includes('mssjl'));
  assert.equal(wolf.name, '魔术师加林');
  assert.deepEqual(wolf.hp_factor, { a: 500000, b: 0, c: 0 });

  const invisible = wolf.events.find(skill => skill.kind === 'invisible');
  assert.ok(invisible);
  assert.equal(invisible.duration, 4.4);
  assert.equal(invisible.cooldown, 10);
  assert.deepEqual(invisible.health, [1, 2, 3, 4]);

  const blink = wolf.events.find(skill => skill.kind === 'blink');
  assert.ok(blink);
  assert.equal(blink.params[0], 1000);
  assert.equal(blink.cooldown, 9);
  assert.deepEqual(blink.health, [2, 3, 4]);

  const layout = JSON.parse(fs.readFileSync(
    path.join(root, 'defense-planner/layouts/克勒蒙村-玩家-普通挂机-234w.json'), 'utf8'));
  assert.equal(layout.scenario.map, 'm0G');
  const routes = Stability.canEvaluate(layout);
  assert.ok(routes, 'existing Klemon layout must remain evaluable');
  const plan = Battle.prepare(layout, routes);
  const spawns = [];
  Battle.simulate(plan, ['mssjl'], {
    score: layout.scenario.score,
    difficulty: 1,
    spacing: map.spacing,
    intervalMs: map.intervalMs,
    baseLevel: map.baseLevel,
    scoreScale: map.scoreScale,
    entranceRule: map.entranceRule,
    bossWave: true,
    combatSeed: 0x4d53534a,
    terminationPolicy: 'adaptive',
    onEvent(event) {
      if (event.type === 'spawn' && event.id === 'mssjl') spawns.push(event);
    },
  });

  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].boss, true);
  assert.equal(spawns[0].multiplier, 1);
  assert.equal(spawns[0].hp, video.reportedBossHP);
});
