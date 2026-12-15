import { position, inside } from '../src/simulation/grid-geometry.ts';
import { canBuild } from '../src/simulation/terrain.ts';
import { towers, supports, inAura } from '../src/simulation/tower-attributes.ts';
import type { SupportStat, Building, TowerCell } from '../src/simulation/tower-attributes.ts';
import type { GridKey } from '../src/simulation/grid-geometry.ts';
import type { Plan } from './plan-state.ts';

const format = new Intl.NumberFormat('zh-CN');
const formatNumber = (value: number) => format.format(value);
const supportStats = { rate: '攻速', damage: '攻击', range: '射程' };
export const supportEffect = ({ kind, multiplier }: Pick<SupportStat, 'kind' | 'multiplier'>): string => kind
  ? supportStats[kind] + ' +' + Math.round((multiplier - 1) * 100) + '%' : '节日装饰';
export const supportInfo = (support: SupportStat): string => [
  supportEffect(support),
  ...(support.kind ? ['同行同列 ' + support.range + ' 格'] : []),
  formatNumber(support.price) + ' 银币',
  ...(support.limit !== null && support.limit > 0 ? ['每图最多 ' + support.limit + ' 个'] : []),
  '阻挡地面狼',
].join(' · ');

type CellEditorOptions = {
  document: Document;
  getPlan: () => Plan;
  getSelected: () => GridKey;
  renderCellBuildingPicker: (enabled: boolean, id: string) => void;
  renderCellGemPicker: (enabled: boolean, id?: string) => void;
  updateBoard: () => void;
};

function isTower(cell: Building | undefined): cell is TowerCell {
  return !!cell && 'level' in cell;
}

export function createCellEditor({ document, getPlan, getSelected,
  renderCellBuildingPicker, renderCellGemPicker, updateBoard }: CellEditorOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing cell editor element: ' + id);
    return element;
  };
  const levelInput = () => $('cell-level') as HTMLInputElement;

  function renderEditor(): void {
    const state = getPlan(), selected = getSelected();
    const cell = state.cells[selected];
    const [x, y] = position(selected);
    const editable = inside(state, x, y) && canBuild(state, x, y);
    const tower = isTower(cell) ? cell : undefined;
    const support = cell && supports[cell.type];
    $('selected-cell').textContent = selected;
    renderCellBuildingPicker(editable, cell?.type ?? '');
    const input = levelInput();
    input.disabled = !editable || !tower;
    input.value = tower ? String(tower.level) : '';
    input.max = tower ? String(towers[tower.type].lev_max) : '100';
    renderCellGemPicker(editable && Boolean(tower), tower?.gem ?? '');
    let affected = 0;
    for (const button of $('board').querySelectorAll<HTMLElement>('.tower')) {
      const key = button.dataset.cell;
      const covered = Boolean(support?.kind && key && inAura(support, x, y, ...position(key)));
      button.classList.toggle('aura-target', covered);
      if (covered) affected++;
    }
    $('selected-support').hidden = !support;
    $('selected-support').textContent = support
      ? supportInfo(support) + (support.kind ? ' · 范围内 ' + affected + ' 座塔' : '') : '';
  }

  function changeLevel(): void {
    const input = levelInput();
    if (input.disabled || !input.value || !input.reportValidity()) return;
    const state = getPlan(), selected = getSelected();
    const cell = state.cells[selected];
    const [x, y] = position(selected);
    if (!isTower(cell) || !inside(state, x, y) || !canBuild(state, x, y)) return;
    const level = input.valueAsNumber;
    if (!Number.isInteger(level) || level < 1 || level > towers[cell.type].lev_max) return;
    cell.level = level;
    updateBoard();
  }

  function bind(): void {
    levelInput().addEventListener('change', changeLevel);
  }

  return { renderEditor, changeLevel, bind };
}
