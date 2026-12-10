(() => {
  'use strict';

  function randomForSolver(seed) {
    if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError('求解器随机种子有误。');
    // Keep the historic stream for the default seed; use SplitMix64 for other seeds.
    if (seed !== 0x5c3de452) {
      let x = BigInt(seed);
      return () => {
        x = BigInt.asUintN(64, x + 0x9e3779b97f4a7c15n);
        let z = x;
        z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
        z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
        return Number((z ^ (z >> 31n)) >> 11n) / 2 ** 53;
      };
    }
    // NumPy default_rng(0x5c3de452) starts PCG64 with this state and stream.
    let state = 26550069694670188853706229922815897939n;
    const increment = 259240985917221331932023639780585320045n;
    const multiplier = 47026247687942121848144207491837523525n;
    return () => {
      state = BigInt.asUintN(128, state * multiplier + increment);
      const rotation = state >> 122n;
      const mixed = BigInt.asUintN(64, (state >> 64n) ^ state);
      const word = BigInt.asUintN(64, (mixed >> rotation) | (mixed << ((64n - rotation) & 63n)));
      return Number(word >> 11n) / 2 ** 53;
    };
  }

  function chooseOperator(weights, random) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const draw = random();
    let cumulative = 0;
    for (let index = 0; index < weights.length - 1; index++) {
      cumulative += weights[index] / total;
      if (draw < cumulative) return index;
    }
    return weights.length - 1;
  }

  // Persistent, seed-driven scheduling for timed search. Work is a deterministic
  // proxy, not elapsed time: profiling and machine load must not alter selection.
  function createAlnsScheduler(operators) {
    if (!Array.isArray(operators) || !operators.length || new Set(operators).size !== operators.length
        || operators.some(name => typeof name !== 'string' || !name)) {
      throw new TypeError('ALNS 算子有误。');
    }
    const arms = operators.map(name => ({ name, calls: 0, noOps: 0, accepted: 0,
      improved: 0, reward: 0, work: 0, utility: 1, last: -1 }));
    const stats = { rounds: 0, stagnation: 0, maxStagnation: 0, explorations: 0,
      escapeSelections: 0, uphillAccepted: 0, operators: arms };
    const maze = operators.indexOf('迷宫重构');
    let globalBest = Infinity;
    const scheduler = {
      stats,
      last: null,
      begin(value) {
        if (value < globalBest) {
          globalBest = value;
          stats.stagnation = 0;
        }
      },
      pick(random) {
        const escaping = stats.stagnation >= 12;
        const overdue = arms.reduce((a, b) => a.last <= b.last ? a : b);
        let operator;
        let explore = true;
        // Periodically try a topology change even if its immediate return is low.
        if (escaping && maze >= 0 && (stats.stagnation - 12) % 6 === 0) {
          operator = maze;
          stats.escapeSelections++;
        } else if (!overdue.calls || stats.rounds - overdue.last >= Math.max(12, 3 * arms.length)) {
          operator = arms.indexOf(overdue);
        } else if (random() < (escaping ? .35 : .15)) {
          operator = Math.floor(random() * arms.length);
        } else {
          explore = escaping;
          operator = chooseOperator(arms.map(arm => .02 + arm.utility), random);
        }
        if (explore) stats.explorations++;
        return { operator, explore };
      },
      temperature(iteration, iterations) {
        const base = .11 - .098 * iteration / Math.max(1, iterations);
        return stats.stagnation >= 12
          ? Math.max(base, Math.min(.22, .11 + .004 * (stats.stagnation - 12)))
          : Math.max(.012, base);
      },
      observe(operator, current, candidate, accepted) {
        const arm = arms[operator];
        const changed = candidate.id !== current.id;
        const improved = changed && candidate.value < current.value;
        const globalImprovement = changed && candidate.value < globalBest;
        const work = Number.isFinite(candidate.work) && candidate.work >= 1 ? candidate.work : 1;
        const reward = !changed ? 0 : globalImprovement ? 5 : improved ? 3
          : accepted ? (candidate.novelTopology ? .4 : candidate.value > current.value ? .1 : 0) : 0;
        arm.last = stats.rounds++;
        arm.calls++;
        arm.work += work;
        arm.reward += reward;
        if (!changed) arm.noOps++;
        if (accepted && changed) arm.accepted++;
        if (improved) arm.improved++;
        if (accepted && changed && candidate.value > current.value) stats.uphillAccepted++;
        // Recent reward per unit work, with a nonzero exploration floor in pick().
        arm.utility = .85 * arm.utility + .15 * reward / work;
        if (globalImprovement) {
          globalBest = candidate.value;
          stats.stagnation = 0;
        } else {
          stats.stagnation++;
          stats.maxStagnation = Math.max(stats.maxStagnation, stats.stagnation);
        }
      },
    };
    return scheduler;
  }

  async function runAlns({ operators, runs, seed, operatorWeights, scheduler }, propose, checkpoint) {
    const validLayout = (layout) => layout && Number.isSafeInteger(layout.id) && Number.isFinite(layout.value);
    if (!Array.isArray(operators) || !Array.isArray(runs) || typeof propose !== 'function'
        || operators.some((name) => typeof name !== 'string' || !name)
        || new Set(operators).size !== operators.length
        || (runs.length && !operators.length)
        || runs.some((run) => !validLayout(run) || !Number.isSafeInteger(run.iterations) || run.iterations < 0)) {
      throw new TypeError('ALNS 的算子或初始阵容有误。');
    }
    if (operatorWeights !== undefined && (!Array.isArray(operatorWeights)
        || operatorWeights.length !== operators.length || operatorWeights.some((weight) => !Number.isFinite(weight) || weight <= 0))) {
      throw new TypeError('ALNS 算子权重有误。');
    }
    if (scheduler && (operatorWeights !== undefined || scheduler.stats.operators.length !== operators.length
        || scheduler.stats.operators.some((arm, i) => arm.name !== operators[i]))) {
      throw new TypeError('ALNS 调度器与算子不匹配。');
    }
    const random = randomForSolver(seed);
    const results = [];
    for (const [run, { id, value, iterations }] of runs.entries()) {
      let current = { id, value };
      let best = current;
      scheduler?.begin(value);
      let temperature = 0.11;
      const cooling = (temperature - 0.012) / Math.max(1, iterations);
      const weights = operatorWeights ?? operators.map(() => 1);

      for (let iteration = 0; iteration < iterations; iteration++) {
        await checkpoint?.();
        if (scheduler) {
          const { operator, explore } = scheduler.pick(random);
          const candidate = await propose({ operator, id: current.id, run, iteration, explore });
          if (!validLayout(candidate)) throw new TypeError('改阵算子未返回有效的阵容编号及评分。');
          const accepted = candidate.id !== current.id
            && Math.exp((current.value - candidate.value) / scheduler.temperature(iteration, iterations)) >= random();
          scheduler.observe(operator, current, candidate, accepted);
          const state = { id: candidate.id, value: candidate.value };
          if (state.value < best.value && candidate.id !== current.id) best = state;
          if (accepted) current = state;
          continue;
        }
        const operator = chooseOperator(weights, random);
        random(); // Python's roulette also draws for the sole repair operator.
        const candidate = await propose({ operator, id: current.id, run, iteration });
        if (!validLayout(candidate)) throw new TypeError('改阵算子未返回有效的阵容编号及评分。');
        const accepted = Math.exp((current.value - candidate.value) / temperature) >= random();
        temperature = Math.max(0.012, temperature - cooling);

        let reward = 0;
        if (candidate.value < best.value) {
          reward = 5;
          best = candidate;
          current = candidate;
        } else if (accepted) {
          reward = candidate.value < current.value ? 3 : 1;
          current = candidate;
        }
        weights[operator] = operatorWeights
          ? Math.max(0.05, 0.85 * weights[operator] + (1 - 0.85) * reward)
          : 0.85 * weights[operator] + (1 - 0.85) * reward;
      }
      if (scheduler) scheduler.last = current;
      results.push(best);
    }
    await checkpoint?.();
    return results;
  }

  const api = { runAlns, createAlnsScheduler };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.SolverAlns = api;
})();
