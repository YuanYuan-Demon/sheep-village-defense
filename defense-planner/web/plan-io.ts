import { validatePlan } from './plan-state.ts';
import type { Plan } from './plan-state.ts';
import type { DisplayReport } from './report-view.ts';

export const maxPlanFileBytes = 250000;
export function serializePlan(plan: Plan, report: DisplayReport | null): string {
  return JSON.stringify({ schema: 2, ...plan, report }, null, 2);
}
export async function readPlan(file: Pick<File, 'size' | 'text'>): Promise<Plan> {
  if (file.size > maxPlanFileBytes) throw new Error('方案文件超过 250 KB。');
  return validatePlan(JSON.parse(await file.text()));
}
type PlanIOOptions = {
  document: Document; getPlan: () => Plan; getReport: () => DisplayReport | null;
  replacePlan: (plan: Plan, message: string) => void;
  evaluate: () => void; showBoardNotice: (message: string, error?: boolean) => void;
};
export function createPlanIO({ document, getPlan, getReport, replacePlan, evaluate, showBoardNotice }: PlanIOOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing import/export element: ' + id);
    return element;
  };
  function exportPlan(): void {
    const file = new Blob([serializePlan(getPlan(), getReport())], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = '羊村战斗方案.json';
      link.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  async function importPlan(): Promise<void> {
    const input = $('import-file') as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      replacePlan(await readPlan(file), '已导入阵容。');
      evaluate();
    } catch (error) {
      showBoardNotice('导入失败。' + (error instanceof Error ? error.message : String(error)), true);
    } finally { input.value = ''; }
  }
  function bind(): void {
    $('export').addEventListener('click', exportPlan);
    $('import').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', importPlan);
  }
  return { bind, exportPlan, importPlan };
}
