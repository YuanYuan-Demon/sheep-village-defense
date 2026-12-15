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
import { boardBounds as getBoardBounds, renderBoard as renderBoardView } from './board-view.js';

(() => {
  'use strict';

  const B = Battle;
  const S = Stability;
  const $ = (id) => document.getElementById(id);
  const format = new Intl.NumberFormat('zh-CN');
  const formatNumber = (value) => format.format(value);
  const toolNames = {
    select: '选中格子后，可在编辑栏调整设施、塔等级或宝石。',
    wall: '点击格子放墙。已有设施请先清除。',
    erase: '点击格子移除设施。',
    entry: '点击棋盘边缘的空格作为入口。',
    exit: '点击棋盘边缘的空格作为出口。',
  };
  const { gems: gemNames, gemColors } = BattleData;
  const gemColor = (id) => id.slice(0, -1);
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

  function boardBounds() { return getBoardBounds(state); }

  function renderBoard() {
    renderBoardView({ document, state, selected, buildingName, createBuildingIcon,
      createGemIcon, supportEffect, supportInfo, renderEditor });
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
