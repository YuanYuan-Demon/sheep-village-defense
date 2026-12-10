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

function editorHarness(extraMaps = {}) {
  // Exercise the actual editor handlers with game rules, without browser rendering.
  const marker = '  initMapPicker();';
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
    children: [],
    classList: { toggle() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    querySelectorAll: () => [], querySelector: () => ({ focus() {} }),
  });
  let saved;
  let approved = true;
  const context = {
    Battle: { ...globalThis.Battle, maps: { ...globalThis.Battle.maps, ...extraMaps } },
    Stability: globalThis.Stability, BattleData: globalThis.BattleData,
    structuredClone,
    Option: function Option(text, value) { this.text = text; this.value = value; },
    document: {
      createElement: element,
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
    globalThis.editor = { editCell, changeTool, clearBoard, getState: () => state,
      mapPicker() { initMapPicker(); return $('map'); } };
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

test('前线关卡按四大图和攻略顺序分组，覆盖所有已支持地图且保留原 ID', () => {
  const editor = editorHarness();
  editor.getState().scenario.map = 'm0Y';
  const picker = editor.mapPicker();
  assert.equal(picker.value, 'm0Y');
  const expected = [
    ['第一大图', '巴罗村 比丘村 卡西村 呼噜噜村 安蒂亚村 菲洛克村 凯奇镇 艾伊尔村 拉帕斯村 沃夫沼泽 麦恩矿山'],
    ['第二大图', '埃特纳村 雷尼尔村 拉卡维村 坦克尔村 莫诺雷村 奥兹玛村 西利村 塔特村 苏兰德城 赤火地带 烈焰熔炉 银蛇之巅 特洛伊岛 钓鱼岛'],
    ['第三大图', '齿轮工厂 虎克工厂 斯蒂尔镇 拉瓦锡镇 佛里特镇 斯贝斯镇 泰威尔镇 泰勒斯镇 克勒蒙村 鲁姆车间 弗兰克镇 生命森林'],
    ['第四大图', '香树镇 远古冰川 缠怨谷 金沙桥 楼兰城 梨花冰场 凌绽雪原 枫威瀑布'],
  ];
  assert.deepEqual(picker.children.map(group => [group.label,
    group.children.map(option => globalThis.Battle.maps[option.value].name).join(' ')]), expected);
  const options = picker.children.flatMap(group => group.children);
  const ids = options.map(option => option.value);
  assert.equal(ids.length, new Set(ids).size);
  assert.deepEqual([...ids].sort(), Object.keys(globalThis.Battle.maps).sort());
  for (const option of options) {
    const id = option.value;
    assert.equal(option.text, globalThis.Battle.maps[id].name
      + (globalThis.Stability.terrainData[id] ? '' : ' · 需地形'));
  }
});

test('新增但未分类的地图放到其他关卡，不会从选择器消失', () => {
  const picker = editorHarness({ futureMap: { name: '测试新图' } }).mapPicker();
  const group = picker.children.at(-1);
  assert.equal(group.label, '其他关卡');
  assert.equal(group.children.length, 1);
  assert.equal(group.children[0].value, 'futureMap');
  assert.equal(group.children[0].text, '测试新图 · 需地形');
});
