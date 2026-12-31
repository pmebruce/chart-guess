(function (global) {
  const CONTEXT = 120;
  const REVEAL = 20;
  const WARMUP = 60;
  const CLASSES = ["up", "down", "flat"];

  function realizedVol(closes, end, lookback) {
    const rets = [];
    const start = Math.max(1, end - lookback + 1);
    for (let i = start; i <= end; i += 1) {
      if (closes[i - 1] > 0) rets.push(closes[i] / closes[i - 1] - 1);
    }
    if (rets.length < 10) return 0.02;
    const mean = rets.reduce(function (sum, value) { return sum + value; }, 0) / rets.length;
    const variance = rets.reduce(function (sum, value) {
      return sum + (value - mean) * (value - mean);
    }, 0) / (rets.length - 1);
    return Math.sqrt(Math.max(variance, 0));
  }

  function flatBand(closes, cutoff) {
    const vol = realizedVol(closes, cutoff, 60);
    const scaled = vol * Math.sqrt(REVEAL) * 0.55;
    return Math.min(0.08, Math.max(0.03, scaled));
  }

  function classifyMove(move, band) {
    if (move > band) return "up";
    if (move < -band) return "down";
    return "flat";
  }

  function windowBounds(length) {
    const minCut = CONTEXT + WARMUP;
    const maxCut = length - REVEAL - 1;
    return { minCut: minCut, maxCut: maxCut };
  }

  function classifyWindows(data) {
    const bounds = windowBounds(data.t.length);
    const buckets = { up: [], down: [], flat: [] };
    if (bounds.maxCut <= bounds.minCut) return buckets;
    for (let cutoff = bounds.minCut; cutoff <= bounds.maxCut; cutoff += 1) {
      const move = data.c[cutoff + REVEAL] / data.c[cutoff] - 1;
      const band = flatBand(data.c, cutoff);
      buckets[classifyMove(move, band)].push(cutoff);
    }
    return buckets;
  }

  function scoreChoice(choice, outcome, move) {
    let hit = false;
    let pnl = 0;
    if (choice === "buy") {
      hit = outcome === "up";
      pnl = move;
    } else if (choice === "sell") {
      hit = outcome === "down";
      pnl = -move;
    } else {
      hit = outcome === "flat";
      pnl = 0;
    }
    return { hit: hit, pnl: pnl };
  }

  function closeOnOrBefore(data, date) {
    let lo = 0;
    let hi = data.t.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (data.t[mid] <= date) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found >= 0 ? data.c[found] : null;
  }

  function benchmarkReturn(bench, startDate, endDate) {
    const start = closeOnOrBefore(bench, startDate);
    const end = closeOnOrBefore(bench, endDate);
    if (!start || !end) return null;
    return end / start - 1;
  }

  global.ChartGuessRules = {
    CONTEXT: CONTEXT,
    REVEAL: REVEAL,
    WARMUP: WARMUP,
    CLASSES: CLASSES,
    flatBand: flatBand,
    classifyMove: classifyMove,
    classifyWindows: classifyWindows,
    scoreChoice: scoreChoice,
    benchmarkReturn: benchmarkReturn,
  };
})(window);
