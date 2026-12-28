import B from '../src/simulation/battle.ts';
import { prepareBossBattle } from '../src/evaluation/formal-review.ts';
import { maps } from '../src/evaluation/board-constraints.ts';
import type { BattleFrame, BattleEvent } from '../src/simulation/battle-contracts.ts';
import type { Plan } from './plan-state.ts';

import type { BoardBounds } from './board-view.ts';
export type { BoardBounds } from './board-view.ts';
type BossMarker = { button: HTMLButtonElement; name: string; meter: HTMLSpanElement };
type BossSession = ReturnType<typeof prepareBossBattle> & {
  bounds: BoardBounds; layer: HTMLDivElement; routes: HTMLElement | SVGElement; markers: Map<number, BossMarker>;
  timer: ReturnType<typeof setInterval> | null; view?: BattleFrame; selected?: number; done: boolean;
  bossEscapes: Extract<BattleEvent, {type:'leak'}>[]; runner?: ReturnType<typeof B.playBattle>;
};
type BossOptions = { document: Document; getPlan: () => Plan; boardBounds: () => BoardBounds;
  showStatus: (message: string, error?: boolean) => void };
export function createBossPlayback({ document, getPlan, boardBounds, showStatus }: BossOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing boss element: ' + id);
    return element;
  };
  const format = new Intl.NumberFormat('zh-CN');
  const formatNumber = (value: number) => format.format(value);
  let bossSession: BossSession | undefined;

  function setBossRunning(running: boolean) {
    if (!bossSession) return;
    if (bossSession.timer !== null) clearInterval(bossSession.timer);
    bossSession.timer = running ? setInterval(advanceBoss, 40 / Number(($('boss-speed') as HTMLSelectElement).value)) : null;
    $('boss-run').textContent = running ? '暂停' : bossSession.view?.frame ? '继续' : '开始';
    ($('boss-step') as HTMLButtonElement).disabled = running || bossSession.done;
  }

  function renderBossFrame(view: BattleFrame) {
    if (!bossSession) return;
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
        button.dataset.wolf = String(wolf.index);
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
        + (towers ? '当前有 ' + towers + ' 座塔可瞄准，开火时重新判断。' : '当前没有塔可瞄准。');
    }
    bossSession.view = view;
  }

  function advanceBoss() {
    if (!bossSession?.runner) return;
    const { runner, selected } = bossSession;
    bossSession.selected = undefined;
    const { done, value } = runner.next(selected);
    if (!done) {
      renderBossFrame(value);
      return;
    }
    bossSession.done = true;
    setBossRunning(false);
    ($('boss-run') as HTMLButtonElement).disabled = true;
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
    if (!bossSession) return;
    const { plan, order, config, layer, markers } = bossSession;
    bossSession.view = undefined;
    bossSession.selected = undefined;
    bossSession.done = false;
    const bossIndexes = new Set<number>();
    const bossEscapes: BossSession['bossEscapes'] = [];
    bossSession.bossEscapes = bossEscapes;
    const pathMode = ($('boss-path') as HTMLSelectElement).value === 'dynamic' ? 'dynamic' : 'static';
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
    ($('boss-run') as HTMLButtonElement).disabled = false;
    $('boss-feedback').textContent = '';
    advanceBoss();
  }

  function openBoss() {
    try {
      const state = getPlan();
      const setup = prepareBossBattle(state);
      const grid = $('board').cloneNode(true) as HTMLElement;
      const routes = $('route').cloneNode(true) as SVGElement;
      const plot = document.createElement('div');
      const layer = document.createElement('div');
      const bounds = boardBounds();
      grid.removeAttribute('id');
      grid.inert = true;
      grid.setAttribute('aria-hidden', 'true');
      routes.removeAttribute('id');
      plot.className = 'board-plot';
      plot.style.setProperty('--board-cols', String(bounds.cols));
      plot.style.setProperty('--board-rows', String(bounds.rows));
      layer.className = 'boss-targets';
      layer.addEventListener('click', (event) => {
        const button = (event.target as Element | null)?.closest<HTMLElement>('[data-wolf]');
        if (!button || !bossSession || bossSession.done) return;
        bossSession.selected = Number(button.dataset.wolf);
        if (bossSession.view) renderBossFrame(bossSession.view);
        if (!bossSession.timer) $('boss-feedback').textContent = '已选中目标，继续或单步后执行集火。';
      });
      plot.append(grid, routes, layer);
      $('boss-board').replaceChildren(plot);
      if (bossSession?.timer != null) setBossRunning(false);
      bossSession = { ...setup, bounds, layer, routes, markers: new Map(), timer: null, done: false, bossEscapes: [] };
      $('boss-title').textContent = maps[state.scenario.map].name + ' · 关底 BOSS';
      resetBoss();
      ($('boss-dialog') as HTMLDialogElement).showModal();
    } catch (error) {
      showStatus(error instanceof Error ? error.message : String(error), true);
    }
  }

  function bind() {
    $('play-boss').addEventListener('click', openBoss);
    $('boss-run').addEventListener('click', () => setBossRunning(!bossSession?.timer));
    $('boss-step').addEventListener('click', advanceBoss);
    $('boss-reset').addEventListener('click', resetBoss);
    $('boss-path').addEventListener('change', resetBoss);
    $('boss-speed').addEventListener('change', () => {
      if (bossSession?.timer) setBossRunning(true);
    });
    $('boss-dialog').addEventListener('close', () => {
      if (bossSession) setBossRunning(false);
    });
  }
  return { bind, openBoss, resetBoss, advanceBoss, setBossRunning };
}
