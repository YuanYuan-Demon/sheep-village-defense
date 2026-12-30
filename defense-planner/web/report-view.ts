import B from '../src/simulation/battle.ts';
import { confidence } from '../src/evaluation/evaluation-stats.ts';
import type SolverEvaluation from '../src/optimizer/solver-evaluation.ts';
import { maps, withinBudget } from '../src/evaluation/board-constraints.ts';
import type { ReviewReport } from '../src/evaluation/formal-review.ts';
import type { EvaluationStats } from '../src/evaluation/evaluation-stats.ts';
import type { SearchResult } from '../src/evaluation/search-orchestration.ts';
import type { Budget } from '../src/simulation/tower-attributes.ts';
import type { Plan } from './plan-state.ts';

export type DisplayReport = Omit<ReviewReport, 'stats'> & {
  stats: EvaluationStats; map?: string; score: number; difficulty: number; budget: Budget;
  ground: ReturnType<typeof SolverEvaluation.routeMetrics>; tested?: number;
  timed?: SearchResult['timed']; searchStats?: SearchResult['searchStats'];
};
const format = new Intl.NumberFormat('zh-CN');
const formatNumber = (value: number): string => format.format(value);

export function renderEvaluationOverview(report: DisplayReport, state: Plan, document: Document = globalThis.document): HTMLDivElement {
  const overview = document.createElement('div');
  overview.className = 'result-card evaluation-overview';
  const heading = document.createElement('h3');
  heading.textContent = '阵容评估总览';
  const meta = document.createElement('p');
  meta.className = 'evaluation-meta';
  const map = maps[report.map ?? state.scenario.map];
  meta.textContent = map.name + ' · 银币预算 ' + formatNumber(state.limits.silver)
    + ' · 实际造价 ' + formatNumber(report.budget.total)
    + ' · 通关造价（仅塔） ' + formatNumber(report.budget.panelCost ?? B.budget(state.cells).panelCost)
    + (report.timed ? ' · 搜索 ' + report.timed.seconds.toFixed(1) + ' 秒' : '');
  overview.append(heading, meta);

  function wave(label: string, stats: EvaluationStats | null, target: number, unavailable: string) {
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

export function renderResult(report: DisplayReport, state: Plan, document: Document = globalThis.document): DocumentFragment {
  const result = report.stats;
  const card = document.createElement('div');
  card.className = 'result-card';
  const rate = result.wins / result.waves;
  const [low, high] = confidence(result);
  const pct = (value: number) => (100 * value).toFixed(1) + '%';
  const heading = document.createElement('strong');
  heading.textContent = '普通波稳定率 ' + pct(rate) + ' · ' + maps[state.scenario.map].name;
  card.append(heading);
  function line(value: string, failed = false, container: HTMLDivElement = card) {
    const row = document.createElement('p');
    row.textContent = value;
    if (failed) row.className = 'failed';
    container.append(row);
    return row;
  }
  line(result.wins + ' / ' + result.waves + ' 波通过 · 95% 区间 ' + pct(low) + ' 至 ' + pct(high));
  if (report.ground.some(Boolean)) {
    const detail = report.ground.map((entry, index) => entry
      ? (report.ground.length > 1 ? '狼口' + (index + 1) + ' ' : '')
        + entry.covered.toFixed(2) + ' / ' + entry.steps + ' 格' : null);
    line('地面射程覆盖 ' + detail.filter(Boolean).join(' · ')).title = '以关卡内最小的普通地面狼为准，统计沿路进入任意一座塔射程的距离。';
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
      if (report.timed.reusedWaves) line('复用已完成的正式样本 ' + formatNumber(report.timed.reusedWaves) + ' 波');
      line('实际仿真波数：训练 ' + formatNumber(trainingWaves) + ' · 复测 ' + formatNumber(reviewWaves));
      const tie = report.timed.tieBreak;
      if (tie) {
        line('全胜阵换波决胜 · ' + tie.candidates + ' 阵共模拟 ' + formatNumber(tie.simulatedWaves) + ' 波，与正式复测分开计数');
        if (tie.batches) {
          const { selected, original, batches, batchSize } = tie;
          line('每批 ' + batchSize + ' 场随机 BOSS 混合波 · 入选阵整批全胜 ' + selected.perfect + ' / ' + batches
            + ' · 共胜 ' + formatNumber(selected.wins) + ' / ' + formatNumber(batches * batchSize) + ' 场');
          if (selected.pending) line('决胜中有 ' + selected.pending + ' 场未结算，按未通过计。', true);
          line(tie.changed ? '已换阵 · 原阵全胜 ' + original.perfect + ' 批 · 实际造价 '
            + formatNumber(original.cost) + ' → ' + formatNumber(selected.cost) : '保留原全胜阵。');
        } else line('没有全部候选都完成的批次，保留原全胜阵。');
      }
    }
  }
  if (!withinBudget(report.budget, state.limits)) line('当前阵容不满足银币、宝石或支援建筑限制。', true);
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
  output.append(renderEvaluationOverview(report, state, document), card);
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

