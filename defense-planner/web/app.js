import Battle from '../src/simulation/battle.js';
import BattleData from '../src/data/data.js';
import Stability from '../src/evaluation/stability.js';
import { RemoteLayoutSearch } from './browser-search.js';

(() => {
  'use strict';

  const B = Battle;
  const S = Stability;
  const $ = (id) => document.getElementById(id);
  const format = new Intl.NumberFormat('zh-CN');
  const formatNumber = (value) => format.format(value);
  const storageKey = 'sheep-village-battle-planner-v1';
  const searchStorageKey = storageKey + '-search-results';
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
  const defaultLimits = {
    silver: 10000, target: 99, ...S.sampleDefaults,
    gems: {}, supports: false,
  };
  const sampleFields = ['samples', 'randomBossSamples', 'bossSamples'];
  const maxWaveSamples = S.maxSamples;
  const supportStats = { rate: '攻速', damage: '攻击', range: '射程' };
  const supportEffect = ({ kind, multiplier }) => kind
    ? supportStats[kind] + ' +' + Math.round((multiplier - 1) * 100) + '%' : '节日装饰';
  const supportLimit = ({ name, limit }) => name + '每图最多 ' + limit + ' 个。';
  const supportInfo = (support) => [
    supportEffect(support),
    ...(support.kind ? ['同行同列 ' + support.range + ' 格'] : []),
    formatNumber(support.price) + ' 银币',
    ...(support.limit > 0 ? ['每图最多 ' + support.limit + ' 个'] : []),
    '阻挡地面狼',
  ].join(' · ');

  const helpers = {
    integer(value, min, max, label) {
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(label + '须为 ' + min + ' 到 ' + max + ' 的整数。');
      }
      return value;
    },
    contains(key, width, height) {
      if (typeof key !== 'string' || !/^[A-X](?:[1-9]|1[0-9]|2[0-4])$/.test(key)) return false;
      const [x, y] = B.position(key);
      return x < width && y < height;
    },
  };

  function validatePlan(input) {
    if (!input || typeof input !== 'object') throw new Error('方案格式无效。');
    const { integer, contains } = helpers;
    const width = integer(input.width, 3, 24, '列数');
    const height = integer(input.height, 3, 24, '行数');
    const terrain = input.terrain ? S.validateTerrain(input.terrain) : null;
    if (terrain && (terrain.length !== height || terrain[0].length !== width)) throw new Error('地形大小与棋盘不一致。');
    function validateEnd(end) {
      if (terrain) return null;
      if (!end || !contains(end.cell, width, height)
          || !B.faces(...B.position(end.cell), width, height).includes(end.dir)) {
        throw new Error('出入口需要在棋盘边缘并朝外。');
      }
      return { cell: end.cell, dir: end.dir, length: integer(end.length, 1, 4, '引道长度') };
    }
    const entry = validateEnd(input.entry);
    const exit = validateEnd(input.exit);
    if (!terrain && entry.cell === exit.cell) throw new Error('出入口须在不同格。');

    function validateCells(source) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('格子数据无效。');
      const counts = new Map();
      return Object.fromEntries(Object.entries(source).map(([key, cell]) => {
        if (!contains(key, width, height) || !cell) throw new Error('格子数据超出棋盘。');
        if (!B.canBuild({ terrain, entry, exit }, ...B.position(key))) throw new Error(key + ' 无法建造。');
        if (cell.type === 'wall') return [key, { type: 'wall' }];
        if (Object.hasOwn(B.supports, cell.type)) {
          const support = B.supports[cell.type];
          const count = (counts.get(cell.type) ?? 0) + 1;
          if (support.limit > 0 && count > support.limit) throw new Error(supportLimit(support));
          counts.set(cell.type, count);
          return [key, { type: cell.type }];
        }
        if (!B.towerTypes.includes(cell.type) || (cell.gem && !Object.hasOwn(gemNames, cell.gem))) {
          throw new Error(key + ' 的塔或宝石尚不支持。');
        }
        return [key, {
          type: cell.type, level: integer(cell.level, 1, B.towers[cell.type].lev_max, '塔等级'),
          gem: cell.gem || '',
        }];
      }));
    }
    const cells = validateCells(input.cells);
    const baseline = validateCells(input.baseline ?? {});
    const { scenario, limits = defaultLimits } = input;
    if (!scenario || !Object.hasOwn(B.maps, scenario.map)) throw new Error('关卡配置无效。');
    if ((limits.supports !== undefined && typeof limits.supports !== 'boolean')
        || !Number.isFinite(limits.target) || limits.target < 0 || limits.target > 100) {
      throw new Error('评估配置无效。');
    }
    const gems = Object.fromEntries(Object.keys(gemNames).map((name) =>
      [name, integer(limits.gems?.[name] ?? 0, 0, 99, '宝石预算')]));
    return {
      width, height, terrain, entry, exit, cells, baseline,
      scenario: { map: scenario.map, score: integer(scenario.score, 0, B.maps[scenario.map].scoreMax - 1, '积分') },
      limits: {
        silver: integer(limits.silver, 0, 20000000, '银币预算'), target: limits.target,
        samples: integer(limits.samples, 1, maxWaveSamples, '普通波样本数'),
        randomBossSamples: integer(limits.randomBossSamples ?? defaultLimits.randomBossSamples,
          0, maxWaveSamples, '随机 BOSS 混合波样本数'),
        bossSamples: integer(limits.bossSamples ?? defaultLimits.bossSamples, 0, maxWaveSamples, '关底 BOSS 样本数'),
        searchSeconds: integer(limits.searchSeconds ?? S.defaultSearchSeconds, 1, S.maxSearchSeconds, '持续搜索时长'),
        gems, supports: limits.supports ?? false,
      },
    };
  }

  function load() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return validatePlan(JSON.parse(saved));
    } catch {
      // The application remains usable when the browser blocks storage.
    }
    return validatePlan(S.loadBoard('m1'));
  }

  function initialSelection(board) {
    if (B.canBuild(board, 1, 1)) return 'B2';
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        if (B.canBuild(board, x, y)) return B.cellKey(x, y);
      }
    }
    return 'A1';
  }

  let state = load();
  let selected = initialSelection(state);
  let activeTool = 'select';
  let activeBuilding = '';
  let activeRun = null;
  let lastReport = null;
  let searchResults = [];

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Portable export is available even without browser storage.
    }
  }

  function searchSettingsKey(board) {
    const { limits, scenario, width, height, terrain, entry, exit } = board;
    return JSON.stringify([scenario.map, scenario.score, width, height, terrain ?? [entry, exit],
      limits.supports, limits.gems, ...sampleFields.map((key) => limits[key])]);
  }

  function readSearchResults() {
    try {
      const stored = JSON.parse(localStorage.getItem(searchStorageKey));
      if (Array.isArray(stored)) return stored;
    } catch {
      // Keep reusing results for this page when browser storage is unavailable.
    }
    return searchResults;
  }

  function savedReference(board) {
    const key = searchSettingsKey(board);
    const records = readSearchResults().filter((record) => record?.key === key && record.silver <= board.limits.silver);
    for (const { cells } of records) {
      try {
        return validatePlan({ ...board, cells }).cells;
      } catch {
        // Skip an obsolete or corrupted layout.
      }
    }
    return null;
  }

  function rememberResult(board) {
    const key = searchSettingsKey(board);
    const { silver } = board.limits;
    searchResults = [{ key, silver, cells: board.cells },
      ...readSearchResults().filter((record) => record?.key !== key || record.silver !== silver)].slice(0, 32);
    try {
      localStorage.setItem(searchStorageKey, JSON.stringify(searchResults));
    } catch {
      // The in-memory history is still available.
    }
  }

  function showBoardNotice(message, error = false) {
    $('board-notice').textContent = message;
    $('board-notice').classList.toggle('error', error);
  }

  function showStatus(message, error = false) {
    $('run-status').textContent = message;
    $('run-status').classList.toggle('error', error);
  }

  function invalidate() {
    if (activeRun) {
      activeRun.abort();
      activeRun = null;
      setRunning(false);
    }
    lastReport = null;
    $('outputs').replaceChildren();
    showStatus('条件已更新，等待运行。');
  }

  function options(control, values) {
    control.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  }

  // Frontline display order follows the chapter/order in 羊村布阵工具/data.js
  // and docs/guides/保卫羊村全地图阵型推荐 2026.12.md, not the raw map index.
  // The two defence maps (mfx1/mfx2) are not supported by the current planner.
  const frontlineGroups = [
    ['第一大图', ['m1', 'm2', 'm2A', 'm2B', 'm3', 'm4B', 'm4A', 'm5', 'm6', 'm0A', 'm0B']],
    ['第二大图', ['m7', 'm8A', 'm8B', 'm8C', 'm9A', 'm9B', 'm9C', 'm10', 'm11', 'm0C', 'm0E', 'm0D', 'm0F', 'm0Y']],
    ['第三大图', ['m12A', 'm12B', 'm13A', 'm13B', 'm14A', 'm15', 'm14B', 'm16', 'm0G', 'm0H', 'm0I', 'm0J']],
    ['第四大图', ['m888', 'm17', 'm18', 'm4Bw4', 'm6w4', 'm9Cw4', 'm11w4', 'm2Bw4']],
  ];

  const mapGroupControls = [];
  const mapOptionButtons = new Map();

  function mapLabel(id) {
    return B.maps[id].name + (S.terrainData[id] ? '' : ' · 需地形');
  }

  function setMapGroupOpen(group, open) {
    group.list.hidden = !open;
    group.toggle.setAttribute('aria-expanded', String(open));
  }

  function syncMapPicker() {
    const id = state.scenario.map;
    $('map-value').textContent = mapLabel(id);
    for (const [key, button] of mapOptionButtons) {
      button.setAttribute('aria-pressed', String(key === id));
    }
  }

  function setMapPickerOpen(open, restoreFocus = false) {
    $('map-menu').hidden = !open;
    $('map').setAttribute('aria-expanded', String(open));
    if (open) {
      for (const group of mapGroupControls) {
        setMapGroupOpen(group, group.ids.includes(state.scenario.map));
      }
      mapOptionButtons.get(state.scenario.map)?.focus();
    } else if (restoreFocus) {
      $('map').focus();
    }
  }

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

  function initMapPicker() {
    const remaining = new Set(Object.keys(B.maps));
    const sections = [];
    mapGroupControls.length = 0;
    mapOptionButtons.clear();
    function appendGroup(label, ids) {
      const available = ids.filter(id => remaining.delete(id));
      if (!available.length) return;
      const section = document.createElement('div');
      section.className = 'map-group';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'map-group-toggle';
      toggle.textContent = label + '（' + available.length + '）';
      const list = document.createElement('div');
      list.className = 'map-group-list';
      list.id = 'map-group-' + sections.length;
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', label);
      toggle.setAttribute('aria-controls', list.id);
      const group = { label, ids: available, toggle, list };
      toggle.addEventListener('click', () => setMapGroupOpen(group, list.hidden));
      for (const id of available) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cell-gem-option map-option';
        button.dataset.map = id;
        button.textContent = mapLabel(id);
        button.addEventListener('click', () => chooseMap(id));
        list.append(button);
        mapOptionButtons.set(id, button);
      }
      setMapGroupOpen(group, available.includes(state.scenario.map));
      section.append(toggle, list);
      sections.push(section);
      mapGroupControls.push(group);
    }
    for (const [label, ids] of frontlineGroups) appendGroup(label, ids);
    appendGroup('其他关卡', [...remaining]);
    $('map-menu').replaceChildren(...sections);
    syncMapPicker();
    $('map').addEventListener('click', () => setMapPickerOpen($('map-menu').hidden));
    $('map-picker').addEventListener('keydown', event => {
      if (event.key === 'Escape' && !$('map-menu').hidden) {
        event.preventDefault();
        setMapPickerOpen(false, true);
      }
    });
    function closeOutside(event) {
      if (!$('map-menu').hidden && !$('map-picker').contains(event.target)) setMapPickerOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    setMapPickerOpen(false);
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
    const gate = !B.canBuild(state, ...B.position(key));
    let error = '';
    if (activeTool === 'wall' || activeTool === 'build') {
      if (gate) {
        error = '此格无法建造。';
      } else if (state.cells[key]) {
        error = '此格已有设施，请先清除或使用选格修改。';
      } else {
        state.cells[key] = activeTool === 'wall' ? { type: 'wall' }
          : { type: activeBuilding, level: 1, gem: '' };
      }
    } else if (activeTool === 'erase') {
      delete state.cells[key];
    } else if (activeTool === 'entry' || activeTool === 'exit') {
      const other = activeTool === 'entry' ? state.exit : state.entry;
      const available = B.faces(...B.position(key), state.width, state.height);
      const end = state[activeTool];
      if (!available.length || state.cells[key] || other.cell === key) {
        error = '请选择棋盘边缘的空格，出入口须分开。';
      } else {
        end.cell = key;
        if (!available.includes(end.dir)) end.dir = available[0];
      }
    }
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

  let bossSession;

  function setBossRunning(running) {
    clearInterval(bossSession.timer);
    bossSession.timer = running ? setInterval(advanceBoss, 40 / Number($('boss-speed').value)) : null;
    $('boss-run').textContent = running ? '暂停' : bossSession.view?.frame ? '继续' : '开始';
    $('boss-step').disabled = running || bossSession.done;
  }

  function renderBossFrame(view) {
    const { markers, layer, bounds, selected, order } = bossSession;
    const living = new Set();
    for (const wolf of view.targets) {
      if (!wolf.visible) continue;
      living.add(wolf.index);
      let marker = markers.get(wolf.index);
      if (!marker) {
        const button = document.createElement('button');
        const name = document.createElement('span');
        const health = document.createElement('span');
        const meter = document.createElement('span');
        button.type = 'button';
        button.dataset.wolf = wolf.index;
        button.className = 'boss-wolf';
        name.textContent = B.wolves[wolf.id].name + ' ' + (wolf.index + 1);
        health.className = 'boss-wolf-meter';
        health.setAttribute('aria-hidden', 'true');
        health.append(meter);
        button.append(name, health);
        layer.append(button);
        marker = { button, name: name.textContent, meter };
        markers.set(wolf.index, marker);
      }
      const { button, name, meter } = marker;
      button.classList.toggle('airborne', wolf.airborne);
      button.classList.toggle('leader', wolf.boss);
      button.classList.toggle('focused', wolf.focused);
      button.classList.toggle('queued', selected === wolf.index);
      button.style.left = 100 * (wolf.x - bounds.left + .5) / bounds.cols + '%';
      button.style.top = 100 * (wolf.y - bounds.top + .5) / bounds.rows + '%';
      button.title = name + ' · ' + formatNumber(Math.ceil(wolf.hp)) + ' / ' + formatNumber(wolf.maxHP) + ' 血';
      button.setAttribute('aria-label', button.title);
      meter.style.width = 100 * wolf.hp / wolf.maxHP + '%';
    }
    for (const [index, marker] of markers) {
      if (!living.has(index)) {
        marker.button.remove();
        markers.delete(index);
      }
    }
    $('boss-progress').textContent = (view.frame * .04).toFixed(1) + ' 秒 · 出狼 '
      + view.spawned + ' / ' + order.length + ' · 击倒 ' + view.defeated + ' · 漏狼 ' + view.leaks;
    if (view.focus && view.focus !== bossSession.view?.focus) {
      const { index, towers } = view.focus;
      $('boss-feedback').textContent = '第 ' + (index + 1) + ' 只狼 · '
        + (towers ? towers + ' 座塔接到集火指令。' : '没有可集火的塔。');
    }
    bossSession.view = view;
  }

  function advanceBoss() {
    const { runner, selected } = bossSession;
    bossSession.selected = undefined;
    const { done, value } = runner.next(selected);
    if (!done) {
      renderBossFrame(value);
      return;
    }
    bossSession.done = true;
    setBossRunning(false);
    $('boss-run').disabled = true;
    bossSession.layer.replaceChildren();
    bossSession.markers.clear();
    const { leaks, bossLeaks, pending, defeated, frames } = value;
    $('boss-progress').textContent = (frames * .04).toFixed(1) + ' 秒 · 击倒 ' + defeated + ' · 漏狼 ' + leaks;
    const remaining = bossSession.bossEscapes.map(({ wolf, hp }) =>
      '第 ' + (wolf + 1) + ' 只狼剩 ' + formatNumber(Math.ceil(hp)) + ' 血').join(' · ');
    $('boss-feedback').textContent = pending ? '战斗未结算。'
      : leaks ? '关底失败，漏狼 ' + leaks + ' 只，其中 BOSS ' + bossLeaks + ' 只。' + remaining
        : '关底通关，零漏狼。';
  }

  function resetBoss() {
    const { plan, order, config, layer, markers } = bossSession;
    bossSession.view = undefined;
    bossSession.selected = undefined;
    bossSession.done = false;
    const bossIndexes = new Set();
    const bossEscapes = [];
    bossSession.bossEscapes = bossEscapes;
    const pathMode = $('boss-path').value;
    bossSession.routes.style.display = pathMode === 'dynamic' ? 'none' : '';
    bossSession.runner = B.playBattle(plan, order, {
      ...config, pathMode,
      onEvent(event) {
        if (event.type === 'spawn' && event.boss) bossIndexes.add(event.wolf);
        if (event.type === 'leak' && bossIndexes.has(event.wolf)) bossEscapes.push(event);
      },
    });
    setBossRunning(false);
    layer.replaceChildren();
    markers.clear();
    $('boss-run').disabled = false;
    $('boss-feedback').textContent = '';
    advanceBoss();
  }

  function openBoss() {
    try {
      const setup = S.prepareBossBattle(state);
      const grid = $('board').cloneNode(true);
      const routes = $('route').cloneNode(true);
      const plot = document.createElement('div');
      const layer = document.createElement('div');
      const bounds = boardBounds();
      grid.removeAttribute('id');
      grid.inert = true;
      grid.setAttribute('aria-hidden', 'true');
      routes.removeAttribute('id');
      plot.className = 'board-plot';
      plot.style.setProperty('--board-cols', bounds.cols);
      plot.style.setProperty('--board-rows', bounds.rows);
      layer.className = 'boss-targets';
      layer.addEventListener('click', (event) => {
        const button = event.target.closest('[data-wolf]');
        if (!button || bossSession.done) return;
        bossSession.selected = Number(button.dataset.wolf);
        if (bossSession.view) renderBossFrame(bossSession.view);
        if (!bossSession.timer) $('boss-feedback').textContent = '已选中目标，继续或单步后执行集火。';
      });
      plot.append(grid, routes, layer);
      $('boss-board').replaceChildren(plot);
      bossSession = { ...setup, bounds, layer, routes, markers: new Map() };
      $('boss-title').textContent = B.maps[state.scenario.map].name + ' · 关底 BOSS';
      resetBoss();
      $('boss-dialog').showModal();
    } catch (error) {
      showStatus(error.message, true);
    }
  }

  function renderEvaluationOverview(report) {
    const overview = document.createElement('div');
    overview.className = 'result-card evaluation-overview';
    const heading = document.createElement('h3');
    heading.textContent = '阵容评估总览';
    const meta = document.createElement('p');
    meta.className = 'evaluation-meta';
    const map = B.maps[report.map ?? state.scenario.map];
    meta.textContent = map.name + ' · 银币预算 ' + formatNumber(state.limits.silver)
      + ' · 实际造价 ' + formatNumber(report.budget.total)
      + ' · 通关造价（仅塔） ' + formatNumber(report.budget.panelCost ?? B.budget(state.cells).panelCost)
      + (report.timed ? ' · 搜索 ' + report.timed.seconds.toFixed(1) + ' 秒' : '');
    overview.append(heading, meta);

    function wave(label, stats, target, unavailable) {
      const row = document.createElement('div');
      row.className = 'evaluation-wave';
      const head = document.createElement('div');
      head.className = 'evaluation-wave-head';
      const name = document.createElement('span');
      name.textContent = label;
      const value = document.createElement('strong');
      head.append(name, value);
      row.append(head);
      const detail = document.createElement('p');
      detail.className = 'evaluation-wave-detail';
      if (!stats || !stats.waves) {
        value.textContent = '未评估';
        detail.textContent = unavailable;
      } else {
        const { wins, waves, pending } = stats;
        const rate = wins / waves;
        const percent = rate * 100;
        const display = wins === waves ? '100.00%' : percent.toFixed(2) === '100.00'
          ? '<100.00%' : percent.toFixed(2) + '%';
        value.textContent = display;
        const bar = document.createElement('div');
        bar.className = 'evaluation-wave-bar';
        bar.setAttribute('role', 'meter');
        bar.setAttribute('aria-label', label + '零漏通关率');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        bar.setAttribute('aria-valuenow', String(percent));
        bar.setAttribute('aria-valuetext', wins + ' / ' + waves + ' 零漏通关');
        const fill = document.createElement('div');
        fill.className = 'evaluation-wave-fill ' + (wins === waves ? 'is-perfect'
          : rate >= target ? 'is-target' : 'is-failed');
        fill.style.width = percent + '%';
        bar.append(fill);
        row.append(bar);
        detail.textContent = formatNumber(wins) + ' / ' + formatNumber(waves)
          + ' 零漏通关 · ' + (rate >= target ? '样本达标' : '样本未达标')
          + (pending ? ' · ' + formatNumber(pending) + ' 次未结算' : '');
      }
      row.append(detail);
      overview.append(row);
    }

    wave('普通波', report.stats, state.limits.target / 100, '没有普通波样本。');
    wave('随机 BOSS 混合波', report.randomBoss.stats, 1,
      !map.randomBoss.length ? '该关没有随机 BOSS。' : '已跳过抽样或没有可评估样本。');
    wave('关底 BOSS 波', report.boss.stats, 1,
      report.boss.missing.length ? '缺少狼配置，无法完整评估。'
        : !report.boss.order.length ? '该关没有关底名单。' : '已跳过抽样。');
    const note = document.createElement('p');
    note.className = 'evaluation-meta';
    note.textContent = '通关率为本批样本的零漏比例，不代表真实通关概率保证。';
    overview.append(note);
    return overview;
  }

  function renderResult(report) {
    const result = report.stats;
    const card = document.createElement('div');
    card.className = 'result-card';
    const rate = result.wins / result.waves;
    const [low, high] = S.confidence(result);
    const pct = (value) => (100 * value).toFixed(1) + '%';
    const heading = document.createElement('strong');
    heading.textContent = '普通波稳定率 ' + pct(rate) + ' · ' + B.maps[state.scenario.map].name;
    card.append(heading);
    function line(value, failed = false, container = card) {
      const row = document.createElement('p');
      row.textContent = value;
      if (failed) row.className = 'failed';
      container.append(row);
    }
    line(result.wins + ' / ' + result.waves + ' 波通过 · 95% 区间 ' + pct(low) + ' 至 ' + pct(high));
    if (report.ground.some(Boolean)) {
      const detail = report.ground.map((entry, index) => entry
        ? (report.ground.length > 1 ? '狼口' + (index + 1) + ' ' : '')
          + entry.covered.toFixed(2) + ' / ' + entry.steps + ' 格' : null);
      line('地面射程覆盖 ' + detail.filter(Boolean).join(' · '));
      card.lastElementChild.title = '以关卡内最小的普通地面狼为准，统计沿路进入任意一座塔射程的距离。';
    }
    if (result.pending) line(result.pending + ' 波未结算，按未通过计。', true);
    line('总漏狼 ' + formatNumber(result.leaks) + ' 只' + (Number.isFinite(result.margin)
      ? ' · 最小击杀余量 ' + result.margin.toFixed(2) + ' 格' : ''));
    if (report.tested) line('对比了 ' + report.tested + ' 个预算内布局。');
    if (report.searchStats) {
      const { initialLayouts, startingRoutes, iterations } = report.searchStats;
      line(initialLayouts + ' 个初始候选 · ' + startingRoutes + ' 种起步路线 · ALNS ' + iterations + ' 轮');
    }
    if (report.timed) {
      const { seconds, rounds, reviewed } = report.timed;
      if (report.timed.economy) line(report.timed.metTarget ? '省钱搜索：全部启用波型样本达标' : '省钱搜索：未找到全部启用波型达标阵', !report.timed.metTarget);
      line('持续搜索 ' + seconds.toFixed(1) + ' 秒 · ' + formatNumber(rounds) + ' 轮迭代 · ' + formatNumber(reviewed) + ' 阵完成复测');
      if (report.timed.screened !== undefined) {
        const { screened, heuristicRejected, reviewWaves, trainingWaves } = report.timed;
        line('提前筛除 ' + formatNumber(screened) + ' 阵（统计筛选 ' + formatNumber(heuristicRejected) + '）');
        line('实际仿真波数：训练 ' + formatNumber(trainingWaves) + ' · 复测 ' + formatNumber(reviewWaves));
      }
    }
    if (!S.withinBudget(report.budget, state.limits)) line('当前阵容不满足银币、宝石或支援建筑限制。', true);
    const target = state.limits.target / 100;
    line('普通波目标 ' + pct(target) + ' · ' + (rate >= target ? '样本达到目标' : '样本未达目标'), rate < target);
    const bossCard = document.createElement('div');
    bossCard.className = 'result-card';
    const bossHeading = document.createElement('strong');
    bossHeading.textContent = '关底 BOSS 波';
    bossCard.append(bossHeading);
    const { boss } = report;
    if (boss.stats) {
      const { waves, wins, leaks, bossLeaks, pending } = boss.stats;
      const names = [...new Set(boss.bosses.map((id) => B.wolves[id].name))];
      line(names.join('、') + ' · 全队 ' + boss.order.length + ' 只 · 满进度 ' + formatNumber(boss.score), false, bossCard);
      line(wins + ' / ' + waves + ' 次零漏通关 · 累计漏狼 ' + leaks + ' 只，其中 BOSS ' + bossLeaks + ' 只', wins < waves, bossCard);
      if (pending) line(pending + ' 次未结算，按未通过计。', true, bossCard);
    } else if (!state.limits.bossSamples && boss.order.length) {
      line('已跳过关底 BOSS 抽样。', false, bossCard);
    } else {
      line(boss.missing.length ? '缺少狼配置 ' + boss.missing.join('、') + '，无法完整评估。' : '该关没有关底名单。', true, bossCard);
    }
    const output = document.createDocumentFragment();
    output.append(renderEvaluationOverview(report), card);
    const randomBoss = report.randomBoss;
    if (randomBoss.stats) {
      const randomCard = document.createElement('div');
      randomCard.className = 'result-card';
      const randomHeading = document.createElement('strong');
      randomHeading.textContent = '随机 BOSS 混合波';
      randomCard.append(randomHeading);
      const { waves, wins, leaks, bossLeaks, pending } = randomBoss.stats;
      const names = [...new Set(randomBoss.bosses.map((id) => B.wolves[id].name))];
      line('进度 ' + formatNumber(randomBoss.score) + ' · 抽到 ' + names.join('、'), false, randomCard);
      line(wins + ' / ' + waves + ' 次零漏通关 · 累计漏狼 ' + leaks + ' 只，其中 BOSS ' + bossLeaks + ' 只', wins < waves, randomCard);
      if (pending) line(pending + ' 次未结算，按未通过计。', true, randomCard);
      output.append(randomCard);
    }
    output.append(bossCard);
    return output;
  }

  async function run(search) {
    if (activeRun || !$('run-form').reportValidity()) return;
    const priorReport = lastReport;
    $('outputs').replaceChildren();
    lastReport = null;
    const task = new AbortController();
    const board = structuredClone(state);
    const refining = search === 'refine';
    const economy = search === 'economy';
    const timing = search === 'timed' || economy;
    activeRun = task;
    setRunning(true);
    showStatus(timing ? '正在启动持续搜索。' : refining ? '正在诊断当前阵容。'
      : search ? '正在生成预算内的候选阵容。' : '正在抽样评估自动战斗。');
    const yieldToPage = () => new Promise((resolve) => setTimeout(resolve, 0));
    let then = performance.now();
    function checkpoint() {
      if (task.signal.aborted) throw new DOMException('已停止', 'AbortError');
      if (performance.now() - then < 22) return undefined;
      then = performance.now();
      return yieldToPage();
    }
    function waveProgress(label, total) {
      task.signal.throwIfAborted();
      let completed = 0;
      const showProgress = () => showStatus('正在评估' + label + ' · ' + formatNumber(completed) + ' / ' + formatNumber(total));
      if (total) showProgress();
      return () => {
        completed++;
        const wait = checkpoint();
        if (wait || completed === total) showProgress();
        return wait;
      };
    }
    try {
      await yieldToPage();
      if (!board.terrain && board.scenario.map !== 'm2') throw new Error('打开棋盘设置并录入这张关卡的地形，或导入带地形的阵容。');
      if (task.signal.aborted) return;
      let selectedBoard = board;
      let tested = 0;
      let searchStats;
      let review;
      let retainedReference;
      let improved;
      let timed;
      if (search) {
        const source = refining ? { ...board, searchMode: 'refine' }
          : { ...board, searchMode: economy ? 'economy' : timing ? 'timed' : undefined, searchReference: savedReference(board) };
        const found = await S.search(source, board.limits, board.limits.target / 100, checkpoint, async (count, stage, detail) => {
          if (timing) {
            showStatus('剩余 ' + detail.remaining + ' 秒 · 已迭代 ' + formatNumber(detail.rounds)
              + ' 轮 · ' + formatNumber(detail.reviewed) + ' 阵完成复测'
              + (detail.screened === undefined ? '' : ' · ' + formatNumber(detail.screened) + ' 阵提前筛除'));
          } else if (refining) {
            showStatus(count ? '第 ' + count + ' 轮 · ' + stage : '正在诊断当前阵容。');
            await yieldToPage();
          } else if (stage === '复测保底阵' || stage === '复测搜索阵') {
            showStatus('正在用同一批波次' + stage + '。');
            await yieldToPage();
          } else if (stage === '复核' || count % 4 === 0) {
            if (stage === '复核') showStatus('正在复核入围阵容的普通波和 BOSS 波。');
            else if (stage === '试配宝石') showStatus('正在复核入围阵容的宝石配法。');
            else if (stage === '调低造价') showStatus('正在测试更低造价的方案，已比较 ' + formatNumber(count) + ' 个阵容。');
            else if (stage === '自适应搜索') showStatus('正在改进阵容，已比较 ' + formatNumber(count) + ' 个候选。');
            else showStatus('正在筛选初始阵容，已比较 ' + formatNumber(count) + ' 个候选。');
            await yieldToPage();
          }
        }, task.signal, RemoteLayoutSearch);
        selectedBoard = found.board;
        tested = found.tested;
        searchStats = found.searchStats;
        review = found.review;
        retainedReference = found.retainedReference;
        improved = found.improved;
        timed = found.timed;
      }
      if (timing && !review) {
        if (task.signal.aborted) return;
        lastReport = priorReport;
        if (lastReport) $('outputs').replaceChildren(renderResult(lastReport));
        showStatus(selectedBoard ? '时间到，尚无阵容完成全部复测。已保留当前阵容，未产生新结果。'
          : '时间到，未找到完成复测的合法阵容；当前棋盘不满足搜索约束，未作为结果返回。', !selectedBoard);
        return;
      }
      review ??= await S.evaluateLayout(selectedBoard, waveProgress);
      if (task.signal.aborted) return;
      state = selectedBoard;
      if (search && !refining && !economy) rememberResult(state);
      lastReport = {
        map: state.scenario.map, score: state.scenario.score, difficulty: 1.3,
        ...review, tested, searchStats, timed, budget: B.budget(state.cells, state.baseline),
        ground: S.routeMetrics(state),
      };
      renderBoard();
      save();
      $('outputs').replaceChildren(renderResult(lastReport));
      showStatus(timed?.economy ? (timed.metTarget ? '已载入本次搜索找到的最低造价达标阵（非全局最优保证）。' : '未找到全部启用波型达标的阵容，已载入最佳复测候选。')
        : timed ? (timed.timedOut ? '时间到，已载入按目标排序的最佳复测阵容。' : '已检查预算内的起步阵并载入结果。')
        : refining ? (improved ? '已接受 ' + improved + ' 轮补强。' : '本轮未找到更稳的改法，已保留当前阵。')
        : retainedReference ? '同批波次复测后，保留' + retainedReference + '。'
        : search ? '已载入搜索得到的阵容。' : '评估完成。');
    } catch (error) {
      if (!task.signal.aborted) showStatus(error.message, true);
    } finally {
      if (activeRun === task) {
        activeRun = null;
        setRunning(false);
      }
    }
  }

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
    const outside = [...Object.keys(state.cells), ...Object.keys(state.baseline)]
      .some((key) => !helpers.contains(key, width, height));
    if (outside) {
      showBoardNotice('缩小后部分当前设施或底阵设施会出界。请先移除出界设施并更新底阵。', true);
      return;
    }
    const nextEnds = {};
    for (const key of ['entry', 'exit']) {
      const end = state[key];
      const [x, y] = B.position(end.cell);
      const nextX = end.dir === 'east' ? width - 1 : Math.min(width - 1, x);
      const nextY = end.dir === 'south' ? height - 1 : Math.min(height - 1, y);
      nextEnds[key] = { ...end, cell: B.cellKey(nextX, nextY) };
    }
    if (nextEnds.entry.cell === nextEnds.exit.cell || state.cells[nextEnds.entry.cell] || state.cells[nextEnds.exit.cell]) {
      showBoardNotice('调整后出入口会相撞或被挡住。请先移动出入口。', true);
      return;
    }
    Object.assign(state, { width, height, ...nextEnds });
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
  $('play-boss').addEventListener('click', openBoss);
  $('boss-run').addEventListener('click', () => setBossRunning(!bossSession.timer));
  $('boss-step').addEventListener('click', advanceBoss);
  $('boss-reset').addEventListener('click', resetBoss);
  $('boss-path').addEventListener('change', resetBoss);
  $('boss-speed').addEventListener('change', () => {
    if (bossSession.timer) setBossRunning(true);
  });
  $('boss-dialog').addEventListener('close', () => {
    if (bossSession) setBossRunning(false);
  });
  $('stop').addEventListener('click', () => {
    if (!activeRun) return;
    activeRun.abort();
    activeRun = null;
    setRunning(false);
    showStatus('已停止模拟。');
  });
  $('export').addEventListener('click', () => {
    const file = new Blob([JSON.stringify({ schema: 2, ...state, report: lastReport }, null, 2)], { type: 'application/json' });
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
