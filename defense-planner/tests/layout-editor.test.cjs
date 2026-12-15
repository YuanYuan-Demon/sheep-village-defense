'use strict';
const Battle = require('../src/simulation/battle.ts');
const BattleData = require('../src/data/data.js');
const Stability = require('../src/evaluation/stability.ts');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

require('../src/data/data.js');
require('../src/data/terrain-data.js');
require('../src/simulation/battle.ts');
require('../src/evaluation/stability.ts');

const { readBrowserModule } = require('../scripts/browser-module.cjs');
const app = readBrowserModule(path.join(__dirname, '../web/app.js')).toString('utf8').replace(/^import .*;\r?\n/gm, '');
const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');

function editorHarness(extraMaps = {}, initial = Battle.preset()) {
  // Exercise the actual editor handlers with game rules, without browser rendering.
  const marker = '  initMapPicker();';
  const boot = app.indexOf(marker);
  assert.notEqual(boot, -1);
  const elements = new Map();
  const buttons = [
    { tool: 'select' }, { tool: 'wall' }, { tool: 'erase' },
    ...Battle.towerTypes.map(building => ({ tool: 'build', building })),
  ].map(dataset => ({
    dataset,
    setAttribute(name, value) { this[name] = value; },
  }));
  let focused;
  const documentListeners = {};
  const element = () => ({
    children: [], dataset: {}, listeners: {}, hidden: false,
    classList: { toggle() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    click() { this.listeners.click?.({ target: this }); },
    focus() { focused = this; },
    contains(target) { return target === this || this.children.some(child => child.contains?.(target)); },
    querySelectorAll: () => [], querySelector: () => ({ focus() {} }),
  });
  let saved;
  let approved = true;
  const context = {
    Battle: { ...Battle, maps: { ...Battle.maps, ...extraMaps } },
    Stability: Stability, BattleData: BattleData,
    ...require('../web/scenario-form.ts'), ...require('../web/plan-io.ts'), ...require('../web/cell-editor.ts'), ...require('../web/building-ui.ts'), ...require('../web/gem-ui.ts'), ...require('../web/plan-state.ts'), ...require('../web/plan-storage.ts'), ...require('../web/board-editor.ts'),
    ...require('../web/map-picker.ts'), ...require('../web/report-view.ts'),
    renderReport: require('../web/report-view.ts').renderResult,
    ...require('../web/boss-playback.ts'),
    getBoardBounds: require('../web/board-view.ts').boardBounds, renderBoardView: require('../web/board-view.ts').renderBoard, ...require('../web/search-controller.ts'), RemoteLayoutSearch: {},
    structuredClone,
    Option: function Option(text, value) { this.text = text; this.value = value; },
    document: {
      createElement: element,
      addEventListener(name, fn) { documentListeners[name] = fn; },
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      querySelectorAll: () => buttons,
    },
    localStorage: { getItem: () => initial ? JSON.stringify(initial) : null, setItem: (_, value) => { saved = JSON.parse(value); } },
    confirm: () => approved,
  };
  vm.runInNewContext(app.slice(0, boot) + `
    renderBoard = () => {};
    renderEditor = () => {};
    renderScenario = () => syncMapPicker();
    globalThis.editor = { editCell, changeTool, clearBoard, getState: () => state,
      mapPicker() { initMapPicker(); return $('map-menu'); },
      groups: () => mapGroupControls, element: $,
      syncMapPicker };
  })();`, context);
  return { ...context.editor, buttons, saved: () => saved, approve: value => { approved = value; },
    focused: () => focused, documentListeners };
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

test('前线关卡按四大图和攻略顺序分组，覆盖所有已支持地图且保留原 ID', () => {
  const editor = editorHarness();
  editor.getState().scenario.map = 'm0Y';
  const picker = editor.mapPicker();
  assert.equal(editor.element('map-value').textContent, Battle.maps.m0Y.name
    + (Stability.terrainData.m0Y ? '' : ' · 需地形'));
  const expected = [
    ['第一大图', '巴罗村 比丘村 卡西村 呼噜噜村 安蒂亚村 菲洛克村 凯奇镇 艾伊尔村 拉帕斯村 沃夫沼泽 麦恩矿山'],
    ['第二大图', '埃特纳村 雷尼尔村 拉卡维村 坦克尔村 莫诺雷村 奥兹玛村 西利村 塔特村 苏兰德城 赤火地带 烈焰熔炉 银蛇之巅 特洛伊岛 钓鱼岛'],
    ['第三大图', '齿轮工厂 虎克工厂 斯蒂尔镇 拉瓦锡镇 佛里特镇 斯贝斯镇 泰威尔镇 泰勒斯镇 克勒蒙村 鲁姆车间 弗兰克镇 生命森林'],
    ['第四大图', '香树镇 远古冰川 缠怨谷 金沙桥 楼兰城 梨花冰场 凌绽雪原 枫威瀑布'],
  ];
  const groups = editor.groups();
  assert.equal(picker.children.length, 4);
  assert.deepEqual(Array.from(groups, group => [group.label,
    group.list.children.map(option => Battle.maps[option.dataset.map].name).join(' ')]), expected);
  const options = Array.from(groups).flatMap(group => group.list.children);
  const ids = options.map(option => option.dataset.map);
  assert.equal(ids.length, new Set(ids).size);
  assert.deepEqual([...ids].sort(), Object.keys(Battle.maps).sort());
  for (const option of options) {
    const id = option.dataset.map;
    assert.equal(option.textContent, Battle.maps[id].name
      + (Stability.terrainData[id] ? '' : ' · 需地形'));
  }
});

test('新增但未分类的地图放到其他关卡，不会从选择器消失', () => {
  const editor = editorHarness({ futureMap: { name: '测试新图' } });
  editor.mapPicker();
  const group = editor.groups().at(-1);
  assert.equal(group.label, '其他关卡');
  assert.equal(group.list.children.length, 1);
  assert.equal(group.list.children[0].dataset.map, 'futureMap');
  assert.equal(group.list.children[0].textContent, '测试新图 · 需地形');
});

test('地图选择器真实支持独立展开和折叠，分类点击不更换地图', () => {
  const editor = editorHarness();
  const menu = editor.mapPicker();
  const trigger = editor.element('map');
  const [first, second, third, fourth] = editor.groups();
  assert.equal(menu.hidden, true);
  trigger.click();
  assert.equal(menu.hidden, false);
  assert.equal(trigger['aria-expanded'], 'true');
  assert.equal(first.list.hidden, false);
  assert.equal(second.list.hidden, true);
  second.toggle.click();
  assert.equal(second.list.hidden, false);
  assert.equal(second.toggle['aria-expanded'], 'true');
  assert.equal(first.list.hidden, false);
  second.toggle.click();
  first.toggle.click();
  assert.ok([first, second, third, fourth].every(group => group.list.hidden));
  assert.equal(editor.getState().scenario.map, 'm2');
  assert.equal(editor.saved(), undefined);
  let prevented = false;
  editor.element('map-picker').listeners.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(menu.hidden, true);
  assert.equal(editor.focused(), trigger);
  trigger.click();
  editor.documentListeners.pointerdown({ target: {} });
  assert.equal(menu.hidden, true);
});

test('选择关卡复用原加载逻辑，关闭菜单，重复选择当前地图保留阵容', () => {
  const editor = editorHarness();
  const menu = editor.mapPicker();
  const trigger = editor.element('map');
  const [first] = editor.groups();
  const current = first.list.children.find(button => button.dataset.map === 'm2');
  const next = first.list.children.find(button => button.dataset.map === 'm2A');
  const before = JSON.stringify(editor.getState());
  trigger.click();
  current.click();
  assert.equal(menu.hidden, true);
  assert.equal(JSON.stringify(editor.getState()), before);
  assert.equal(editor.saved(), undefined);
  trigger.click();
  next.click();
  assert.equal(editor.getState().scenario.map, 'm2A');
  assert.equal(editor.saved().scenario.map, 'm2A');
  assert.equal(menu.hidden, true);
  assert.equal(next['aria-pressed'], 'true');
  assert.equal(current['aria-pressed'], 'false');
  assert.equal(editor.focused(), trigger);
  assert.equal(editor.element('map-value').textContent, '卡西村');
});

test('主界面仅保留通用阵容导入导出，不提供比丘村专用载入按钮', () => {
  assert.ok(!html.includes('restore-preset'));
  assert.ok(!app.includes('restore-preset'));
  assert.ok(html.includes('id="export"'));
  assert.ok(html.includes('id="import"'));
  assert.ok(html.includes('id="import-file"'));
  const io = fs.readFileSync(path.join(__dirname, '../web/plan-io.ts'), 'utf8');
  assert.ok(io.includes("$('import').addEventListener"));
  assert.ok(io.includes("$('export').addEventListener"));
  assert.ok(app.includes('createPlanIO('));
  assert.ok(!app.includes('B.preset()'));
});

test('首次打开默认巴罗村原版空地图，没有预设阵容、底阵或宝石库存', () => {
  const editor = editorHarness({}, null);
  const state = editor.getState();
  assert.equal(state.scenario.map, 'm1');
  assert.deepEqual(JSON.parse(JSON.stringify(state.terrain)), Stability.terrainData.m1);
  assert.equal(Object.keys(state.cells).length, 0);
  assert.equal(Object.keys(state.baseline).length, 0);
  assert.equal(state.limits.silver, 10000);
  assert.ok(Object.values(state.limits.gems).every(n => n === 0));
  assert.equal(editor.saved(), undefined);
});

test('切换比丘村加载原版空地图而非历史预设，保留预算并能继续编辑', () => {
  const editor = editorHarness({}, null);
  const limits = JSON.stringify(editor.getState().limits);
  const menu = editor.mapPicker();
  editor.element('map').click();
  editor.groups()[0].list.children.find(button => button.dataset.map === 'm2').click();
  const state = editor.getState();
  assert.equal(state.scenario.map, 'm2');
  assert.deepEqual(JSON.parse(JSON.stringify(state.terrain)), Stability.terrainData.m2);
  assert.equal(state.width, 7);
  assert.equal(state.height, 8);
  assert.equal(Object.keys(state.cells).length, 0);
  assert.equal(Object.keys(state.baseline).length, 0);
  assert.equal(JSON.stringify(state.limits), limits);
  assert.equal(menu.hidden, true);
  editor.changeTool('build', 'paota');
  editor.editCell('B3');
  assert.equal(state.cells.B3.type, 'paota');
  assert.equal(editor.saved().scenario.map, 'm2');
});

test('升级后仍恢复用户已保存的旧阵容及自定义预算，不强制清空', () => {
  const initial = Battle.preset();
  const editor = editorHarness({}, { ...initial, limits: {
    silver: 8306, target: 99, samples: 128, gems: { hong1: 2, lv2: 1 },
  } });
  const state = editor.getState();
  assert.equal(state.scenario.map, 'm2');
  assert.equal(state.terrain, null);
  assert.deepEqual(JSON.parse(JSON.stringify(state.cells)), initial.cells);
  assert.deepEqual(JSON.parse(JSON.stringify(state.baseline)), initial.baseline);
  assert.equal(state.limits.silver, 8306);
  assert.equal(state.limits.gems.hong1, 2);
  assert.equal(editor.saved(), undefined);
});
