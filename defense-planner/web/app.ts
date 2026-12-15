import Battle from '../src/simulation/battle.ts';
import Stability from '../src/evaluation/stability.ts';
import { RemoteLayoutSearch } from './browser-search.ts';
import { validatePlan, helpers, initialSelection } from './plan-state.ts';
import { createPlanStore } from './plan-storage.ts';
import { applyCellTool, resizeManualBoard } from './board-editor.ts';
import { createMapPicker } from './map-picker.ts';
import { renderResult as renderReport } from './report-view.ts';
import { createBossPlayback } from './boss-playback.ts';
import { createSearchController } from './search-controller.ts';
import { boardBounds as getBoardBounds, renderBoard as renderBoardView } from './board-view.ts';
import { createGemUi } from './gem-ui.ts';
import { createBuildingUi } from './building-ui.ts';
import { createCellEditor, supportEffect, supportInfo } from './cell-editor.ts';
import { createScenarioForm } from './scenario-form.ts';
import { createPlanIO } from './plan-io.ts';
import type { Plan } from './plan-state.ts';
import type { GridKey } from '../src/simulation/grid-geometry.ts';
import type { DisplayReport } from './report-view.ts';
import type { BoardTool } from './board-editor.ts';

(() => {
  'use strict';

  const B = Battle;
  const S = Stability;
  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing planner element: ' + id);
    return element as T;
  };
  const planStore = createPlanStore(() => localStorage);
  const { savedReference, rememberResult } = planStore;
  let state = planStore.load();
  let selected = initialSelection(state);
  const save = () => planStore.save(state);

  function showBoardNotice(message: string, error = false) {
    $('board-notice').textContent = message;
    $('board-notice').classList.toggle('error', error);
  }

  function showStatus(message: string, error = false) {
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

  function chooseMap(id: string) {
    if (!Object.hasOwn(B.maps, id)) return;
    // Clicking the current map must not discard the edited layout.
    if (id !== state.scenario.map) {
      const board = S.loadBoard(id);
      const plan = validatePlan({ ...board, limits: state.limits });
      $<HTMLTextAreaElement>('terrain-input').value = '';
      replacePlan(plan, board.terrain || board.scenario.map === 'm2'
        ? '已载入关卡地形。' : '此关需要自定义地形。请打开棋盘设置录入。');
    }
    setMapPickerOpen(false, true);
  }

  const { createGemIcon, initGemBudget, renderGemBudget, initCellGemPicker, renderCellGemPicker } =
    createGemUi({ document, getPlan: () => state, getSelected: () => selected, invalidate, save, updateBoard });

  const { createBuildingIcon, buildingName, initBuildTools, initCellBuildingPicker, renderCellBuildingPicker,
    changeTool, toolNotice, getToolState } = createBuildingUi({
    document, getPlan: () => state, getSelected: () => selected, updateBoard,
    renderEditor: () => renderEditor(), showBoardNotice,
  });

  const cellEditor = createCellEditor({ document, getPlan: () => state, getSelected: () => selected,
    renderCellBuildingPicker, renderCellGemPicker, updateBoard });
  const scenarioForm = createScenarioForm({ document, getPlan: () => state, syncMapPicker,
    renderGemBudget, invalidate, save });

  function boardBounds() { return getBoardBounds(state); }

  function renderBoard() {
    renderBoardView({ document, state, selected, buildingName, createBuildingIcon,
      createGemIcon, supportEffect, supportInfo, renderEditor });
  }

  function renderEditor() { cellEditor.renderEditor(); }

  function renderScenario() { scenarioForm.renderScenario(); }

  function updateBoard(message = toolNotice()) {
    invalidate();
    renderBoard();
    showBoardNotice(message);
    save();
  }

  function replacePlan(plan: Plan, message: string) {
    state = plan;
    selected = initialSelection(state);
    changeTool('select');
    renderScenario();
    updateBoard(message);
  }

  function clearBoard() {
    if (!Object.keys(state.cells).length) return;
    if (!globalThis.confirm('清空当前阵型的全部设施？地形、底阵和评估预算将保留。')) return;
    state.cells = {};
    updateBoard('已清空当前阵型。底阵可用于对比。' + toolNotice());
  }

  function editCell(key: GridKey) {
    if (!helpers.contains(key, state.width, state.height)) return;
    selected = key;
    const { tool, building } = getToolState();
    const error = applyCellTool(state, key, tool, building);
    if (tool !== 'select' && !error) updateBoard();
    else {
      for (const button of $('board').querySelectorAll<HTMLElement>('[data-cell]')) {
        button.setAttribute('aria-pressed', String(button.dataset.cell === key));
      }
      renderEditor();
    }
    if (error) showBoardNotice(error, true);
    $('board').querySelector<HTMLElement>('[data-cell="' + key + '"]')?.focus({ preventScroll: true });
  }

  function setRunning(on: boolean) { scenarioForm.setRunning(on); }

  const bossPlayback = createBossPlayback({ document, getPlan: () => state, boardBounds, showStatus });

  const renderResult = (report: DisplayReport) => renderReport(report, state);

  const { run, stop, invalidate: invalidateSearch, getReport } = createSearchController({
    getPlan: () => state, setPlan: plan => { state = plan; },
    valid: () => $<HTMLFormElement>('run-form').reportValidity(), clearOutput: () => $('outputs').replaceChildren(),
    renderReport: report => $('outputs').replaceChildren(renderResult(report)),
    setRunning, showStatus, renderBoard: () => renderBoard(), save, savedReference, rememberResult,
    remoteSearch: RemoteLayoutSearch,
  });

  initMapPicker();
  initBuildTools();
  initCellBuildingPicker();
  initCellGemPicker();
  initGemBudget();

  document.querySelector<HTMLElement>('.toolset')!.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tool]') : null;
    const tool = button?.dataset.tool;
    if (tool === 'select' || tool === 'wall' || tool === 'build' || tool === 'erase' || tool === 'entry' || tool === 'exit')
      changeTool(tool satisfies BoardTool, button?.dataset.building);
  });
  $('board').addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-cell]') : null;
    if (button?.dataset.cell) editCell(button.dataset.cell);
  });
  cellEditor.bind();
  for (const key of ['entry', 'exit'] as const) {
    $(key + '-dir').addEventListener('change', () => {
      if (state.terrain) return;
      const end = state[key], value = $<HTMLSelectElement>(key + '-dir').value;
      const dir = B.faces(...B.position(end.cell), state.width, state.height).find(direction => direction === value);
      if (!dir) return;
      end.dir = dir;
      updateBoard();
    });
    $(key + '-length').addEventListener('change', () => {
      const input = $<HTMLInputElement>(key + '-length');
      if (state.terrain || !input.value || !input.reportValidity()) return;
      const length = input.valueAsNumber;
      if (!Number.isInteger(length) || length < 1 || length > 4) return;
      state[key].length = length;
      updateBoard();
    });
  }
  $('resize').addEventListener('submit', (event) => {
    event.preventDefault();
    const width = $<HTMLInputElement>('width').valueAsNumber;
    const height = $<HTMLInputElement>('height').valueAsNumber;
    if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 12)) return;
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
      const terrain = S.parseTerrain($<HTMLTextAreaElement>('terrain-input').value);
      const board = S.loadBoard(state.scenario.map, terrain);
      replacePlan(validatePlan({ ...board, limits: state.limits }), '已应用地形。可按预算计算阵容。');
    } catch (error) {
      showBoardNotice(error instanceof Error ? error.message : String(error), true);
    }
  });
  scenarioForm.bind();
  $('run-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const mode = $<HTMLSelectElement>('search-objective').value;
    if (mode === 'timed' || mode === 'economy') void run(mode);
  });
  $('evaluate').addEventListener('click', () => { void run(false); });
  bossPlayback.bind();

  $('stop').addEventListener('click', stop);

  createPlanIO({ document, getPlan: () => state, getReport, replacePlan,
    evaluate: () => { void run(false); }, showBoardNotice }).bind();

  renderBoard();
  renderScenario();
  showBoardNotice(toolNotice());
})();
