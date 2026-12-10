'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.js');
require('../src/evaluation/stability.js');

const app = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');

function editorHarness() {
  // Exercise the actual editor handlers with game rules, without browser rendering.
  const marker = "  options($('map'), Object.entries(B.maps).map(([id, map]) =>";
  const boot = app.indexOf(marker);
  assert.notEqual(boot, -1);
  const elements = new Map();
  const buttons = [
    { tool: 'select' }, { tool: 'wall' }, { tool: 'erase' },
    ...globalThis.Battle.towerTypes.map(building => ({ tool: 'build', building })),
  ].map(dataset => ({
    dataset,
    setAttribute(name, value) { this[name] = value; },
  }));
  const element = () => ({
    classList: { toggle() {} }, replaceChildren() {},
    querySelectorAll: () => [], querySelector: () => ({ focus() {} }),
  });
  let saved;
  let approved = true;
  const context = {
    Battle: globalThis.Battle, Stability: globalThis.Stability, BattleData: globalThis.BattleData,
    structuredClone,
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      querySelectorAll: () => buttons,
    },
    localStorage: { getItem: () => null, setItem: (_, value) => { saved = JSON.parse(value); } },
    confirm: () => approved,
  };
  vm.runInNewContext(app.slice(0, boot) + `
    renderBoard = () => {};
    renderEditor = () => {};
    globalThis.editor = { editCell, changeTool, clearBoard, getState: () => state };
  })();`, context);
  return { ...context.editor, buttons, saved: () => saved, approve: value => { approved = value; } };
}

test('清空入口在阵型编辑工具栏，不依赖棋盘尺寸设置', () => {
  const toolbar = html.slice(html.indexOf('<div class="toolset"'), html.indexOf('<div class="cell-editor"'));
  assert.ok(toolbar.includes('id="clear-board"'));
  assert.ok(toolbar.includes('id="build-tools"'));
  const resize = html.slice(html.indexOf('<form id="resize">'), html.indexOf('</form>'));
  assert.ok(!resize.includes('clear-board'));
});

test('选择防御塔后可连续建造，切换工具不再建造', () => {
  const editor = editorHarness();
  const state = editor.getState();
  editor.changeTool('build', 'paota');
  assert.deepEqual(editor.buttons.filter(b => b['aria-pressed'] === 'true').map(b => b.dataset.building), ['paota']);
  editor.editCell('B1');
  editor.editCell('C1');
  for (const key of ['B1', 'C1']) {
    assert.equal(state.cells[key].type, 'paota');
    assert.equal(state.cells[key].level, 1);
    assert.equal(state.cells[key].gem, '');
  }
  editor.changeTool('build', 'shaota');
  editor.editCell('D1');
  assert.equal(state.cells.D1.type, 'shaota');
  editor.changeTool('select');
  editor.editCell('E1');
  assert.equal(state.cells.E1, undefined);
  editor.changeTool('wall');
  editor.editCell('E1');
  assert.equal(state.cells.E1.type, 'wall');
  editor.changeTool('erase');
  editor.editCell('E1');
  assert.equal(state.cells.E1, undefined);
});

test('连续建造保护已有设施和出入口，非法点击不保存', () => {
  const editor = editorHarness();
  const state = editor.getState();
  const before = JSON.stringify(state.cells);
  editor.changeTool('build', 'paota');
  for (const key of ['B2', 'A2', state.entry.cell, state.exit.cell]) editor.editCell(key);
  assert.equal(JSON.stringify(state.cells), before);
  assert.equal(editor.saved(), undefined);
});

test('清空支持取消，确认后保留底阵、地图和预算并保存', () => {
  const editor = editorHarness();
  const state = editor.getState();
  const before = JSON.stringify(state.cells);
  const preserved = JSON.stringify({ ...state, cells: {} });
  editor.changeTool('build', 'paota');
  editor.approve(false);
  editor.clearBoard();
  assert.equal(JSON.stringify(state.cells), before);
  assert.equal(editor.saved(), undefined);
  editor.approve(true);
  editor.clearBoard();
  assert.equal(JSON.stringify(state), preserved);
  assert.deepEqual(editor.saved().cells, {});
  assert.equal(JSON.stringify(editor.saved()), preserved);
  editor.editCell('B1');
  assert.equal(state.cells.B1.type, 'paota');
});
