import BattleData from '../src/data/data.js';
import type { Building, TowerCell } from '../src/simulation/tower-attributes.ts';
import type { GridKey } from '../src/simulation/grid-geometry.ts';
import type { Plan } from './plan-state.ts';

const gemNames: Readonly<Record<string, string>> = BattleData.gems;
const gemColors: Readonly<Record<string, string>> = BattleData.gemColors;
export const gemColor = (id: string): string => id.slice(0, -1);

type GemBudgetRow = {
  element: HTMLDivElement; quantity: HTMLSpanElement; minus: HTMLButtonElement; plus: HTMLButtonElement;
};
type GemUiOptions = {
  document: Document; getPlan: () => Plan; getSelected: () => GridKey;
  invalidate: () => void; save: () => void; updateBoard: () => void;
};
function isTower(cell: Building | undefined): cell is TowerCell {
  return !!cell && Object.hasOwn(BattleData.towers, cell.type);
}

export function createGemUi({ document, getPlan, getSelected, invalidate, save, updateBoard }: GemUiOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing gem element: ' + id);
    return element;
  };

  function createGemIcon(id: string) {
    const icon = document.createElement('i');
    icon.className = 'gem-icon gem-' + gemColor(id) + ' gem-tier-' + id.at(-1);
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function gemButton(label: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    return button;
  }

  const gemBudgetRows = new Map<string, GemBudgetRow>();
  const gemCatalogButtons = new Map<string, HTMLButtonElement>();
  let selectedGemColor = Object.keys(gemColors)[0];

  function renderGemBudget() {
    let total = 0;
    for (const [id, row] of gemBudgetRows) {
      const count = getPlan().limits.gems[id] ?? 0;
      total += count;
      row.element.hidden = count === 0;
      row.quantity.textContent = String(count);
      row.minus.disabled = count === 0;
      row.plus.disabled = count >= 99;
      const add = gemCatalogButtons.get(id);
      if (add) add.disabled = count >= 99;
    }
    $('gem-budget-empty').hidden = total > 0;
    $('gem-budget-total').textContent = '共 ' + total + ' 颗';
  }

  function changeGemBudget(id: string, delta: -1 | 1) {
    const row = gemBudgetRows.get(id);
    if (!row || (delta !== -1 && delta !== 1)) return;
    const gems = getPlan().limits.gems;
    const previous = gems[id] ?? 0;
    const next = Math.max(0, Math.min(99, previous + delta));
    if (next === previous) return;
    const restoreFocus = next === 0 && row.element.contains(document.activeElement);
    gems[id] = next;
    invalidate();
    renderGemBudget();
    save();
    if (restoreFocus) $('gem-add-toggle').focus();
  }

  function renderGemCatalog() {
    for (const button of $('gem-color-filters').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.color === selectedGemColor));
    }
    for (const [id, button] of gemCatalogButtons) {
      button.hidden = gemColor(id) !== selectedGemColor;
    }
  }

  function initGemBudget() {
    const toggle = $('gem-add-toggle');
    toggle.addEventListener('click', () => {
      const picker = $('gem-picker');
      picker.hidden = !picker.hidden;
      toggle.setAttribute('aria-expanded', String(!picker.hidden));
      toggle.textContent = picker.hidden ? '＋ 添加宝石' : '收起选择';
    });
    for (const [color, name] of Object.entries(gemColors)) {
      const filter = gemButton(name + '色宝石', () => {
        selectedGemColor = color;
        renderGemCatalog();
      });
      filter.dataset.color = color;
      filter.append(createGemIcon(color + '3'), name);
      $('gem-color-filters').append(filter);
    }
    for (const [id, name] of Object.entries(gemNames)) {
      const row = document.createElement('div');
      row.className = 'gem-budget-row';
      const title = document.createElement('div');
      title.className = 'gem-item-name';
      title.append(createGemIcon(id), name);
      const controls = document.createElement('div');
      controls.className = 'gem-quantity-controls';
      const minus = gemButton('减少' + name, () => changeGemBudget(id, -1));
      minus.textContent = '−';
      const quantity = document.createElement('span');
      quantity.className = 'gem-quantity';
      quantity.setAttribute('aria-label', name + '数量');
      const plus = gemButton('增加' + name, () => changeGemBudget(id, 1));
      plus.textContent = '＋';
      controls.append(minus, quantity, plus);
      row.append(title, controls);
      $('gem-budgets').append(row);
      gemBudgetRows.set(id, { element: row, quantity, minus, plus });

      const add = gemButton('添加' + name, () => changeGemBudget(id, 1));
      add.className = 'gem-catalog-item';
      add.append(createGemIcon(id), name, ' ＋');
      $('gem-catalog').append(add);
      gemCatalogButtons.set(id, add);
    }
    renderGemCatalog();
    renderGemBudget();
  }

  const cellGemOptions = new Map<string, HTMLButtonElement>();

  function appendGemName(element: HTMLElement, id: string) {
    if (id) element.append(createGemIcon(id), gemNames[id]);
    else element.append('无');
  }

  function closeCellGemPicker(restoreFocus = false) {
    $('cell-gem-menu').hidden = true;
    $('cell-gem').setAttribute('aria-expanded', 'false');
    if (restoreFocus && !($('cell-gem') as HTMLButtonElement).disabled) $('cell-gem').focus();
  }

  function renderCellGemPicker(enabled: boolean, id?: string) {
    const trigger = $('cell-gem') as HTMLButtonElement;
    trigger.disabled = !enabled;
    closeCellGemPicker();
    const value = $('cell-gem-value');
    value.replaceChildren();
    appendGemName(value, id || '');
    for (const [gem, button] of cellGemOptions) {
      button.setAttribute('aria-pressed', String(gem === (id || '')));
    }
  }

  function chooseCellGem(id: string) {
    const cell = getPlan().cells[getSelected()];
    if (($('cell-gem') as HTMLButtonElement).disabled || !isTower(cell)) {
      closeCellGemPicker();
      return;
    }
    if (id && !Object.hasOwn(gemNames, id)) return;
    if ((cell.gem || '') !== id) {
      cell.gem = id;
      updateBoard();
    }
    closeCellGemPicker(true);
  }

  function initCellGemPicker() {
    const trigger = $('cell-gem') as HTMLButtonElement;
    const menu = $('cell-gem-menu');
    const picker = $('cell-gem-picker');
    for (const id of ['', ...Object.keys(gemNames)]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell-gem-option';
      appendGemName(button, id);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => chooseCellGem(id));
      menu.append(button);
      cellGemOptions.set(id, button);
    }
    function openPicker() {
      if (trigger.disabled) return;
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      const cell = getPlan().cells[getSelected()];
      const current = isTower(cell) ? cell.gem || '' : '';
      cellGemOptions.get(current)?.focus();
    }
    trigger.addEventListener('click', () => {
      if (menu.hidden) openPicker();
      else closeCellGemPicker(true);
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openPicker();
      }
    });
    picker.addEventListener('keydown', (event) => {
      if (menu.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCellGemPicker(true);
        return;
      }
      const buttons = [...cellGemOptions.values()];
      const index = buttons.findIndex(button => button === document.activeElement);
      if (index < 0) return;
      const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length
        : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
      if (next >= 0) {
        event.preventDefault();
        buttons[next].focus();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (!menu.hidden && !picker.contains(event.target as Node | null)) closeCellGemPicker();
    });
    document.addEventListener('focusin', (event) => {
      if (!menu.hidden && !picker.contains(event.target as Node | null)) closeCellGemPicker();
    });
  }

  return { createGemIcon, initGemBudget, renderGemBudget, changeGemBudget,
    initCellGemPicker, renderCellGemPicker, chooseCellGem };
}
