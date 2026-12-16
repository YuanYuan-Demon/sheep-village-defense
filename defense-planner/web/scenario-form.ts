import { maxSearchSeconds, maxSamples } from '../src/evaluation/limits.ts';
import { maps, mapWarnings } from '../src/evaluation/board-constraints.ts';
import { sampleFields } from './plan-state.ts';
import type { Plan } from './plan-state.ts';

type ScenarioFormOptions = {
  document: Document; getPlan: () => Plan; syncMapPicker: () => void;
  renderGemBudget: () => void; invalidate: () => void; save: () => void;
};
const numericFields = ['score', 'silver', 'target', ...sampleFields] as const;
type NumericField = typeof numericFields[number] | 'searchSeconds';
function validNumber(plan: Plan, key: NumericField, value: number): boolean {
  const max = key === 'score' ? maps[plan.scenario.map].scoreMax - 1 :
    key === 'silver' ? 20000000 : key === 'target' ? 100 :
    key === 'searchSeconds' ? maxSearchSeconds : maxSamples;
  const min = key === 'searchSeconds' || key === 'samples' ? 1 : 0;
  return Number.isFinite(value) && (key === 'target' || Number.isInteger(value)) && value >= min && value <= max;
}
export function createScenarioForm({ document, getPlan, syncMapPicker, renderGemBudget, invalidate, save }: ScenarioFormOptions) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing scenario element: ' + id);
    return element as T;
  };
  const input = (id: string) => $<HTMLInputElement>(id);
  function renderScenario(): void {
    const state = getPlan(), map = maps[state.scenario.map];
    syncMapPicker();
    input('score').value = String(state.scenario.score);
    input('score').max = String(map.scoreMax - 1);
    for (const field of ['silver', 'target', 'searchSeconds', ...sampleFields] as const)
      input(field).value = String(state.limits[field]);
    input('randomBossSamples').disabled = !map.randomBoss.length;
    input('bossSamples').disabled = !map.boss.length;
    renderGemBudget();
    input('allow-supports').checked = state.limits.supports;
    const details = '单波 ' + map.population + ' 人口 · ' + map.spacing + ' 帧出怪间隔。';
    $('scenario-note').textContent = [details, ...mapWarnings(state)].join(' ');
  }
  function setRunning(on: boolean): void {
    for (const id of ['run', 'search-objective', 'searchSeconds', 'evaluate', 'play-boss'])
      $<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>(id).disabled = on;
    $('stop').hidden = !on;
  }
  function changeNumber(key: NumericField): void {
    const control = input(key), state = getPlan();
    const value = control.valueAsNumber;
    if (control.disabled || !control.validity.valid || !validNumber(state, key, value)) return;
    if (key === 'score') state.scenario.score = value;
    else state.limits[key] = value;
    // Search duration does not affect evaluation of an existing result.
    if (key !== 'searchSeconds') invalidate();
    save();
  }
  function bind(): void {
    for (const key of [...numericFields, 'searchSeconds'] as const)
      input(key).addEventListener('change', () => changeNumber(key));
    input('allow-supports').addEventListener('change', () => {
      getPlan().limits.supports = input('allow-supports').checked;
      invalidate();
      save();
    });
  }
  return { renderScenario, setRunning, changeNumber, bind };
}
