import type { BattleResult } from '../simulation/battle-contracts.ts';
import type { Routes } from '../simulation/route-graph.ts';
import type { EvaluationBoard } from './board-constraints.ts';
import type { WaveSample } from './wave-sampling.ts';
import { prepareEvaluator, type Checkpoint } from './formal-review.ts';
import { stats, addResult, type EvaluationStats } from './evaluation-stats.ts';
import { compareKeys, residualThreat } from './defense-objective.ts';

export function compareTrial(a: EvaluationStats, b: EvaluationStats, remaining = 0) {
  return b.wins - a.wins - remaining || compareKeys(residualThreat(a), residualThreat(b));
}

// Order repeated trials by observed difficulty, with the last kill margin
// breaking ties. Measurements from a different board can never reject a trial.
export function trialScreen() {
  const history = new Map<WaveSample, { losses: number; waves: number; margin: number }>();
  return async (board: EvaluationBoard, routes: Routes, waves: readonly WaveSample[],
    checkpoint: Checkpoint | undefined, eligible: (trial: EvaluationStats, remaining: number) => boolean,
    { requiredMargin, reuse }: { requiredMargin?: number; reuse?: Map<WaveSample, BattleResult> } = {}) => {
    // A second budget allocation can reach exactly the same board. Reuse
    // only its own results, preserving the index of every repeated wave.
    const tested: (BattleResult | undefined)[] = reuse ? waves.map(wave => reuse.get(wave)) : [];
    const order = waves.map((wave, index) => {
      const past = history.get(wave);
      return { wave, index, risk: past ? past.losses / (past.waves + 1) : 0, margin: past?.margin ?? Infinity };
    }).filter(item => !tested[item.index]).sort((a, b) => b.risk - a.risk || a.margin - b.margin);
    // Rebuild the short training prefix in canonical index order, leaving
    // untested waves empty. This also preserves non-integer HP addition.
    const observed = () => {
      const result = stats();
      for (const test of tested) if (test) addResult(result, test);
      return result;
    };
    if (order.length < waves.length) {
      const partial = observed();
      if (!eligible(partial, order.length)) return null;
      if (!order.length) return partial;
    }
    let count = 0;
    const ruledOut = Symbol('试打候选无法入围');
    try {
      await prepareEvaluator(board, routes)(order.map(t => t.wave), checkpoint, undefined, undefined, (wave, test) => {
        tested[order[count++].index] = test;
        reuse?.set(wave, test);
        const past = history.get(wave) ?? { losses: 0, waves: 0, margin: Infinity };
        past.waves++;
        past.margin = test.minMargin;
        if (test.leaks || test.pending || (requiredMargin !== undefined && test.minMargin < requiredMargin)) past.losses++;
        history.set(wave, past);
        if (count < order.length && !eligible(observed(), order.length - count)) throw ruledOut;
      });
    } catch (error) {
      if (error !== ruledOut) throw error;
      return null;
    }
    const result = observed();
    return eligible(result, 0) ? result : null;
  };
}

// Only pass members of the same formal sample set to progressive review.
// The evaluator commits probes once, in canonical order. These observations
// affect scheduling only, never the incumbent's repair examples.
export function formalProbes() {
  const recent = new Set<WaveSample>();
  function observe(wave: WaveSample) {
    recent.delete(wave);
    recent.add(wave);
    // Bounded by one default ordinary batch. Keep this separate from
    // the eight canonical examples per family used to generate repairs.
    if (recent.size > 512) recent.delete(recent.values().next().value!);
  }
  function probes(failures: readonly { wave: WaveSample }[]) {
    return [...recent, ...failures.map(({ wave }) => wave)];
  }
  return { observe, probes };
}
