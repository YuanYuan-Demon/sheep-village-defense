(() => {
  'use strict';

  function randomForSolver(seed) {
    if (seed !== 0x5c3de452) throw new RangeError('求解器随机种子有误。');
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

  async function runAlns({ operators, runs, seed }, propose, checkpoint) {
    const random = randomForSolver(seed);
    const results = [];
    for (const [run, { id, value, iterations }] of runs.entries()) {
      let current = { id, value };
      let best = current;
      let temperature = 0.11;
      const cooling = (temperature - 0.012) / Math.max(1, iterations);
      const weights = operators.map(() => 1);

      for (let iteration = 0; iteration < iterations; iteration++) {
        await checkpoint?.();
        const operator = chooseOperator(weights, random);
        random(); // Python's roulette also draws for the sole repair operator.
        const candidate = await propose({ operator, id: current.id, run, iteration });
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
        weights[operator] = 0.85 * weights[operator] + (1 - 0.85) * reward;
      }
      results.push(best);
    }
    await checkpoint?.();
    return results;
  }

  globalThis.BrowserAlns = { runAlns };
})();
