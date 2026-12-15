export type Phase = 'intensify' | 'explore' | 'escape';
export type PolicyState = { value: number; signature?: string; key?: readonly number[] };
export type PolicyOptions = {
  deterministic?: boolean;
  timeReward?: boolean;
  dynamicDestroy?: boolean;
  escape?: boolean;
  ucb?: boolean;
  compare?: (a: PolicyState, b: PolicyState) => number;
};
export type Observation = {
  work: number; elapsedMs: number; generated: number; legal: number;
  trained: number; duplicates: number; novel?: boolean; topologyRevisit?: boolean;
  removedWalls?: number; removedTowers?: number;
};
type PhaseRecord = { n: number; sum: number };
type RecentOutcome = { accepted: boolean; changed: boolean; duplicate: boolean };

const api = (() => {
  'use strict';

  const phases = {
    intensify: { exploration: .25, wall: .10, tower: .05, candidates: 16, trials: 6, temperature: .12, train: 2 },
    explore:   { exploration: .45, wall: .25, tower: .15, candidates: 20, trials: 9, temperature: .35, train: 3 },
    escape:    { exploration: .75, wall: .45, tower: .30, candidates: 24, trials: 12, temperature: .75, train: 3 },
  };
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const median = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : .1;

  // The controller operates only on outcome metadata, not battle/layout objects.
  function createController(names: string[], { deterministic = false, timeReward = true, dynamicDestroy = true,
    escape = true, ucb = true, compare = (a, b) => a.value - b.value }: PolicyOptions = {}) {
    if (!names.length || new Set(names).size !== names.length) throw new TypeError('ALNS 动作有误');
    const arms = names.map(name => ({ name, calls: 0, generated: 0, legal: 0, trained: 0, noOps: 0,
      accepted: 0, improvements: 0, reviewImprovements: 0, reviewCalls: 0, reviewMs: 0, reviewWork: 0, reward: 0, elapsedMs: 0,
      phases: Object.fromEntries(Object.keys(phases).map(p => [p, { n: 0, sum: 0 }])) as Record<Phase, PhaseRecord> }));
    const stats = { phase: 'intensify' as Phase, rounds: 0, stagnation: 0, longestStagnation: 0,
      restarts: 0, transitions: 0, escapeEpisodes: 0, escapeSuccesses: 0,
      acceptedUphill: 0, duplicateOffers: 0, topologyRevisits: 0, removedWalls: 0, removedTowers: 0,
      formalStagnation: 0, longestFormalStagnation: 0, formalImprovements: 0, formalEscapeImprovements: 0, rebases: 0,
      firstImprovementRound: null as number | null, phaseRounds: { intensify: 0, explore: 0, escape: 0 },
      operators: arms, bestValue: null as number | null };
    let best = Infinity, bestState: PolicyState | null = null, sinceRestart = 0, window: RecentOutcome[] = [], deltas: number[] = [], costs: number[] = [], phaseAge = 0;
    function observeBest(input: number | PolicyState) {
      const state = typeof input === 'number' ? { value: input } : input;
      if (bestState && compare(state, bestState) >= 0) return false;
      const { value } = state;
      bestState = state;
      if (stats.phase === 'escape') stats.escapeSuccesses++;
      best = value;
      stats.bestValue = value;
      stats.stagnation = 0;
      sinceRestart = 0;
      if (stats.phase !== 'intensify') changePhase('intensify');
      return true;
    }
    function changePhase(next: Phase) {
      if (next === stats.phase) return;
      stats.phase = next;
      stats.transitions++;
      phaseAge = 0;
      if (next === 'escape') stats.escapeEpisodes++;
    }
    function settings() {
      const p = phases[stats.phase];
      return { ...p, wall: dynamicDestroy ? p.wall : phases.intensify.wall,
        tower: dynamicDestroy ? p.tower : phases.intensify.tower,
        trials: dynamicDestroy ? p.trials : phases.intensify.trials };
    }
    function select(eligible: number[], random: () => number) {
      if (!eligible.length) throw new Error('没有可用 ALNS 动作');
      const phase = stats.phase;
      if (!ucb) return eligible[Math.floor(random() * eligible.length)];
      const cold = eligible.filter(i => arms[i].phases[phase].n < 1e-6);
      if (cold.length) return cold[Math.floor(random() * cold.length)];
      const total = eligible.reduce((sum, i) => sum + arms[i].phases[phase].n, 0);
      let winner = eligible[0], score = -Infinity;
      for (const index of eligible) {
        const { n, sum } = arms[index].phases[phase];
        const value = sum / n + settings().exploration * Math.sqrt(Math.log1p(total) / n);
        if (value > score) { winner = index; score = value; }
      }
      return winner;
    }
    function accept(current: PolicyState, candidate: PolicyState | null | undefined, random: () => number) {
      if (!candidate || candidate.signature === current.signature) return false;
      if (compare(candidate, current) <= 0) return true;
      const delta = Math.max(.000001, Math.abs(candidate.value - current.value));
      const temperature = clamp(median(deltas) * settings().temperature, .000001, 1.5);
      return random() < Math.exp(-delta / temperature);
    }
    function observe(index: number, current: PolicyState, candidate: PolicyState | null | undefined, accepted: boolean, info: Observation) {
      const phase = stats.phase, arm = arms[index], changed = !!candidate && candidate.signature !== current.signature;
      const improved = changed && compare(candidate, current) < 0;
      const global = changed && (!bestState || compare(candidate, bestState) < 0);
      const delta = changed ? Math.abs(candidate.value - current.value) : 0;
      const scale = Math.max(.000001, median(deltas));
      const gain = improved ? Math.min(1, delta / scale) : 0;
      const raw = !changed ? 0 : global ? 1 : improved ? .4 + .2 * gain : accepted && info.novel ? .1 : 0;
      const cost = deterministic ? Math.max(1, info.work) : Math.max(1, info.elapsedMs);
      const ref = Math.max(1, median(costs.length ? costs : [cost]));
      const reward = raw / (timeReward ? Math.sqrt(1 + cost / ref) : 1);
      // Discount all arms in the active phase, not just the selected arm.
      for (const a of arms) { const p = a.phases[phase]; p.n *= .98; p.sum *= .98; }
      const record = arm.phases[phase];
      record.n++; record.sum += reward;
      arm.calls++; arm.reward += reward; arm.elapsedMs += info.elapsedMs;
      arm.generated += info.generated; arm.legal += info.legal; arm.trained += info.trained;
      arm.noOps += Number(!changed); arm.accepted += Number(accepted); arm.improvements += Number(improved);
      stats.rounds++; stats.phaseRounds[phase]++; phaseAge++; sinceRestart++;
      stats.duplicateOffers += info.duplicates;
      stats.topologyRevisits += Number(Boolean(info.topologyRevisit));
      stats.removedWalls += info.removedWalls ?? 0; stats.removedTowers += info.removedTowers ?? 0;
      if (accepted && compare(candidate!, current) > 0) stats.acceptedUphill++;
      stats.formalStagnation++;
      stats.longestFormalStagnation = Math.max(stats.longestFormalStagnation, stats.formalStagnation);
      if (delta > 0) { deltas.push(delta); if (deltas.length > 16) deltas.shift(); }
      costs.push(cost); if (costs.length > 24) costs.shift();
      window.push({ accepted, changed, duplicate: Boolean(info.topologyRevisit) || info.generated > 0 && info.duplicates / info.generated >= .5 });
      if (window.length > 8) window.shift();
      if (global) {
        if (stats.firstImprovementRound === null) stats.firstImprovementRound = stats.rounds;
        observeBest(candidate);
      } else {
        stats.stagnation++;
        stats.longestStagnation = Math.max(stats.longestStagnation, stats.stagnation);
      }
      if (!escape || global) return;
      const frozen = window.length === 8 && window.filter(x => x.accepted).length <= 1;
      const cycling = window.length === 8 && window.filter(x => x.duplicate).length >= 5;
      if (phaseAge >= 4 && stats.phase === 'intensify' && (sinceRestart >= 6 || frozen || cycling)) changePhase('explore');
      if (phaseAge >= 4 && stats.phase === 'explore' && (sinceRestart >= 14 || frozen || cycling)) changePhase('escape');
    }
    function shouldRestart(currentValue: number) {
      return escape && stats.phase === 'escape' && phaseAge >= 6 &&
        (sinceRestart >= 26 || currentValue - best > 4 * Math.max(.000001, median(deltas)));
    }
    function restart() {
      stats.restarts++; sinceRestart = 0; window = []; changePhase('explore');
    }
    function reviewImproved(index: number | null | undefined, phase: Phase) {
      if (index == null) return;
      const arm = arms[index];
      arm.reviewImprovements++;
      // The candidate carries its origin and phase; do not credit the current action.
      const p = arm.phases[phase];
      p.sum += .15 * Math.min(1, p.n);
    }
    function reviewOutcome(index: number | null | undefined, phase: Phase | undefined, improved: boolean, elapsedMs: number, work: number) {
      if (index != null) {
        const arm = arms[index], record = arm.phases[phase!];
        arm.reviewCalls++; arm.reviewMs += elapsedMs; arm.reviewWork += work;
        // Treat a delayed review as a separate discounted observation. Failed
        // reviews earn zero; successes are more informative than training gain.
        const cost = deterministic ? Math.max(1, work) : Math.max(1, elapsedMs);
        const ref = Math.max(1, median(costs.length ? costs : [cost]));
        record.n += 1;
        if (improved) {
          arm.reviewImprovements++;
          record.sum += 2 / (timeReward ? Math.sqrt(1 + cost / ref) : 1);
        }
      }
      if (improved) {
        stats.formalImprovements++;
        if (phase === 'escape') stats.formalEscapeImprovements++;
        stats.formalStagnation = 0;
        sinceRestart = 0; window = [];
        changePhase('intensify');
      }
    }
    function rebase(state: PolicyState) {
      bestState = state; best = state.value; stats.bestValue = best;
      stats.stagnation = 0; sinceRestart = 0; phaseAge = 0; window = []; deltas = [];
      stats.rebases++;
      changePhase('intensify');
      for (const arm of arms) for (const record of Object.values(arm.phases)) { record.n = 0; record.sum = 0; }
    }
    return { stats, observeBest, settings, select, accept, observe, shouldRestart, restart, reviewImproved, reviewOutcome, rebase };
  }
  const api = { createController };
  return api;
})();
export { api as default, api as SolverAlnsPolicy, api as 'module.exports' };
