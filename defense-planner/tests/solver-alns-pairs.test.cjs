'use strict';
const Battle = require('../src/simulation/battle.js');
const SolverEvaluation = require('../src/optimizer/solver-evaluation.js');
const SolverNeighborhoods = require('../src/optimizer/solver-neighborhoods.js');
const Stability = require('../src/evaluation/stability.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');
const B = Battle;
const S = Stability;
const fixtures = [
  ['艾伊尔村', require('../layouts/艾伊尔村-玩家-稳定挂机-32w.json')],
  ['安蒂亚村', require('../layouts/安蒂亚村-玩家-严谨挂机-10w.json')],
];
for (const [name, board] of fixtures) test(name + '：强破坏组合产生合法候选且不改动父阵', async () => {
  const snapshot = JSON.stringify(board);
  const caps = board.limits, routes = B.findRoutes(board);
  const canUseRoutes = next => routes.ground.every((path, i) => !path || next.ground[i])
    && routes.air.every((path, i) => !path || next.air[i]);
  const evaluation = SolverEvaluation.create(board, B.maps[board.scenario.map]);
  const entry = { board, routes, cost: B.budget(board.cells).total, quick: evaluation.inspect(board, routes) };
  let seed = 12345;
  const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const positions = [];
  for (let y = 0; y < board.height; y++) for (let x = 0; x < board.width; x++)
    if (B.canBuild(board, x, y)) positions.push([B.cellKey(x, y), x, y]);
  const context = { caps, next, checkpoint: async () => {}, positions, evaluation, canUseRoutes };
  assert.equal(SolverNeighborhoods.create(context).some(a => a.joint), false);
  const actions = SolverNeighborhoods.create({ ...context, adaptive: true }).filter(a => a.joint);
  assert.equal(actions.length, 4);
  for (const action of actions) {
    assert.ok(action.eligible(entry), action.name);
    const output = await action.propose(entry, 1, { wall: .45, tower: .30, candidates: 24, trials: 12 });
    assert.ok(output.removedWalls <= 12 && output.removedTowers <= 8, action.name);
    const valid = output.candidates.filter(candidate => S.validateCandidate(candidate, caps, canUseRoutes));
    assert.ok(valid.some(candidate => JSON.stringify(candidate.cells) !== JSON.stringify(board.cells)), action.name);
  }
  assert.equal(JSON.stringify(board), snapshot);
});
