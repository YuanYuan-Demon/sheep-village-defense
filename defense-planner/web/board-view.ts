import { outside, cellKey, faces, position } from '../src/simulation/grid-geometry.ts';
import { findRoutes, walkSegments } from '../src/simulation/route-graph.ts';
import { supports, budget as buildingBudget } from '../src/simulation/tower-attributes.ts';
import BattleData from '../src/data/data.js';
import type { EvaluationMap } from '../src/evaluation/board-constraints.ts';
import type { Direction, Endpoint, GridKey } from '../src/simulation/grid-geometry.ts';
import type { Route } from '../src/simulation/route-graph.ts';
import type { Building, SupportStat } from '../src/simulation/tower-attributes.ts';
import type { Plan } from './plan-state.ts';
import { gemColor } from './gem-ui.ts';

const maps: Readonly<Record<string, EvaluationMap>> = BattleData.maps;
export type BoardBounds = { left: number; top: number; cols: number; rows: number };
type BoardViewOptions = {
  document: Document; state: Plan; selected: GridKey;
  buildingName: (type: Building['type']) => string;
  createBuildingIcon: (type: Building['type']) => HTMLElement;
  createGemIcon: (id: string) => HTMLElement;
  supportEffect: (support: SupportStat) => string;
  supportInfo: (support: SupportStat) => string;
  renderEditor: () => void;
};
const directionNames: Record<Direction, string> = { north: '上', east: '右', south: '下', west: '左' };
const gemNames: Readonly<Record<string, string>> = BattleData.gems;
const gemColors: Readonly<Record<string, string>> = BattleData.gemColors;
const gemLabels = ['碎片', '晶体', '宝石', '精华', '强化'];
const terrainNames: Partial<Record<number, string>> = { 31: '狼口', 32: '村口', 41: '传入', 42: '传出',
  43: '传入', 44: '传出', 45: '传入', 46: '传出', 50: '弹簧', 51: '落点',
  52: '落点', 60: '毒地', 61: '木箱' };
const format = new Intl.NumberFormat('zh-CN');
const formatNumber = (value: number) => format.format(value);

export function boardBounds(state: Plan): BoardBounds {
  if (state.terrain) return { left: 0, top: 0, cols: state.width, rows: state.height };
  const endpoints = [outside(state.entry), outside(state.exit)];
  const left = Math.min(0, ...endpoints.map(([x]) => x));
  const top = Math.min(0, ...endpoints.map(([, y]) => y));
  return {
    left, top, cols: Math.max(state.width - 1, ...endpoints.map(([x]) => x)) - left + 1,
    rows: Math.max(state.height - 1, ...endpoints.map(([, y]) => y)) - top + 1,
  };
}

export function renderBoard({ document, state, selected, buildingName, createBuildingIcon,
  createGemIcon, supportEffect, supportInfo, renderEditor }: BoardViewOptions): void {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing board element: ' + id);
    return element;
  };
  const needsTerrain = !state.terrain && state.scenario.map !== 'm2';
  $('board-heading').textContent = maps[state.scenario.map].name + '阵型';
  $('board-wrap').hidden = needsTerrain;
  document.querySelector<HTMLElement>('.cell-editor')!.hidden = needsTerrain;
  document.querySelector<HTMLElement>('.toolset')!.hidden = needsTerrain;
  ($('clear-board') as HTMLButtonElement).disabled = !Object.keys(state.cells).length;
  const bounds = boardBounds(state);
  const { left, top, cols, rows } = bounds;
  const canvas = $('board-canvas');
  canvas.style.setProperty('--board-cols', String(cols));
  canvas.style.setProperty('--board-rows', String(rows));
  $('board').style.gridTemplate = 'repeat(' + rows + ', minmax(0, 1fr)) / repeat(' + cols + ', minmax(0, 1fr))';
  const axisLabel = (label: string | number, axis: 'gridColumn' | 'gridRow', position: number) => {
    const item = document.createElement('span');
    item.textContent = String(label);
    item.style[axis] = String(position);
    return item;
  };
  $('board-columns').replaceChildren(...Array.from({ length: state.width }, (_, x) =>
    axisLabel(String.fromCharCode(65 + x), 'gridColumn', x - left + 1)));
  $('board-rows').replaceChildren(...Array.from({ length: state.height }, (_, y) =>
    axisLabel(y + 1, 'gridRow', y - top + 1)));
  const grid = document.createDocumentFragment();
  const place = (element: HTMLElement, x: number, y: number) => { element.style.gridArea = (y - top + 1) + ' / ' + (x - left + 1); };
  let addedLevel = false;
  let hasSupport = false;
  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      const key = cellKey(x, y);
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
        const support = supports[cell.type];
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
        } else if ('level' in cell) {
          const level = document.createElement('span');
          level.className = 'tile-level';
          const previous = state.baseline[key];
          const upgraded = previous?.type === cell.type && 'level' in previous && previous.level < cell.level;
          level.textContent = upgraded ? previous.level + '→' + cell.level : String(cell.level);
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
      } else if (state.barrierCells?.includes(key)) {
        button.classList.add('terrain', 'terrain-obstacle');
        caption = '固定障碍物';
      } else if (state.terrain && tile !== undefined && tile !== 10) {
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
  const gates: [Endpoint, string][] = state.terrain ? [] : [[state.entry, '狼口'], [state.exit, '村口']];
  for (const [endpoint, label] of gates) {
    for (let step = 1; step <= endpoint.length; step++) {
      const approach = document.createElement('span');
      approach.className = 'approach';
      place(approach, ...outside(endpoint, step));
      grid.append(approach);
    }
    const gate = document.createElement('span');
    gate.className = 'gate';
    gate.textContent = label;
    place(gate, ...outside(endpoint));
    grid.append(gate);
  }
  $('board').replaceChildren(grid);

  const routeSets = findRoutes(state);
  const routes = routeSets.ground.filter((route): route is Route => route !== null);
  renderRoutes($('route'), routes, bounds);
  $('route-legend').hidden = !routes.length;
  $('upgrade-legend').hidden = !addedLevel;
  $('support-legend').hidden = !hasSupport;
  const lengths = routes.map((path) => walkSegments(path).length);
  const shortest = Math.min(...lengths);
  const longest = Math.max(...lengths);
  $('route-length').textContent = !needsTerrain && lengths.length && lengths.length === routeSets.ground.length
    ? (shortest === longest ? String(shortest) : shortest + '–' + longest) : '—';

  const budget = buildingBudget(state.cells, state.baseline);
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
  $('base-label').textContent = '底阵造价 ' + formatNumber(buildingBudget(state.baseline).total) + ' 银币 · 原址复用';
  ($('width') as HTMLInputElement).value = String(state.width);
  ($('height') as HTMLInputElement).value = String(state.height);
  $('manual-ends').hidden = needsTerrain || Boolean(state.terrain);
  $('resize').hidden = needsTerrain;
  ($('width') as HTMLInputElement).disabled = Boolean(state.terrain);
  ($('height') as HTMLInputElement).disabled = Boolean(state.terrain);
  $('resize').querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = Boolean(state.terrain);
  for (const key of ['entry', 'exit'] as const) {
    document.querySelector<HTMLElement>('[data-tool="' + key + '"]')!.hidden = Boolean(state.terrain);
    if (state.terrain) continue;
    const end = state[key];
    const available = faces(...position(end.cell), state.width, state.height);
    const select = $(key + '-dir') as HTMLSelectElement;
    select.replaceChildren(...available.map(direction => {
      const option = document.createElement('option');
      option.text = directionNames[direction];
      option.value = direction;
      return option;
    }));
    select.value = end.dir;
    ($(key + '-length') as HTMLInputElement).value = String(end.length);
  }
  renderEditor();
}

export function renderRoutes(svg: Element, routes: readonly Route[], { left, top, cols, rows }: BoardBounds): void {
  svg.setAttribute('viewBox', '0 0 ' + cols + ' ' + rows);
  const lines = new Set<string>();
  const arrows = new Set<string>();
  const line = (x1: number, y1: number, x2: number, y2: number, marker = '') =>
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
