import B from '../src/simulation/battle.ts';
import S from '../src/evaluation/stability.ts';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { RemoteSearch, SearchBoard, SearchResult } from '../src/evaluation/search-orchestration.ts';
import type { ReviewReport } from '../src/evaluation/formal-review.ts';
import type { Plan } from './plan-state.ts';
import type { DisplayReport } from './report-view.ts';

export type RunMode = false | true | 'refine' | 'timed' | 'economy';
type SearchView = {
  getPlan: () => Plan; setPlan: (plan: Plan) => void; valid: () => boolean;
  clearOutput: () => void; renderReport: (report: DisplayReport) => void;
  setRunning: (on: boolean) => void; showStatus: (message: string, error?: boolean) => void;
  renderBoard: () => void; save: () => void;
  savedReference: (board: Plan) => Plan['cells'] | null; rememberResult: (board: Plan) => void;
  remoteSearch: RemoteSearch;
};
export function createSearchController({ getPlan, setPlan, valid, clearOutput, renderReport, setRunning,
    showStatus, renderBoard, save, savedReference, rememberResult, remoteSearch }: SearchView) {
  let activeRun: AbortController | null = null;
  let lastReport: DisplayReport | null = null;
  const format = new Intl.NumberFormat('zh-CN');
  const formatNumber = (value: number) => format.format(value);
  function cancel(): boolean {
    if (!activeRun) return false;
    activeRun.abort();
    activeRun = null;
    setRunning(false);
    return true;
  }
  function invalidate() {
    cancel();
    lastReport = null;
    clearOutput();
    showStatus('条件已更新，等待运行。');
  }
  function stop() {
    if (cancel()) showStatus('已停止模拟。');
  }
  async function run(search: RunMode): Promise<void> {
    if (activeRun || !valid()) return;
    const priorReport = lastReport;
    clearOutput();
    lastReport = null;
    const task = new AbortController();
    const board = structuredClone(getPlan());
    const refining = search === 'refine';
    const economy = search === 'economy';
    const timing = search === 'timed' || economy;
    activeRun = task;
    setRunning(true);
    showStatus(timing ? '正在启动持续搜索。' : refining ? '正在诊断当前阵容。'
      : search ? '正在生成预算内的候选阵容。' : '正在抽样评估自动战斗。');
    const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    let then = performance.now();
    function checkpoint() {
      if (task.signal.aborted) throw new DOMException('已停止', 'AbortError');
      if (performance.now() - then < 22) return undefined;
      then = performance.now();
      return yieldToPage();
    }
    function waveProgress(label: string, total: number) {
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
      let selectedBoard: EvaluationBoard | null = board;
      let tested = 0;
      let searchStats: SearchResult['searchStats'];
      let review: ReviewReport | null | undefined;
      let retainedReference: SearchResult['retainedReference'];
      let improved: SearchResult['improved'];
      let timed: SearchResult['timed'];
      if (search) {
        const source: SearchBoard = refining ? { ...board, searchMode: 'refine' }
          : { ...board, searchMode: economy ? 'economy' : timing ? 'timed' : undefined, searchReference: savedReference(board) };
        const found = await S.search(source, board.limits, board.limits.target / 100, checkpoint, async (count, stage, detail) => {
          task.signal.throwIfAborted();
          if (timing && detail) {
            showStatus((stage === '全胜阵换波决胜' ? stage + ' · ' : '') + '剩余 ' + detail.remaining + ' 秒 · 已迭代 ' + formatNumber(detail.rounds)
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
        }, task.signal, remoteSearch);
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
        if (lastReport) renderReport(lastReport);
        const resume = timed?.resumableWaves ? '已保存 ' + formatNumber(timed.resumableWaves) + ' 波复测进度，相同条件下再次搜索可续算。' : '';
        showStatus(selectedBoard ? '时间到，尚无阵容完成全部复测。已保留当前阵容，未产生新结果。' + resume
          : '时间到，未找到完成复测的合法阵容；当前棋盘不满足搜索约束，未作为结果返回。' + resume, !selectedBoard);
        return;
      }
      if (task.signal.aborted) return;
      if (!selectedBoard) throw Error('没有可评估的合法阵容。');
      review ??= await S.evaluateLayout(selectedBoard, waveProgress);
      if (task.signal.aborted) return;
      if (!review.stats) throw Error('没有普通波评估结果。');
      // Solver candidates preserve geometry, scenario and limits; only the layout changes.
      const state: Plan = { ...board, cells: { ...selectedBoard.cells } };
      setPlan(state);
      if (search && !refining && !economy) rememberResult(state);
      lastReport = {
        map: state.scenario.map, score: state.scenario.score, difficulty: 1.3,
        ...review, stats: review.stats, tested, searchStats, timed, budget: B.budget(state.cells, state.baseline),
        ground: S.routeMetrics(state),
      };
      renderBoard();
      save();
      renderReport(lastReport);
      showStatus(timed?.economy ? (timed.metTarget ? '已载入本次搜索找到的最低造价达标阵（非全局最优保证）。' : '未找到全部启用波型达标的阵容，已载入最佳复测候选。')
        : timed?.tieBreak?.batches ? '时间到，已载入换波决胜选出的正式全胜阵容。'
        : timed ? (timed.timedOut ? '时间到，已载入按目标排序的最佳复测阵容。' : '已检查预算内的起步阵并载入结果。')
        : refining ? (improved ? '已接受 ' + improved + ' 轮补强。' : '本轮未找到更稳的改法，已保留当前阵。')
        : retainedReference ? '同批波次复测后，保留' + retainedReference + '。'
        : search ? '已载入搜索得到的阵容。' : '评估完成。');
    } catch (error) {
      if (!task.signal.aborted) showStatus(error instanceof Error ? error.message : String(error), true);
    } finally {
      if (activeRun === task) {
        activeRun = null;
        setRunning(false);
      }
    }
  }

  return { run, stop, invalidate, getReport: () => lastReport };
}
