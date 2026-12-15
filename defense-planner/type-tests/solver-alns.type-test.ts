import SolverAlns from '../src/optimizer/solver-alns.ts';
import SolverAlnsPolicy from '../src/optimizer/solver-alns-policy.ts';
import type { AlnsLayout, AlnsConfig } from '../src/optimizer/solver-alns.ts';
import type { Phase, PolicyState } from '../src/optimizer/solver-alns-policy.ts';

const config: AlnsConfig = {
  operators: ['add'], runs: [{ id: 0, value: 1, iterations: 2 }], seed: 1,
};
const results: Promise<AlnsLayout[]> = SolverAlns.runAlns(config, async p => ({
  id: p.id + 1, value: p.iteration + 1,
}), async () => {});
const current: PolicyState = { signature: 'a', value: 1, key: [1] };
const candidate: PolicyState = { signature: 'b', value: 0, key: [0] };
const controller = SolverAlnsPolicy.createController(['add'], { deterministic: true });
controller.observeBest(current);
const phase: Phase = controller.stats.phase;
const action: number = controller.select([0], () => 0);
const accepted: boolean = controller.accept(current, candidate, () => 0);
controller.observe(action, current, candidate, accepted, {
  work: 1, elapsedMs: 1, generated: 1, legal: 1, trained: 1, duplicates: 0,
});
controller.reviewOutcome(action, phase, true, 1, 1);
void results;

// @ts-expect-error seed must be numeric
SolverAlns.runAlns({ ...config, seed: '1' }, p => ({ id: p.id, value: 0 }));
// @ts-expect-error candidate value must be numeric
SolverAlns.runAlns(config, p => ({ id: p.id, value: '0' }));
// @ts-expect-error eligible operators must be numeric indices
controller.select(['add'], () => 0);
// @ts-expect-error unknown phase
controller.reviewOutcome(action, 'unknown', true, 1, 1);
