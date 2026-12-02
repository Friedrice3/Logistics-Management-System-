/**
 * 停靠點最佳排序。
 * - 點數少（預設 ≤ 12 個中途點）時用 Held-Karp 動態規劃，保證最短。
 * - 點數多時用「最近鄰 + 2-opt」啟發式，速度快且品質通常接近最佳。
 * 起點與終點固定，只重排中途停靠點。
 */
export function optimizeStopOrder(cost, { stopCount, objective = 'duration', exactMax = 12 } = {}) {
  const resolvedStopCount = Number.isInteger(stopCount) ? stopCount : cost.length - 2;
  if (resolvedStopCount <= 1) {
    return {
      order: Array.from({ length: resolvedStopCount }, (_, i) => i),
      strategy: 'no-op',
      cost: pathCost(cost, [
        0,
        ...Array.from({ length: resolvedStopCount }, (_, i) => i + 1),
        cost.length - 1,
      ]),
      exact: true,
    };
  }

  const startIndex = 0;
  const endIndex = cost.length - 1;
  // 只針對中途點求解；起點、終點固定。
  const nodes = Array.from({ length: resolvedStopCount }, (_, i) => i + 1);

  const exact = resolvedStopCount <= exactMax;
  const search = exact
    ? heldKarp(cost, nodes, startIndex, endIndex)
    : heuristic(cost, nodes, startIndex, endIndex);

  return {
    order: search.order,
    strategy: exact ? 'exact-dp' : 'nearest-neighbor+2opt',
    objective,
    cost: search.cost,
    exact,
    iterations: search.iterations ?? null,
  };
}

function pathCost(cost, path) {
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const leg = cost[path[i]]?.[path[i + 1]];
    if (!Number.isFinite(leg)) return Infinity;
    total += leg;
  }
  return total;
}

/** 精確解：Held-Karp（2^n * n^2）。 */
function heldKarp(cost, nodes, startIndex, endIndex) {
  const n = nodes.length;
  const full = (1 << n) - 1;
  const memo = new Map();

  const fromStart = (i) => cost[startIndex][nodes[i]];
  const toEnd = (i) => cost[nodes[i]][endIndex];

  const solve = (mask, last) => {
    const key = mask * n + last;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let best = Infinity;
    const remaining = mask & ~(1 << last);
    if (remaining === 0) {
      best = fromStart(last);
    } else {
      for (let prev = 0; prev < n; prev += 1) {
        if (!(remaining & (1 << prev))) continue;
        const step = cost[nodes[prev]][nodes[last]];
        if (!Number.isFinite(step)) continue;
        const sub = solve(remaining, prev);
        if (!Number.isFinite(sub)) continue;
        best = Math.min(best, sub + step);
      }
    }
    memo.set(key, best);
    return best;
  };

  let bestCost = Infinity;
  let bestLast = -1;
  for (let i = 0; i < n; i += 1) {
    const total = solve(full, i);
    const withEnd = Number.isFinite(toEnd(i)) ? total + toEnd(i) : Infinity;
    if (withEnd < bestCost) {
      bestCost = withEnd;
      bestLast = i;
    }
  }

  if (bestLast === -1) {
    return { order: nodes.map((idx) => idx - 1), cost: Infinity };
  }

  // 回溯重建順序
  const order = [];
  let mask = full;
  let last = bestLast;
  while (last !== -1) {
    order.unshift(nodes[last] - 1);
    const remaining = mask & ~(1 << last);
    if (remaining === 0) break;
    let nextLast = -1;
    let bestValue = Infinity;
    for (let prev = 0; prev < n; prev += 1) {
      if (!(remaining & (1 << prev))) continue;
      const step = cost[nodes[prev]][nodes[last]];
      const value = solve(remaining, prev) + step;
      if (value < bestValue) {
        bestValue = value;
        nextLast = prev;
      }
    }
    mask = remaining;
    last = nextLast;
  }

  return { order, cost: bestCost };
}

/** 啟發式：最近鄰建構 + 2-opt 改良。 */
function heuristic(cost, nodes, startIndex, endIndex) {
  // 以輸入順序作為基準，啟發式結果不應比原本更差。
  const baseline = twoOpt(cost, [startIndex, ...nodes, endIndex]);
  let best = {
    order: baseline.path.slice(1, -1).map((i) => i - 1),
    cost: baseline.cost,
    iterations: baseline.iterations,
  };

  // 以每個點作為首站都試一次，取最好的結果。
  for (const first of nodes) {
    const sequence = [first];
    const remaining = new Set(nodes.filter((n) => n !== first));
    while (remaining.size) {
      const current = sequence[sequence.length - 1];
      let nextNode = null;
      let nextCost = Infinity;
      for (const candidate of remaining) {
        const step = cost[current][candidate];
        if (Number.isFinite(step) && step < nextCost) {
          nextCost = step;
          nextNode = candidate;
        }
      }
      if (nextNode === null) break;
      sequence.push(nextNode);
      remaining.delete(nextNode);
    }
    // 若因無法連通而漏掉部分點，補回原順序，確保輸出包含所有停靠點。
    const missing = nodes.filter((n) => !sequence.includes(n));
    const improved = twoOpt(cost, [startIndex, ...sequence, ...missing, endIndex]);
    const path = improved.path.slice(1, -1).map((idx) => idx - 1);
    const total = improved.cost;
    if (!best || total < best.cost)
      best = { order: path, cost: total, iterations: improved.iterations };
  }

  return best ?? { order: nodes.map((idx) => idx - 1), cost: Infinity, iterations: 0 };
}

function twoOpt(cost, path) {
  let current = [...path];
  let currentCost = pathCost(cost, current);
  let improved = true;
  let iterations = 0;

  while (improved && iterations < 2000) {
    improved = false;
    for (let i = 1; i < current.length - 2; i += 1) {
      for (let j = i + 1; j < current.length - 1; j += 1) {
        const candidate = [
          ...current.slice(0, i),
          ...current.slice(i, j + 1).reverse(),
          ...current.slice(j + 1),
        ];
        const candidateCost = pathCost(cost, candidate);
        iterations += 1;
        if (candidateCost < currentCost - 1e-9) {
          current = candidate;
          currentCost = candidateCost;
          improved = true;
        }
      }
    }
  }

  return { path: current, cost: currentCost, iterations };
}
