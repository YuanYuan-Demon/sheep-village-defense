/* Standalone seeded layout search for the offline planner and Node. */
(function (root) {
  'use strict';

  function seededRandom(seed) {
    let state = 2166136261;
    for (const character of String(seed)) {
      state = Math.imul(state ^ character.codePointAt(0), 16777619);
    }
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = Math.imul(state ^ (state >>> 15), state | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function readStock(stock) {
    const counts = new Map(stock instanceof Map ? stock : Object.entries(stock ?? {}));
    return Array.from(counts.values()).every(count => count === Infinity ||
      (Number.isInteger(count) && count >= 0)) ? counts : null;
  }

  function useStock(used, stock, key) {
    if (!stock.has(key)) return true;
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return count <= stock.get(key);
  }

  function getCost(placements, options, budget, towerStock, gemStock) {
    let cost = 0;
    const usedTowers = new Map();
    const usedGems = new Map();
    for (const { optionId } of placements) {
      const option = options.get(optionId);
      cost += option.cost;
      if (!Number.isFinite(cost) || cost > budget) return null;
      if (!useStock(usedTowers, towerStock, option.stockKey ?? option.id)) return null;
      if (option.gemKey != null && !useStock(usedGems, gemStock, option.gemKey)) return null;
    }
    return cost;
  }

  function compare(a, b) {
    return (b.evaluation.score - a.evaluation.score) || (a.cost - b.cost);
  }

  async function optimize({
    cells, options, locked = [], initial = [], budget = Infinity, towerStock = {}, gemStock = {},
    evaluate, seed = 1, iterations = 600, timeLimitMs = 2500, restarts = 3, shortlistSize = 5,
    signal, onProgress,
  }) {
    const now = () => globalThis.performance?.now() ?? Date.now();
    const started = now();
    const shortlist = [];
    const shortlistKeys = new Set();
    const cache = new Map();
    let attempted = 0;
    let evaluated = 0;
    const progress = () => ({
      iterations: attempted,
      totalIterations: iterations,
      evaluated,
      elapsedMs: now() - started,
      best: shortlist[0]?.value ?? null,
    });
    const finish = (status, reason) => ({
      ...progress(), status, reason, shortlist: shortlist.map(entry => entry.value),
    });
    const stopStatus = () => {
      if (signal?.aborted) return 'cancelled';
      if (now() - started >= timeLimitMs) return 'time-limit';
      return null;
    };
    const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

    const towerLimits = readStock(towerStock);
    const gemLimits = readStock(gemStock);
    if (!(typeof budget === 'number' && budget >= 0) || !towerLimits || !gemLimits ||
        !Number.isInteger(iterations) || iterations < 0 ||
        !(typeof timeLimitMs === 'number' && timeLimitMs >= 0) ||
        !Number.isInteger(restarts) || restarts < 1 ||
        !Number.isInteger(shortlistSize) || shortlistSize < 1) {
      return finish('invalid-constraints', 'invalid-limits');
    }
    if (typeof evaluate !== 'function') throw new TypeError('A layout evaluator is required');

    const byId = new Map();
    for (const option of options) {
      if (!option || typeof option.id !== 'string' || byId.has(option.id) ||
          !Number.isFinite(option.cost) || option.cost < 0) {
        return finish('invalid-constraints', 'invalid-options');
      }
      byId.set(option.id, option);
    }
    const fixedByIndex = new Map();
    for (const placement of locked) {
      if (!placement || !Number.isSafeInteger(placement.index) || placement.index < 0 ||
          fixedByIndex.has(placement.index) || !byId.has(placement.optionId)) {
        return finish('invalid-constraints', 'invalid-locked');
      }
      fixedByIndex.set(placement.index, { index: placement.index, optionId: placement.optionId });
    }
    const fixed = Array.from(fixedByIndex.values());
    const costOf = placements => getCost(placements, byId, budget, towerLimits, gemLimits);
    if (costOf(fixed) === null) return finish('invalid-constraints', 'locked-budget-or-stock');
    const open = Array.from(new Set(cells)).filter(index =>
      Number.isSafeInteger(index) && index >= 0 && !fixedByIndex.has(index));
    const openSet = new Set(open);
    const choices = Array.from(byId.keys()).filter(optionId =>
      costOf(fixed.concat({ optionId })) !== null);

    const random = seededRandom(seed);
    const pickIndex = length => Math.floor(random() * length);
    const pick = items => items[pickIndex(items.length)];

    function evaluateLayout(editable) {
      const placements = fixed.concat(editable).sort((a, b) => a.index - b.index);
      const cost = costOf(placements);
      if (cost === null) return null;
      const key = JSON.stringify(placements.map(({ index, optionId }) => [index, optionId]));
      if (cache.has(key)) return cache.get(key);
      const evaluation = evaluate(placements);
      evaluated++;
      const value = Number.isFinite(evaluation?.score) ? { placements, evaluation, cost } : null;
      if (cache.size === 2048) cache.delete(cache.keys().next().value);
      cache.set(key, value);
      if (value && !shortlistKeys.has(key)) {
        shortlist.push({ key, value });
        shortlistKeys.add(key);
        shortlist.sort((a, b) => compare(a.value, b.value));
        if (shortlist.length > shortlistSize) shortlistKeys.delete(shortlist.pop().key);
      }
      return value;
    }

    function readInitial() {
      const seen = new Set();
      const editable = [];
      for (const placement of initial) {
        if (!placement || seen.has(placement.index) || !byId.has(placement.optionId)) return [];
        const { index, optionId } = placement;
        seen.add(index);
        if (fixedByIndex.has(index)) {
          if (fixedByIndex.get(index).optionId !== optionId) return [];
        } else {
          if (!openSet.has(index)) return [];
          editable.push({ index, optionId });
        }
      }
      return editable;
    }

    function currentFrom(placements, value) {
      return { placements, value, occupied: new Set(placements.map(placement => placement.index)) };
    }

    function freeCell(current) {
      if (current.occupied.size >= open.length) return null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const index = pick(open);
        if (!current.occupied.has(index)) return index;
      }
      const start = pickIndex(open.length);
      for (let offset = 0; offset < open.length; offset++) {
        const index = open[(start + offset) % open.length];
        if (!current.occupied.has(index)) return index;
      }
      return null;
    }

    function mutate(current, preferAdd) {
      const placements = current.placements;
      const operation = placements.length === 0 || preferAdd ? 0 : random();
      if (operation < 0.32) {
        const index = freeCell(current);
        if (index === null || !choices.length) return null;
        return placements.concat({ index, optionId: pick(choices) });
      }
      const position = pickIndex(placements.length);
      const selected = placements[position];
      const next = placements.slice();
      if (operation < 0.55) {
        const optionId = pick(choices);
        if (optionId === selected.optionId) return null;
        next[position] = { index: selected.index, optionId };
      } else if (operation < 0.78) {
        const index = freeCell(current);
        if (index === null) return null;
        next[position] = { index, optionId: selected.optionId };
      } else if (operation < 0.90) {
        const other = pickIndex(placements.length);
        if (placements[other].optionId === selected.optionId) return null;
        next[position] = { index: selected.index, optionId: placements[other].optionId };
        next[other] = { index: placements[other].index, optionId: selected.optionId };
      } else {
        next.splice(position, 1);
      }
      return next;
    }

    let status = stopStatus();
    if (status) return finish(status);
    await yieldToBrowser();
    status = stopStatus();
    if (status) return finish(status);

    const baseline = currentFrom([], evaluateLayout([]));
    const initialEditable = readInitial();
    status = stopStatus();
    if (status) return finish(status);
    const startingValue = initialEditable.length ? evaluateLayout(initialEditable) : null;
    const startingLayout = startingValue && (!baseline.value || compare(startingValue, baseline.value) < 0)
      ? currentFrom(initialEditable, startingValue) : baseline;
    if (!open.length || !choices.length || !iterations) return finish(stopStatus() ?? 'completed');

    const runs = Math.min(restarts, iterations);
    let lastYield = now();
    for (let run = 0; run < runs; run++) {
      const runEnd = Math.floor((run + 1) * iterations / runs);
      const runSize = runEnd - attempted;
      const greedySteps = Math.min(80, Math.floor(runSize / 4));
      let current = run === 0 ? startingLayout : baseline;
      let greedyBest = current;
      let deltaScale = 0;
      for (let step = 0; step < runSize; step++) {
        status = stopStatus();
        if (status) return finish(status);
        attempted++;
        const greedy = step < greedySteps;
        const placements = mutate(current, greedy && step % 4 !== 3);
        const value = placements && evaluateLayout(placements);
        if (greedy) {
          if (value && (!greedyBest.value || compare(value, greedyBest.value) < 0)) {
            greedyBest = currentFrom(placements, value);
          }
          if (step % 4 === 3 || step + 1 === greedySteps) current = greedyBest;
        } else if (value) {
          const delta = current.value ? value.evaluation.score - current.value.evaluation.score : 0;
          if (delta !== 0) {
            deltaScale = deltaScale ? 0.85 * deltaScale + 0.15 * Math.abs(delta) : Math.abs(delta);
          }
          const fraction = (step - greedySteps) / Math.max(1, runSize - greedySteps - 1);
          const temperature = deltaScale * 0.02 ** fraction;
          if (delta >= 0 || (temperature > 0 && random() < Math.exp(delta / temperature))) {
            current = currentFrom(placements, value);
          }
        }
        if (attempted % 32 === 0 || now() - lastYield >= 12) {
          onProgress?.(progress());
          await yieldToBrowser();
          lastYield = now();
        }
      }
    }
    onProgress?.(progress());
    return finish(stopStatus() ?? 'completed');
  }

  const api = { optimize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LayoutOptimizer = api;
})(globalThis);
