(function () {
  const Rules = window.ChartGuessRules;
  const CONTEXT = Rules.CONTEXT;
  const REVEAL = Rules.REVEAL;
  const STORE_SETTINGS = "chartguess.settings.v1";
  const STORE_STATS = "chartguess.stats.v2";

  const defaultSettings = {
    market: "mix",
    volume: true,
    ma: false,
    osc: "none",
    colors: "tw",
  };
  const defaultStats = {
    rounds: 0,
    hits: 0,
    equity: 1,
    benchEquity: 1,
    streak: 0,
    bestStreak: 0,
  };

  const state = {
    settings: load(STORE_SETTINGS, defaultSettings),
    stats: load(STORE_STATS, defaultStats),
    index: null,
    cache: new Map(),
    windows: new Map(),
    classDeck: [],
    round: null,
    busy: false,
    priceChart: null,
    oscChart: null,
    candleSeries: null,
    volumeSeries: null,
    maSeries: [],
    oscSeries: [],
  };

  const els = {
    roundLabel: document.getElementById("roundLabel"),
    statRounds: document.getElementById("statRounds"),
    statHit: document.getElementById("statHit"),
    statPnl: document.getElementById("statPnl"),
    statExcess: document.getElementById("statExcess"),
    statStreak: document.getElementById("statStreak"),
    marketHint: document.getElementById("marketHint"),
    stockTitle: document.getElementById("stockTitle"),
    rangeHint: document.getElementById("rangeHint"),
    priceChart: document.getElementById("priceChart"),
    oscChart: document.getElementById("oscChart"),
    chartStatus: document.getElementById("chartStatus"),
    ohlcBar: document.getElementById("ohlcBar"),
    ohlcText: document.getElementById("ohlcText"),
    resultPanel: document.getElementById("resultPanel"),
    resultKicker: document.getElementById("resultKicker"),
    resultTitle: document.getElementById("resultTitle"),
    resultBody: document.getElementById("resultBody"),
    resultExplain: document.getElementById("resultExplain"),
    guessActions: document.getElementById("guessActions"),
    nextActions: document.getElementById("nextActions"),
    btnBuy: document.getElementById("btnBuy"),
    btnSell: document.getElementById("btnSell"),
    btnWatch: document.getElementById("btnWatch"),
    btnNext: document.getElementById("btnNext"),
    settingsBtn: document.getElementById("settingsBtn"),
    helpBtn: document.getElementById("helpBtn"),
    settingsSheet: document.getElementById("settingsSheet"),
    helpSheet: document.getElementById("helpSheet"),
    closeSettings: document.getElementById("closeSettings"),
    closeHelp: document.getElementById("closeHelp"),
    setMarket: document.getElementById("setMarket"),
    setVolume: document.getElementById("setVolume"),
    setMA: document.getElementById("setMA"),
    setOsc: document.getElementById("setOsc"),
    setColors: document.getElementById("setColors"),
    resetStats: document.getElementById("resetStats"),
  };

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return { ...fallback };
      return { ...fallback, ...JSON.parse(raw) };
    } catch (err) {
      return { ...fallback };
    }
  }

  function save(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function pct(value) {
    const n = value * 100;
    const sign = n > 0 ? "+" : "";
    return sign + n.toFixed(1) + "%";
  }

  function fmtPrice(value) {
    if (value >= 100) return value.toFixed(2);
    if (value >= 1) return value.toFixed(2);
    return value.toFixed(3);
  }

  function colors() {
    if (state.settings.colors === "us") {
      return { up: "#2faf6a", down: "#e24b4b" };
    }
    return { up: "#e24b4b", down: "#2faf6a" };
  }

  function setStatus(text, show) {
    els.chartStatus.textContent = text || "";
    els.chartStatus.classList.toggle("hidden", !show);
  }

  function excessReturn() {
    return (state.stats.equity - 1) - (state.stats.benchEquity - 1);
  }

  function renderStats() {
    const s = state.stats;
    els.statRounds.textContent = String(s.rounds);
    els.statHit.textContent = s.rounds ? Math.round((s.hits / s.rounds) * 100) + "%" : "—";
    els.statPnl.textContent = pct(s.equity - 1);
    els.statExcess.textContent = s.rounds ? pct(excessReturn()) : "—";
    els.statStreak.textContent = String(s.streak);
  }

  function applySettingsToForm() {
    els.setMarket.value = state.settings.market;
    els.setVolume.checked = !!state.settings.volume;
    els.setMA.checked = !!state.settings.ma;
    els.setOsc.value = state.settings.osc;
    els.setColors.value = state.settings.colors;
    document.body.classList.toggle("colors-us", state.settings.colors === "us");
  }

  async function gunzipJson(buffer) {
    if (typeof DecompressionStream === "function") {
      const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    throw new Error("此瀏覽器無法解壓縮資料");
  }

  async function loadIndex() {
    const res = await fetch("./data/index.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("讀不到股票清單");
    state.index = await res.json();
  }

  async function loadStock(meta) {
    if (state.cache.has(meta.id)) return state.cache.get(meta.id);
    const res = await fetch("./data/" + meta.file);
    if (!res.ok) throw new Error("讀不到 " + meta.id + " 的資料");
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const gzipped = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    const data = gzipped ? await gunzipJson(buf) : JSON.parse(new TextDecoder().decode(bytes));
    state.cache.set(meta.id, data);
    return data;
  }

  function stockMeta(id) {
    return ((state.index && state.index.stocks) || []).find(function (row) { return row.id === id; });
  }

  function pool() {
    const stocks = ((state.index && state.index.stocks) || []).filter(function (row) {
      return !row.benchmarkOnly;
    });
    if (state.settings.market === "TW" || state.settings.market === "US") {
      return stocks.filter(function (s) { return s.market === state.settings.market; });
    }
    return stocks.slice();
  }

  function shuffle(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  async function windowsFor(data) {
    if (state.windows.has(data.id)) return state.windows.get(data.id);
    const buckets = Rules.classifyWindows(data);
    state.windows.set(data.id, buckets);
    return buckets;
  }

  function nextClass() {
    if (!state.classDeck.length) state.classDeck = shuffle(Rules.CLASSES);
    return state.classDeck.pop();
  }

  async function pickBalancedRound() {
    const choices = pool();
    if (!choices.length) throw new Error("這個市場目前沒有資料");
    const target = nextClass();
    const order = shuffle(choices);
    for (let i = 0; i < order.length; i += 1) {
      const meta = order[i];
      const data = await loadStock(meta);
      const buckets = await windowsFor(data);
      const cuts = buckets[target] || [];
      if (!cuts.length) continue;
      const cutoff = cuts[Math.floor(Math.random() * cuts.length)];
      return {
        meta: meta,
        data: data,
        cutoff: cutoff,
        start: cutoff - CONTEXT + 1,
        end: cutoff + REVEAL,
        target: target,
      };
    }
    throw new Error("抽不到符合條件的題目");
  }

  function barAt(data, i) {
    return {
      time: data.t[i],
      open: data.o[i],
      high: data.h[i],
      low: data.l[i],
      close: data.c[i],
      volume: data.v[i],
    };
  }

  function destroyCharts() {
    if (state.priceChart) {
      state.priceChart.remove();
      state.priceChart = null;
    }
    if (state.oscChart) {
      state.oscChart.remove();
      state.oscChart = null;
    }
    state.candleSeries = null;
    state.volumeSeries = null;
    state.maSeries = [];
    state.oscSeries = [];
  }

  function chartOptions(el, hideTime) {
    return {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { color: "#0c1116" },
        textColor: "#9aabba",
        fontFamily: '"PingFang TC", "Noto Sans TC", sans-serif',
      },
      grid: {
        vertLines: { color: "#1b2630" },
        horzLines: { color: "#1b2630" },
      },
      rightPriceScale: { borderColor: "#2a3846" },
      timeScale: {
        borderColor: "#2a3846",
        timeVisible: false,
        secondsVisible: false,
        tickMarkFormatter: hideTime ? function () { return ""; } : undefined,
      },
      localization: hideTime
        ? { timeFormatter: function () { return ""; } }
        : undefined,
      crosshair: { mode: 0 },
      handleScroll: { vertTouchDrag: false },
    };
  }

  function ensureCharts(hideTime) {
    destroyCharts();
    const pal = colors();
    state.priceChart = LightweightCharts.createChart(els.priceChart, chartOptions(els.priceChart, hideTime));
    state.candleSeries = state.priceChart.addCandlestickSeries({
      upColor: pal.up,
      downColor: pal.down,
      borderUpColor: pal.up,
      borderDownColor: pal.down,
      wickUpColor: pal.up,
      wickDownColor: pal.down,
    });
    if (state.settings.volume) {
      state.volumeSeries = state.priceChart.addHistogramSeries({
        priceFormat: { type: "volume" },
        priceScaleId: "vol",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      state.priceChart.priceScale("vol").applyOptions({
        scaleMargins: { top: 0.78, bottom: 0 },
      });
    }
    if (state.settings.ma) {
      const maColors = ["#f0c14b", "#7eb6ff", "#c792ea"];
      state.maSeries = maColors.map(function (color) {
        return state.priceChart.addLineSeries({
          color: color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
      });
    }
    const showOsc = state.settings.osc === "kd" || state.settings.osc === "rsi";
    els.oscChart.classList.toggle("hidden", !showOsc);
    if (showOsc) {
      state.oscChart = LightweightCharts.createChart(els.oscChart, chartOptions(els.oscChart, hideTime));
      if (state.settings.osc === "rsi") {
        state.oscSeries = [
          state.oscChart.addLineSeries({ color: "#7eb6ff", lineWidth: 2, priceLineVisible: false }),
        ];
      } else {
        state.oscSeries = [
          state.oscChart.addLineSeries({ color: "#f0c14b", lineWidth: 2, priceLineVisible: false }),
          state.oscChart.addLineSeries({ color: "#7eb6ff", lineWidth: 2, priceLineVisible: false }),
        ];
      }
    }
    state.priceChart.subscribeCrosshairMove(onCrosshair);
  }

  function onCrosshair(param) {
    if (!state.round || !param || !param.time || !state.candleSeries) {
      els.ohlcBar.hidden = true;
      return;
    }
    const candle = param.seriesData.get(state.candleSeries);
    if (!candle) {
      els.ohlcBar.hidden = true;
      return;
    }
    const dateText = state.round.revealed ? param.time + "  " : "";
    els.ohlcText.textContent =
      dateText +
      "開 " + fmtPrice(candle.open) +
      "  高 " + fmtPrice(candle.high) +
      "  低 " + fmtPrice(candle.low) +
      "  收 " + fmtPrice(candle.close);
    els.ohlcBar.hidden = false;
  }

  function linePoints(times, values, from, to) {
    const out = [];
    for (let i = from; i <= to; i += 1) {
      if (values[i] == null) continue;
      out.push({ time: times[i], value: values[i] });
    }
    return out;
  }

  function paintRange(toIndex) {
    const round = state.round;
    const data = round.data;
    const from = round.start;
    const candles = [];
    const vols = [];
    const pal = colors();
    for (let i = from; i <= toIndex; i += 1) {
      const bar = barAt(data, i);
      candles.push({
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      });
      vols.push({
        time: bar.time,
        value: bar.volume,
        color: bar.close >= bar.open ? pal.up : pal.down,
      });
    }
    state.candleSeries.setData(candles);
    if (state.volumeSeries) state.volumeSeries.setData(vols);
    if (state.settings.ma) {
      const closes = data.c;
      const periods = [5, 20, 60];
      periods.forEach(function (period, idx) {
        const series = ChartGuessIndicators.sma(closes, period);
        state.maSeries[idx].setData(linePoints(data.t, series, from, toIndex));
      });
    }
    if (state.oscChart && state.settings.osc === "rsi") {
      const series = ChartGuessIndicators.rsi(data.c, 14);
      state.oscSeries[0].setData(linePoints(data.t, series, from, toIndex));
    }
    if (state.oscChart && state.settings.osc === "kd") {
      const series = ChartGuessIndicators.kd(data.h, data.l, data.c, 9);
      state.oscSeries[0].setData(linePoints(data.t, series.k, from, toIndex));
      state.oscSeries[1].setData(linePoints(data.t, series.d, from, toIndex));
    }
    state.priceChart.timeScale().fitContent();
    if (state.oscChart) state.oscChart.timeScale().fitContent();
  }

  function resizeCharts() {
    if (state.priceChart) {
      state.priceChart.applyOptions({
        width: els.priceChart.clientWidth || 320,
        height: Math.max(els.priceChart.clientHeight, 240),
      });
    }
    if (state.oscChart) {
      state.oscChart.applyOptions({
        width: els.oscChart.clientWidth || 320,
        height: Math.max(els.oscChart.clientHeight, 92),
      });
    }
  }

  function setGuessEnabled(on) {
    els.btnBuy.disabled = !on;
    els.btnSell.disabled = !on;
    els.btnWatch.disabled = !on;
  }

  function outcomeLabel(outcome) {
    if (outcome === "up") return "上漲";
    if (outcome === "down") return "下跌";
    return "盤整";
  }

  async function startRound() {
    if (state.busy) return;
    state.busy = true;
    setGuessEnabled(false);
    document.body.classList.remove("revealed");
    els.resultPanel.classList.add("hidden");
    els.nextActions.classList.add("hidden");
    els.guessActions.classList.remove("hidden");
    els.ohlcBar.hidden = true;
    setStatus("抽出一題…", true);
    try {
      const picked = await pickBalancedRound();
      state.round = {
        meta: picked.meta,
        data: picked.data,
        cutoff: picked.cutoff,
        start: picked.start,
        end: picked.end,
        revealed: false,
        choice: null,
      };
      els.roundLabel.textContent = "第 " + (state.stats.rounds + 1) + " 題";
      els.marketHint.textContent = "歷史日K · 名稱與日期先藏起來";
      els.stockTitle.textContent = "這檔股票接下來會怎麼走？";
      els.rangeHint.textContent = "前面大約 120 根日K。選買進、賣出／放空，或觀望。";
      ensureCharts(true);
      paintRange(picked.cutoff);
      setStatus("", false);
      setGuessEnabled(true);
    } catch (err) {
      setStatus(err.message || "出題失敗", true);
    } finally {
      state.busy = false;
      resizeCharts();
    }
  }

  function actionLabel(choice) {
    if (choice === "buy") return "買進";
    if (choice === "sell") return "賣出／放空";
    return "觀望";
  }

  function explain(choice, move, band, outcome, hit) {
    const base =
      "揭曉的這 " + REVEAL + " 個交易日，收盤價變動 " + pct(move) +
      "。這題的盤整門檻是 ±" + (band * 100).toFixed(1) +
      "% ，所以結果算「" + outcomeLabel(outcome) + "」。這只是這一段歷史剛好這樣走，不能拿來推論下一次。";
    if (choice === "watch") {
      return base + " 觀望不算進出場，假設報酬是 0%。只有盤整時，觀望才算命中。";
    }
    if (hit) {
      return base + " 你選的「" + actionLabel(choice) + "」和這段明顯方向一致。單題命中不代表方法有效。";
    }
    return base + " 你選的「" + actionLabel(choice) + "」沒有對上這段結果。盤整時買進或賣出都不算命中。";
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function benchmarkFor(data, startDate, endDate) {
    const benchId = ((state.index && state.index.benchmarks) || {})[data.market];
    if (!benchId) return null;
    const meta = stockMeta(benchId);
    if (!meta) return null;
    const bench = await loadStock(meta);
    const ret = Rules.benchmarkReturn(bench, startDate, endDate);
    if (ret == null) return null;
    return { id: benchId, name: bench.name, ret: ret };
  }

  async function reveal(choice) {
    if (!state.round || state.round.revealed || state.busy) return;
    state.busy = true;
    setGuessEnabled(false);
    state.round.choice = choice;
    setStatus("揭曉後面 " + REVEAL + " 根K線…", true);
    for (let i = state.round.cutoff + 1; i <= state.round.end; i += 1) {
      paintRange(i);
      await sleep(70);
    }
    state.round.revealed = true;
    const data = state.round.data;
    const cut = state.round.cutoff;
    const last = state.round.end;
    const move = data.c[last] / data.c[cut] - 1;
    const band = Rules.flatBand(data.c, cut);
    const outcome = Rules.classifyMove(move, band);
    const scored = Rules.scoreChoice(choice, outcome, move);
    const bench = await benchmarkFor(data, data.t[cut], data.t[last]);
    const excess = bench ? scored.pnl - bench.ret : null;

    state.stats.rounds += 1;
    if (scored.hit) {
      state.stats.hits += 1;
      state.stats.streak += 1;
      state.stats.bestStreak = Math.max(state.stats.bestStreak, state.stats.streak);
    } else {
      state.stats.streak = 0;
    }
    state.stats.equity *= 1 + scored.pnl;
    if (bench) state.stats.benchEquity *= 1 + bench.ret;
    save(STORE_STATS, state.stats);
    renderStats();

    ensureCharts(false);
    paintRange(last);
    setStatus("", false);

    const marketName = data.market === "TW" ? "台股" : "美股";
    els.marketHint.textContent = marketName + " · " + data.id;
    els.stockTitle.textContent = data.name + "（" + data.id + "）";
    els.rangeHint.textContent =
      "題目區間 " + data.t[state.round.start] + " ～ " + data.t[cut] +
      "　揭曉 " + data.t[cut + 1] + " ～ " + data.t[last];
    els.resultKicker.textContent = (scored.hit ? "命中" : "未命中") + " · " + outcomeLabel(outcome);
    els.resultTitle.textContent = actionLabel(choice) + " · 假設報酬 " + pct(scored.pnl);
    let body =
      "從 " + data.t[cut] + " 收盤 " + fmtPrice(data.c[cut]) +
      " 到 " + data.t[last] + " 收盤 " + fmtPrice(data.c[last]) +
      "，這段漲跌 " + pct(move) + "。";
    if (bench) {
      body += " 同期" + bench.name + " " + pct(bench.ret) +
        "，你的超額報酬 " + pct(excess) + "。";
    }
    els.resultBody.textContent = body;
    els.resultExplain.textContent = explain(choice, move, band, outcome, scored.hit);
    document.body.classList.add("revealed");
    els.resultPanel.classList.remove("hidden");
    els.guessActions.classList.add("hidden");
    els.nextActions.classList.remove("hidden");
    state.busy = false;
    resizeCharts();
  }

  function openSheet(el) { el.classList.remove("hidden"); }
  function closeSheet(el) { el.classList.add("hidden"); }

  function bind() {
    els.btnBuy.addEventListener("click", function () { reveal("buy"); });
    els.btnSell.addEventListener("click", function () { reveal("sell"); });
    els.btnWatch.addEventListener("click", function () { reveal("watch"); });
    els.btnNext.addEventListener("click", function () { startRound(); });
    els.settingsBtn.addEventListener("click", function () { openSheet(els.settingsSheet); });
    els.helpBtn.addEventListener("click", function () { openSheet(els.helpSheet); });
    els.closeSettings.addEventListener("click", function () { closeSheet(els.settingsSheet); });
    els.closeHelp.addEventListener("click", function () { closeSheet(els.helpSheet); });
    els.settingsSheet.addEventListener("click", function (ev) {
      if (ev.target === els.settingsSheet) closeSheet(els.settingsSheet);
    });
    els.helpSheet.addEventListener("click", function (ev) {
      if (ev.target === els.helpSheet) closeSheet(els.helpSheet);
    });
    function onSettingChange() {
      state.settings = {
        market: els.setMarket.value,
        volume: els.setVolume.checked,
        ma: els.setMA.checked,
        osc: els.setOsc.value,
        colors: els.setColors.value,
      };
      save(STORE_SETTINGS, state.settings);
      applySettingsToForm();
      if (state.round && !state.round.revealed) {
        ensureCharts(true);
        paintRange(state.round.cutoff);
        resizeCharts();
      } else if (state.round && state.round.revealed) {
        ensureCharts(false);
        paintRange(state.round.end);
        resizeCharts();
      }
    }
    ["change"].forEach(function (evt) {
      els.setMarket.addEventListener(evt, onSettingChange);
      els.setVolume.addEventListener(evt, onSettingChange);
      els.setMA.addEventListener(evt, onSettingChange);
      els.setOsc.addEventListener(evt, onSettingChange);
      els.setColors.addEventListener(evt, onSettingChange);
    });
    els.resetStats.addEventListener("click", function () {
      state.stats = { ...defaultStats };
      save(STORE_STATS, state.stats);
      renderStats();
    });
    window.addEventListener("resize", resizeCharts);
    window.addEventListener("orientationchange", function () {
      setTimeout(resizeCharts, 250);
    });
  }

  async function sampleOutcomes(count) {
    const tally = { up: 0, down: 0, flat: 0, buyHits: 0 };
    for (let i = 0; i < count; i += 1) {
      const picked = await pickBalancedRound();
      const data = picked.data;
      const move = data.c[picked.end] / data.c[picked.cutoff] - 1;
      const band = Rules.flatBand(data.c, picked.cutoff);
      const outcome = Rules.classifyMove(move, band);
      tally[outcome] += 1;
      if (Rules.scoreChoice("buy", outcome, move).hit) tally.buyHits += 1;
    }
    tally.buyHitRate = tally.buyHits / count;
    return tally;
  }

  async function boot() {
    localStorage.removeItem("chartguess.stats.v1");
    applySettingsToForm();
    renderStats();
    bind();
    setStatus("載入歷史資料中…", true);
    try {
      await loadIndex();
      window.ChartGuessDebug = { sampleOutcomes: sampleOutcomes };
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("./sw.js").catch(function () {});
      }
      await startRound();
    } catch (err) {
      setStatus(err.message || "載入失敗", true);
    }
  }

  boot();
})();
