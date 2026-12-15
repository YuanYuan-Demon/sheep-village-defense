export type AlnsLayout = { id: number; value: number };
export type AlnsRun = AlnsLayout & { iterations: number };
export type AlnsConfig = { operators: string[]; runs: AlnsRun[]; seed: number; operatorWeights?: number[] };
export type AlnsProposal = { operator: number; id: number; run: number; iteration: number };
export type Propose = (proposal: AlnsProposal) => AlnsLayout | Promise<AlnsLayout>;
export type Checkpoint = () => void | Promise<void>;

const api = (() => {
  'use strict';

  function randomForSolver(seed: number): () => number {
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

  function chooseOperator(weights: number[], random: () => number): number {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const draw = random();
    let cumulative = 0;
    for (let index = 0; index < weights.length - 1; index++) {
      cumulative += weights[index] / total;
      if (draw < cumulative) return index;
    }
    return weights.length - 1;
  }

  async function runAlns({ operators, runs, seed, operatorWeights }: AlnsConfig, propose: Propose, checkpoint?: Checkpoint): Promise<AlnsLayout[]> {
    const validLayout = (layout: AlnsLayout) => layout && Number.isSafeInteger(layout.id) && Number.isFinite(layout.value);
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
    const random = randomForSolver(seed);
    const results: AlnsLayout[] = [];
    for (const [run, { id, value, iterations }] of runs.entries()) {
      let current = { id, value };
      let best = current;
      let temperature = 0.11;
      const cooling = (temperature - 0.012) / Math.max(1, iterations);
      const weights = operatorWeights ?? operators.map(() => 1);

      for (let iteration = 0; iteration < iterations; iteration++) {
        await checkpoint?.();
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
      results.push(best);
    }
    await checkpoint?.();
    return results;
  }

  const api = { runAlns };
  return api;
})();
export { api as default, api as SolverAlns, api as 'module.exports' };
