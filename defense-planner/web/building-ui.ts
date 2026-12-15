import { position } from '../src/simulation/grid-geometry.ts';
import { canBuild } from '../src/simulation/terrain.ts';
import { towers, supports, towerTypes } from '../src/simulation/tower-attributes.ts';
import { isTowerType, isSupportType, supportLimit } from './plan-state.ts';
import type { Plan } from './plan-state.ts';
import type { GridKey } from '../src/simulation/grid-geometry.ts';
import type { BoardTool } from './board-editor.ts';

type BuildingUiOptions = {
  document: Document; getPlan: () => Plan; getSelected: () => GridKey;
  updateBoard: () => void; renderEditor: () => void;
  showBoardNotice: (message: string, error?: boolean) => void;
};

export function createBuildingUi({ document, getPlan, getSelected, updateBoard, renderEditor, showBoardNotice }: BuildingUiOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing building element: ' + id);
    return element;
  };
  const toolNames = {
    select: '选中格子后，可在编辑栏调整设施、塔等级或宝石。',
    wall: '点击格子放墙。已有设施请先清除。',
    erase: '点击格子移除设施。',
    entry: '点击棋盘边缘的空格作为入口。',
    exit: '点击棋盘边缘的空格作为出口。',
  };
  let activeTool: BoardTool = 'select';
  let activeBuilding = '';

  function createBuildingIcon(id: string) {
    const icon = document.createElement('i');
    icon.className = 'building-icon building-' + id;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function buildingName(id: string): string {
    if (id === 'wall') return '墙';
    if (!id) return '空地';
    const support = supports[id];
    if (support) return support.name;
    if (isTowerType(id)) return towers[id].name;
    throw Error('Unknown building: ' + id);
  }

  const cellBuildingOptions = new Map<string, HTMLButtonElement>();

  function closeCellBuildingPicker(restoreFocus = false) {
    $('cell-type-menu').hidden = true;
    $('cell-type').setAttribute('aria-expanded', 'false');
    if (restoreFocus && !($('cell-type') as HTMLButtonElement).disabled) $('cell-type').focus();
  }

  function renderCellBuildingPicker(enabled: boolean, id: string) {
    const trigger = $('cell-type') as HTMLButtonElement;
    trigger.disabled = !enabled;
    closeCellBuildingPicker();
    const value = $('cell-type-value');
    value.replaceChildren();
    if (id) value.append(createBuildingIcon(id));
    value.append(buildingName(id));
    for (const [type, button] of cellBuildingOptions) {
      button.setAttribute('aria-pressed', String(type === id));
    }
  }

  function initCellBuildingPicker() {
    const trigger = $('cell-type') as HTMLButtonElement;
    const menu = $('cell-type-menu');
    const picker = $('cell-type-picker');
    const groups: [string, string[]][] = [['', ['']], ['防御塔', towerTypes], ['辅助建筑', ['wall', ...Object.keys(supports)]]];
    for (const [title, types] of groups) {
      if (title) {
        const heading = document.createElement('div');
        heading.className = 'cell-building-heading';
        heading.textContent = title;
        menu.append(heading);
      }
      for (const id of types) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cell-gem-option cell-building-option';
        if (id) button.append(createBuildingIcon(id));
        button.append(buildingName(id));
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => {
          chooseCellBuilding(id);
          closeCellBuildingPicker(true);
        });
        menu.append(button);
        cellBuildingOptions.set(id, button);
      }
    }
    function openPicker() {
      if (trigger.disabled) return;
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      cellBuildingOptions.get(getPlan().cells[getSelected()]?.type || '')?.focus();
    }
    trigger.addEventListener('click', () => {
      if (menu.hidden) openPicker();
      else closeCellBuildingPicker(true);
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
        closeCellBuildingPicker(true);
        return;
      }
      const buttons = [...cellBuildingOptions.values()];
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
      if (!menu.hidden && !picker.contains(event.target as Node | null)) closeCellBuildingPicker();
    });
    document.addEventListener('focusin', (event) => {
      if (!menu.hidden && !picker.contains(event.target as Node | null)) closeCellBuildingPicker();
    });
  }

  function chooseCellBuilding(type: string) {
    const state = getPlan(), selected = getSelected();
    const [x, y] = position(selected);
    if (($('cell-type') as HTMLButtonElement).disabled ||
        x < 0 || y < 0 || x >= state.width || y >= state.height ||
        !canBuild(state, x, y)) return;
    if (type && type !== 'wall' && !isTowerType(type) && !isSupportType(type)) return;
    if ((state.cells[selected]?.type || '') === type) return;
    if (isSupportType(type)) {
      const support = supports[type]!;
      const count = Object.entries(state.cells).filter(([key, cell]) => key !== selected && cell.type === type).length;
      if (support.limit !== null && support.limit > 0 && count >= support.limit) {
        renderEditor();
        showBoardNotice(supportLimit(support), true);
        return;
      }
      state.cells[selected] = { type };
    } else if (isTowerType(type)) {
      const old = state.cells[selected];
      const previousTower = old && 'level' in old ? old : undefined;
      state.cells[selected] = { type, level: Math.min(previousTower?.level ?? 1, towers[type].lev_max), gem: previousTower?.gem ?? '' };
    } else if (type === 'wall') state.cells[selected] = { type };
    else delete state.cells[selected];
    updateBoard();
  }

  function toolNotice() {
    return activeTool === 'build'
      ? '正在建造：' + buildingName(activeBuilding) + '。点击空地连续建造，选格可调整等级和宝石。'
      : toolNames[activeTool];
  }

  function initBuildTools() {
    for (const type of towerTypes) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tool = 'build';
      button.dataset.building = type;
      button.setAttribute('aria-pressed', 'false');
      button.append(createBuildingIcon(type), buildingName(type));
      $('build-tools').append(button);
    }
  }

  function changeTool(tool: BoardTool, building = '') {
    if (tool !== 'build' && !Object.hasOwn(toolNames, tool)) return;
    if (tool === 'build' && !isTowerType(building)) return;
    activeTool = tool;
    activeBuilding = tool === 'build' ? building : '';
    for (const button of document.querySelectorAll<HTMLElement>('[data-tool]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool
        && (tool !== 'build' || button.dataset.building === activeBuilding)));
    }
    showBoardNotice(toolNotice());
  }

  function getToolState(): { tool: BoardTool; building: string } {
    return { tool: activeTool, building: activeBuilding };
  }

  return { createBuildingIcon, buildingName, initCellBuildingPicker, renderCellBuildingPicker,
    chooseCellBuilding, initBuildTools, changeTool, toolNotice, getToolState };
}
