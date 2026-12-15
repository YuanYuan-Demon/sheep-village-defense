import Battle from '../src/simulation/battle.js';
import BattleData from '../src/data/data.js';
import Stability from '../src/evaluation/stability.js';
import { RemoteLayoutSearch } from './browser-search.js';
import { validatePlan, helpers, sampleFields, supportLimit, initialSelection } from './plan-state.js';
import { createPlanStore } from './plan-storage.js';
import { applyCellTool, resizeManualBoard } from './board-editor.js';
import { createMapPicker } from './map-picker.js';
import { renderResult as renderReport } from './report-view.js';
import { createBossPlayback } from './boss-playback.js';
import { createSearchController } from './search-controller.js';

(() => {
  'use strict';

  const B = Battle;
  const S = Stability;
  const $ = (id) => document.getElementById(id);
  const format = new Intl.NumberFormat('zh-CN');
  const formatNumber = (value) => format.format(value);
  const directionNames = { north: '上', east: '右', south: '下', west: '左' };
  const toolNames = {
    select: '选中格子后，可在编辑栏调整设施、塔等级或宝石。',
    wall: '点击格子放墙。已有设施请先清除。',
    erase: '点击格子移除设施。',
    entry: '点击棋盘边缘的空格作为入口。',
    exit: '点击棋盘边缘的空格作为出口。',
  };
  const { gems: gemNames, gemColors } = BattleData;
  const gemColor = (id) => id.slice(0, -1);
  const gemLabels = ['碎片', '晶体', '宝石', '精华', '强化'];
  const terrainNames = { 31: '狼口', 32: '村口', 41: '传入', 42: '传出',
    43: '传入', 44: '传出', 45: '传入', 46: '传出', 50: '弹簧', 51: '落点',
    52: '落点', 60: '毒地', 61: '木箱' };
  const supportStats = { rate: '攻速', damage: '攻击', range: '射程' };
  const supportEffect = ({ kind, multiplier }) => kind
    ? supportStats[kind] + ' +' + Math.round((multiplier - 1) * 100) + '%' : '节日装饰';
  const supportInfo = (support) => [
    supportEffect(support),
    ...(support.kind ? ['同行同列 ' + support.range + ' 格'] : []),
    formatNumber(support.price) + ' 银币',
    ...(support.limit > 0 ? ['每图最多 ' + support.limit + ' 个'] : []),
    '阻挡地面狼',
  ].join(' · ');

  const planStore = createPlanStore(() => localStorage);
  const { savedReference, rememberResult } = planStore;
  let state = planStore.load();
  let selected = initialSelection(state);
  let activeTool = 'select';
  let activeBuilding = '';
  const save = () => planStore.save(state);

  function showBoardNotice(message, error = false) {
    $('board-notice').textContent = message;
    $('board-notice').classList.toggle('error', error);
  }

  function showStatus(message, error = false) {
    $('run-status').textContent = message;
    $('run-status').classList.toggle('error', error);
  }

  function invalidate() { invalidateSearch(); }

  function options(control, values) {
    control.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  }

  // Frontline display order follows the chapter/order in 羊村布阵工具/data.js
  // and docs/guides/保卫羊村全地图阵型推荐 2026.12.md, not the raw map index.
  // The two defence maps (mfx1/mfx2) are not supported by the current planner.
  const { initMapPicker, syncMapPicker, setMapPickerOpen, mapGroupControls } = createMapPicker({
    document, maps: B.maps, terrainData: S.terrainData, getPlan: () => state, chooseMap,
  });

  function chooseMap(id) {
    if (!Object.hasOwn(B.maps, id)) return;
    // Clicking the current map must not discard the edited layout.
    if (id !== state.scenario.map) {
      const board = S.loadBoard(id);
      const plan = validatePlan({ ...board, limits: state.limits });
      $('terrain-input').value = '';
      replacePlan(plan, board.terrain || board.scenario.map === 'm2'
        ? '已载入关卡地形。' : '此关需要自定义地形。请打开棋盘设置录入。');
    }
    setMapPickerOpen(false, true);
  }

  function boardBounds() {
    if (state.terrain) return { left: 0, top: 0, cols: state.width, rows: state.height };
    const endpoints = [B.outside(state.entry), B.outside(state.exit)];
    const left = Math.min(0, ...endpoints.map(([x]) => x));
    const top = Math.min(0, ...endpoints.map(([, y]) => y));
    return {
      left, top, cols: Math.max(state.width - 1, ...endpoints.map(([x]) => x)) - left + 1,
      rows: Math.max(state.height - 1, ...endpoints.map(([, y]) => y)) - top + 1,
    };
  }

  function renderBoard() {
    const needsTerrain = !state.terrain && state.scenario.map !== 'm2';
    $('board-heading').textContent = B.maps[state.scenario.map].name + '阵型';
    $('board-wrap').hidden = needsTerrain;
    document.querySelector('.cell-editor').hidden = needsTerrain;
    document.querySelector('.toolset').hidden = needsTerrain;
    $('clear-board').disabled = !Object.keys(state.cells).length;
    const bounds = boardBounds();
    const { left, top, cols, rows } = bounds;
    const canvas = $('board-canvas');
    canvas.style.setProperty('--board-cols', cols);
    canvas.style.setProperty('--board-rows', rows);
    $('board').style.gridTemplate = 'repeat(' + rows + ', minmax(0, 1fr)) / repeat(' + cols + ', minmax(0, 1fr))';
    const axisLabel = (label, axis, position) => {
      const item = document.createElement('span');
      item.textContent = label;
      item.style[axis] = position;
      return item;
    };
    $('board-columns').replaceChildren(...Array.from({ length: state.width }, (_, x) =>
      axisLabel(String.fromCharCode(65 + x), 'gridColumn', x - left + 1)));
    $('board-rows').replaceChildren(...Array.from({ length: state.height }, (_, y) =>
      axisLabel(y + 1, 'gridRow', y - top + 1)));
    const grid = document.createDocumentFragment();
    const place = (element, x, y) => { element.style.gridArea = (y - top + 1) + ' / ' + (x - left + 1); };
    let addedLevel = false;
    let hasSupport = false;
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const key = B.cellKey(x, y);
        const cell = state.cells[key];
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cell';
        button.dataset.cell = key;
        button.setAttribute('aria-pressed', String(key === selected));
        let caption = '空地';
        const tile = state.terrain?.[y]?.[x];
        if (cell) {
          const wall = cell.type === 'wall';
          const support = B.supports[cell.type];
          const name = document.createElement('span');
          name.className = 'tile-name';
          caption = buildingName(cell.type);
          name.classList.add('tile-building-name');
          name.append(createBuildingIcon(cell.type), caption);
          button.classList.add(wall ? 'wall' : support ? 'support' : 'tower');
          button.append(name);
          if (support) {
            hasSupport = true;
            const effect = document.createElement('span');
            effect.className = 'tile-support-effect';
            effect.textContent = supportEffect(support);
            button.append(effect);
            caption += ' ' + supportInfo(support);
          } else if (!wall) {
            const level = document.createElement('span');
            level.className = 'tile-level';
            const previous = state.baseline[key];
            const upgraded = previous?.type === cell.type && previous.level < cell.level;
            level.textContent = upgraded ? previous.level + '→' + cell.level : cell.level;
            if (level.textContent.length >= 6) level.classList.add('long');
            caption += upgraded ? ' ' + previous.level + '级升至' + cell.level + '级' : ' ' + cell.level + '级';
            if (upgraded) {
              addedLevel = true;
              button.classList.add('upgraded');
            }
            button.append(level);
            if (cell.gem) {
              const color = gemColor(cell.gem);
              const gem = document.createElement('span');
              gem.className = 'tile-gem';
              gem.append(createGemIcon(cell.gem), gemColors[color] + gemLabels[Number(cell.gem.at(-1)) - 1]);
              button.classList.add('gem-' + color);
              button.append(gem);
              caption += ' ' + gemNames[cell.gem];
            }
          }
        } else if (state.terrain && tile !== 10) {
          button.classList.add('terrain');
          if (tile === 20) button.classList.add('terrain-obstacle');
          if (terrainNames[tile]) {
            const name = document.createElement('span');
            name.className = 'tile-name';
            name.textContent = terrainNames[tile];
            button.append(name);
            button.classList.add([31, 32].includes(tile) ? 'gate-tile' : 'terrain-feature');
          }
          caption = terrainNames[tile] || '地形 ' + tile;
        }
        if (state.entry?.cell === key) caption = '入口连接格';
        if (state.exit?.cell === key) caption = '出口连接格';
        button.setAttribute('aria-label', key + ' ' + caption);
        button.title = key + ' ' + caption;
        place(button, x, y);
        grid.append(button);
      }
    }
    const gates = state.terrain ? [] : [[state.entry, '狼口'], [state.exit, '村口']];
    for (const [endpoint, label] of gates) {
      for (let step = 1; step <= endpoint.length; step++) {
        const approach = document.createElement('span');
        approach.className = 'approach';
        place(approach, ...B.outside(endpoint, step));
        grid.append(approach);
      }
      const gate = document.createElement('span');
      gate.className = 'gate';
      gate.textContent = label;
      place(gate, ...B.outside(endpoint));
      grid.append(gate);
    }
    $('board').replaceChildren(grid);

    const routeSets = B.findRoutes(state);
    const routes = routeSets.ground.filter(Boolean);
    renderRoutes(routes, bounds);
    $('route-legend').hidden = !routes.length;
    $('upgrade-legend').hidden = !addedLevel;
    $('support-legend').hidden = !hasSupport;
    const lengths = routes.map((path) => B.walkSegments(path).length);
    const shortest = Math.min(...lengths);
    const longest = Math.max(...lengths);
    $('route-length').textContent = !needsTerrain && lengths.length && lengths.length === routeSets.ground.length
      ? (shortest === longest ? String(shortest) : shortest + '–' + longest) : '—';

    const budget = B.budget(state.cells, state.baseline);
    $('full-cost').textContent = formatNumber(budget.total);
    $('panel-cost').textContent = formatNumber(budget.panelCost);
    $('extra-cost').textContent = formatNumber(budget.incremental);
    const gems = Object.entries(budget.gems).map(([gem, count]) => {
      const item = document.createElement('b');
      item.className = 'gem-' + gemColor(gem);
      item.append(createGemIcon(gem), gemNames[gem] + ' ×' + count);
      return item;
    });
    $('gem-counts').replaceChildren(...(gems.length ? gems : ['无']));
    $('base-label').textContent = '底阵造价 ' + formatNumber(B.budget(state.baseline).total) + ' 银币 · 原址复用';
    $('width').value = state.width;
    $('height').value = state.height;
    $('manual-ends').hidden = needsTerrain || Boolean(state.terrain);
    $('resize').hidden = needsTerrain;
    $('width').disabled = Boolean(state.terrain);
    $('height').disabled = Boolean(state.terrain);
    $('resize').querySelector('[type="submit"]').disabled = Boolean(state.terrain);
    for (const key of ['entry', 'exit']) {
      document.querySelector('[data-tool="' + key + '"]').hidden = Boolean(state.terrain);
      if (state.terrain) continue;
      const end = state[key];
      const available = B.faces(...B.position(end.cell), state.width, state.height);
      options($(key + '-dir'), available.map((direction) => [direction, directionNames[direction]]));
      $(key + '-dir').value = end.dir;
      $(key + '-length').value = end.length;
    }
    renderEditor();
  }

  function renderRoutes(routes, { left, top, cols, rows }) {
    const svg = $('route');
    svg.setAttribute('viewBox', '0 0 ' + cols + ' ' + rows);
    const lines = new Set();
    const arrows = new Set();
    const line = (x1, y1, x2, y2, marker = '') =>
      '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"' + marker + '></line>';
    for (const route of routes) {
      const points = route.map(([x, y]) => [x - left + .5, y - top + .5]);
      for (let index = 1; index < points.length; index++) {
        const [x, y] = points[index];
        const [px, py] = points[index - 1];
        if (Math.abs(px - x) + Math.abs(py - y) !== 1) continue;
        const forward = px < x || py < y;
        lines.add(forward ? line(px, py, x, y) : line(x, y, px, py));
        if (index % 2 === 1) {
          arrows.add(line(px, py, (px + x) / 2, (py + y) / 2,
            ' class="route-arrow" marker-end="url(#direction-arrow)"'));
        }
      }
    }
    if (!lines.size) {
      svg.replaceChildren();
      return;
    }
    svg.innerHTML = '<defs><marker id="direction-arrow" markerWidth=".23" markerHeight=".22"'
      + ' refX=".15" refY=".11" orient="auto" markerUnits="userSpaceOnUse">'
      + '<path d="M0 0 L.23 .11 L0 .22 Z" fill="currentColor"></path></marker></defs>'
      + [...lines, ...arrows].join('');
  }

  function renderEditor() {
    const cell = state.cells[selected];
    const gate = !B.canBuild(state, ...B.position(selected));
    const tower = cell && B.towerTypes.includes(cell.type);
    const support = cell && B.supports[cell.type];
    $('selected-cell').textContent = selected;
    renderCellBuildingPicker(!gate, cell?.type ?? '');
    $('cell-level').disabled = !tower;
    $('cell-level').value = tower ? cell.level : '';
    $('cell-level').max = tower ? B.towers[cell.type].lev_max : 100;
    renderCellGemPicker(Boolean(tower), tower ? cell.gem : '');
    const [x, y] = B.position(selected);
    let affected = 0;
    for (const button of $('board').querySelectorAll('.tower')) {
      const covered = Boolean(support?.kind && B.inAura(support, x, y, ...B.position(button.dataset.cell)));
      button.classList.toggle('aura-target', covered);
      if (covered) affected++;
    }
    $('selected-support').hidden = !support;
    $('selected-support').textContent = support
      ? supportInfo(support) + (support.kind ? ' · 范围内 ' + affected + ' 座塔' : '') : '';
  }

  function createGemIcon(id) {
    const icon = document.createElement('i');
    icon.className = 'gem-icon gem-' + gemColor(id) + ' gem-tier-' + id.at(-1);
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function gemButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    return button;
  }

  const gemBudgetRows = new Map();
  const gemCatalogButtons = new Map();
  let selectedGemColor = Object.keys(gemColors)[0];

  function renderGemBudget() {
    let total = 0;
    for (const [id, row] of gemBudgetRows) {
      const count = state.limits.gems[id] ?? 0;
      total += count;
      row.element.hidden = count === 0;
      row.quantity.textContent = count;
      row.minus.disabled = count === 0;
      row.plus.disabled = count >= 99;
      gemCatalogButtons.get(id).disabled = count >= 99;
    }
    $('gem-budget-empty').hidden = total > 0;
    $('gem-budget-total').textContent = '共 ' + total + ' 颗';
  }

  function changeGemBudget(id, delta) {
    const previous = state.limits.gems[id] ?? 0;
    const next = Math.max(0, Math.min(99, previous + delta));
    if (next === previous) return;
    const restoreFocus = next === 0 && gemBudgetRows.get(id).element.contains(document.activeElement);
    state.limits.gems[id] = next;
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

  const cellGemOptions = new Map();

  function appendGemName(element, id) {
    if (id) element.append(createGemIcon(id), gemNames[id]);
    else element.append('无');
  }

  function closeCellGemPicker(restoreFocus = false) {
    $('cell-gem-menu').hidden = true;
    $('cell-gem').setAttribute('aria-expanded', 'false');
    if (restoreFocus && !$('cell-gem').disabled) $('cell-gem').focus();
  }

  function renderCellGemPicker(enabled, id) {
    const trigger = $('cell-gem');
    trigger.disabled = !enabled;
    closeCellGemPicker();
    const value = $('cell-gem-value');
    value.replaceChildren();
    appendGemName(value, id || '');
    for (const [gem, button] of cellGemOptions) {
      button.setAttribute('aria-pressed', String(gem === (id || '')));
    }
  }

  function chooseCellGem(id) {
    const cell = state.cells[selected];
    if ($('cell-gem').disabled || !cell || !B.towerTypes.includes(cell.type)) {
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
    const trigger = $('cell-gem');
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
      const current = state.cells[selected]?.gem || '';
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
      const index = buttons.indexOf(document.activeElement);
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
      if (!menu.hidden && !picker.contains(event.target)) closeCellGemPicker();
    });
    document.addEventListener('focusin', (event) => {
      if (!menu.hidden && !picker.contains(event.target)) closeCellGemPicker();
    });
  }


  function createBuildingIcon(id) {
    const icon = document.createElement('i');
    icon.className = 'building-icon building-' + id;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function buildingName(id) {
    return id === 'wall' ? '墙' : id ? (B.supports[id] ?? B.towers[id]).name : '空地';
  }

  const cellBuildingOptions = new Map();

  function closeCellBuildingPicker(restoreFocus = false) {
    $('cell-type-menu').hidden = true;
    $('cell-type').setAttribute('aria-expanded', 'false');
    if (restoreFocus && !$('cell-type').disabled) $('cell-type').focus();
  }

  function renderCellBuildingPicker(enabled, id) {
    const trigger = $('cell-type');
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
    const trigger = $('cell-type');
    const menu = $('cell-type-menu');
    const picker = $('cell-type-picker');
    for (const [title, types] of [['', ['']], ['防御塔', B.towerTypes], ['辅助建筑', ['wall', ...Object.keys(B.supports)]]]) {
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
      cellBuildingOptions.get(state.cells[selected]?.type || '')?.focus();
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
      const index = buttons.indexOf(document.activeElement);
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
      if (!menu.hidden && !picker.contains(event.target)) closeCellBuildingPicker();
    });
    document.addEventListener('focusin', (event) => {
      if (!menu.hidden && !picker.contains(event.target)) closeCellBuildingPicker();
    });
  }

  function chooseCellBuilding(type) {
    if ($('cell-type').disabled || !B.canBuild(state, ...B.position(selected))) return;
    if (type && type !== 'wall' && !B.towerTypes.includes(type) && !Object.hasOwn(B.supports, type)) return;
    if ((state.cells[selected]?.type || '') === type) return;
    const support = B.supports[type];
    if (support) {
      const count = Object.entries(state.cells).filter(([key, cell]) => key !== selected && cell.type === type).length;
      if (support.limit > 0 && count >= support.limit) {
        renderEditor();
        showBoardNotice(supportLimit(support), true);
        return;
      }
      state.cells[selected] = { type };
    } else if (type && type !== 'wall') {
      const old = state.cells[selected];
      state.cells[selected] = { type, level: Math.min(old?.level ?? 1, B.towers[type].lev_max), gem: old?.gem ?? '' };
    } else if (type === 'wall') state.cells[selected] = { type };
    else delete state.cells[selected];
    updateBoard();
  }

  function renderScenario() {
    syncMapPicker();
    const map = B.maps[state.scenario.map];
    $('score').value = state.scenario.score;
    $('score').max = map.scoreMax - 1;
    for (const field of ['silver', 'target', 'searchSeconds', ...sampleFields]) $(field).value = state.limits[field];
    $('randomBossSamples').disabled = !map.randomBoss.length;
    $('bossSamples').disabled = !map.boss.length;
    renderGemBudget();
    $('allow-supports').checked = state.limits.supports;
    const details = '单波 ' + map.population + ' 人口 · ' + map.spacing + ' 帧出怪间隔。';
    $('scenario-note').textContent = [details, ...S.mapWarnings(state)].join(' ');
  }

  function toolNotice() {
    return activeTool === 'build'
      ? '正在建造：' + buildingName(activeBuilding) + '。点击空地连续建造，选格可调整等级和宝石。'
      : toolNames[activeTool];
  }

  function updateBoard(message = toolNotice()) {
    invalidate();
    renderBoard();
    showBoardNotice(message);
    save();
  }

  function replacePlan(plan, message) {
    state = plan;
    selected = initialSelection(state);
    changeTool('select');
    renderScenario();
    updateBoard(message);
  }

  function initBuildTools() {
    for (const type of B.towerTypes) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tool = 'build';
      button.dataset.building = type;
      button.setAttribute('aria-pressed', 'false');
      button.append(createBuildingIcon(type), buildingName(type));
      $('build-tools').append(button);
    }
  }

  function changeTool(tool, building = '') {
    if (tool === 'build' && !B.towerTypes.includes(building)) return;
    activeTool = tool;
    activeBuilding = tool === 'build' ? building : '';
    for (const button of document.querySelectorAll('[data-tool]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool
        && (tool !== 'build' || button.dataset.building === activeBuilding)));
    }
    showBoardNotice(toolNotice());
  }

  function clearBoard() {
    if (!Object.keys(state.cells).length) return;
    if (!globalThis.confirm('清空当前阵型的全部设施？地形、底阵和评估预算将保留。')) return;
    state.cells = {};
    updateBoard('已清空当前阵型。底阵可用于对比。' + toolNotice());
  }

  function editCell(key) {
    selected = key;
    const error = applyCellTool(state, key, activeTool, activeBuilding);
    if (activeTool !== 'select' && !error) updateBoard();
    else {
      for (const button of $('board').querySelectorAll('[data-cell]')) {
        button.setAttribute('aria-pressed', String(button.dataset.cell === key));
      }
      renderEditor();
    }
    if (error) showBoardNotice(error, true);
    $('board').querySelector('[data-cell="' + key + '"]').focus({ preventScroll: true });
  }

  function setRunning(on) {
    $('run').disabled = on;
    $('search-objective').disabled = on;
    $('searchSeconds').disabled = on;
    $('evaluate').disabled = on;
    $('play-boss').disabled = on;
    $('stop').hidden = !on;
  }

  const bossPlayback = createBossPlayback({ document, getPlan: () => state, boardBounds, showStatus });

  const renderResult = (report) => renderReport(report, state);

  const { run, stop, invalidate: invalidateSearch, getReport } = createSearchController({
    getPlan: () => state, setPlan: plan => { state = plan; },
    valid: () => $('run-form').reportValidity(), clearOutput: () => $('outputs').replaceChildren(),
    renderReport: report => $('outputs').replaceChildren(renderResult(report)),
    setRunning, showStatus, renderBoard: () => renderBoard(), save, savedReference, rememberResult,
    remoteSearch: RemoteLayoutSearch,
  });

  initMapPicker();
  initBuildTools();
  initCellBuildingPicker();
  initCellGemPicker();
  initGemBudget();

  document.querySelector('.toolset').addEventListener('click', (event) => {
    const button = event.target.closest('[data-tool]');
    if (button) changeTool(button.dataset.tool, button.dataset.building);
  });
  $('board').addEventListener('click', (event) => {
    const button = event.target.closest('[data-cell]');
    if (button) editCell(button.dataset.cell);
  });
  $('cell-level').addEventListener('change', () => {
    const input = $('cell-level');
    if (input.disabled || !input.value || !input.reportValidity()) return;
    state.cells[selected].level = input.valueAsNumber;
    updateBoard();
  });
  for (const key of ['entry', 'exit']) {
    $(key + '-dir').addEventListener('change', () => {
      state[key].dir = $(key + '-dir').value;
      updateBoard();
    });
    $(key + '-length').addEventListener('change', () => {
      const input = $(key + '-length');
      if (!input.value || !input.reportValidity()) return;
      state[key].length = input.valueAsNumber;
      updateBoard();
    });
  }
  $('resize').addEventListener('submit', (event) => {
    event.preventDefault();
    const width = $('width').valueAsNumber;
    const height = $('height').valueAsNumber;
    const error = resizeManualBoard(state, width, height);
    if (error) {
      showBoardNotice(error, true);
      return;
    }
    if (!helpers.contains(selected, width, height)) selected = 'A1';
    updateBoard('已调整棋盘尺寸。');
  });
  $('clear-board').addEventListener('click', clearBoard);
  $('snapshot').addEventListener('click', () => {
    state.baseline = structuredClone(state.cells);
    updateBoard('已将当前阵型设为底阵。');
  });
  $('apply-terrain').addEventListener('click', () => {
    try {
      const terrain = S.parseTerrain($('terrain-input').value);
      const board = S.loadBoard(state.scenario.map, terrain);
      replacePlan(validatePlan({ ...board, limits: state.limits }), '已应用地形。可按预算计算阵容。');
    } catch (error) {
      showBoardNotice(error.message, true);
    }
  });
  for (const key of ['score', 'silver', 'target', ...sampleFields]) {
    $(key).addEventListener('change', () => {
      const input = $(key);
      if (!input.validity.valid) return;
      if (key === 'score') state.scenario.score = Number(input.value);
      else state.limits[key] = Number(input.value);
      invalidate();
      save();
    });
  }
  $('searchSeconds').addEventListener('change', () => {
    const input = $('searchSeconds');
    if (!input.validity.valid) return;
    state.limits.searchSeconds = input.valueAsNumber;
    save();
  });
  $('allow-supports').addEventListener('change', () => {
    state.limits.supports = $('allow-supports').checked;
    invalidate();
    save();
  });
  $('run-form').addEventListener('submit', (event) => {
    event.preventDefault();
    run($('search-objective').value);
  });
  $('evaluate').addEventListener('click', () => run(false));
  bossPlayback.bind();

  $('stop').addEventListener('click', stop);

  $('export').addEventListener('click', () => {
    const file = new Blob([JSON.stringify({ schema: 2, ...state, report: getReport() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = '羊村战斗方案.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    try {
      if (file.size > 250000) throw new Error('方案文件超过 250 KB。');
      replacePlan(validatePlan(JSON.parse(await file.text())), '已导入阵容。');
      run(false);
    } catch (error) {
      showBoardNotice('导入失败。' + error.message, true);
    } finally {
      event.target.value = '';
    }
  });

  renderBoard();
  renderScenario();
  showBoardNotice(toolNames.select);
})();
