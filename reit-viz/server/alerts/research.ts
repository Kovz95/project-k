// Research runs (docs/mcp-tools-sweep-plan.md §4, the Research runner): a Research page's own per-name engine,
// run in this worker as its nightly screen runs it (./adapters.ts), answering the page's result rows and not
// hits. It goes through a try (./tryRun.ts): one at a time, never beside a nightly run, nothing stored.
//
// A run's spec is built from the page's own defaults (e.g. client/src/lib/maCrossDefaults.ts) by whoever asks;
// here it is only completed with what needs this thread (the date axis, the date range of a preset) and run.
// Rows are slimmed as the page slims them before keeping a run (lib/runResultsState slimOptimizerRows): no
// per-signal profiles, no price context, the best configurations only.
import { boundedMap } from "./runBudget";

export type ResearchRun = (spec: any) => Promise<unknown>;

/** As ./adapters.ts: a few names at a time, each sweep on this thread. */
const SWEEP_LANES = 3;

/** The statistics of a side that a reader is given, each a fraction a horizon (lib/forwardReturns SignalSummary). */
const SIDE_STATS = ["hitRate", "avgReturn", "medianReturn", "winRate", "avgPeak", "avgTrough"] as const;
const six = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);

/** A name's configurations, best first. The sweeps pick a name's best configuration with a reduce that keeps the
 *  LAST of equal scores (scores tie at the top of the scale), and read "now" on that one: so equal scores are
 *  ordered last first, and a best the sweep names (`bestLabel`) leads its equals. */
function ranked(configs: any[], bestLabel?: string | null): any[] {
  const out = configs.map((c, i) => ({ c, i })).sort((a, b) => (b.c?.bestScore ?? 0) - (a.c?.bestScore ?? 0) || b.i - a.i).map((x) => x.c);
  const at = bestLabel ? out.findIndex((c) => c.configLabel === bestLabel) : -1;
  if (at > 0 && out[at].bestScore === out[0].bestScore) out.unshift(...out.splice(at, 1));
  return out;
}

/** One side of a configuration (a golden cross, a death cross…), without its per-signal profiles. */
const sideOf = (cat: any) => ({
  side: cat.category, label: cat.label, signals: cat.summary?.count ?? 0, score: cat.composite?.score ?? 0,
  bestHorizon: cat.composite?.bestHorizon ?? null,
  summary: { count: cat.summary?.count ?? 0, ...Object.fromEntries(SIDE_STATS.map((k) => [k, Object.fromEntries(Object.entries(cat.summary?.[k] ?? {}).map(([h, v]) => [h, six(v)]))])) },
});

// ── MA Crossover optimizer (/ma-crossover), Optimize: lib/maCrossEngine runMaCrossItem + lib/maSweep
// runMaSweep, the page's own per-name run and sweep. spec: { list: metas, settings: MaCrossRunSettings without
// dateRange / inputSelection, datePreset, top }.
const maCross: ResearchRun = async (spec) => {
  const [eng, { runMaSweep }, ds, fr, input, D] = await Promise.all([
    import("@/lib/maCrossEngine"), import("@/lib/maSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"), import("@/lib/maCrossDefaults"),
  ]);
  const dates = await ds.getDates();
  // `metric`: the page's Input Series on a workbook metric (signals on the metric, what followed on the price).
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket › combined (the names as one index); a pair comes as its row (pairA, pairB).
    const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => runMaSweep(p) });
    // Too little history (under a year of bars) or no prices: said, not dropped. On a metric, the name may not carry it.
    if (!slot) return { ticker: meta.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    const configs = [...(slot.configs as any[])].sort((a, b) => (b?.bestScore ?? 0) - (a?.bestScore ?? 0));
    return {
      ticker: slot.ticker, swept: configs.length, bestCategory: slot.bestCategory, bestScore: slot.bestScore,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      // On the relative basis: whether the name had a peer group to be read against (without one its returns are its own).
      ...(settings.returnBasis === "relative" ? { peers: ((slot.priceContext?.benchmarkPrices ?? []) as number[]).some((v) => Number.isFinite(v)) } : {}),
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.config, best: c.bestCategory, score: c.bestScore,
        // Which way a side reads is the page's own list of its short sides: a short side's target is a fall.
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: D.MA_BEAR_CATEGORIES.includes(k.category) ? "sell" : "buy" })),
        now: slot.currentSignalByConfig?.[c.configLabel] ?? null, nowDetail: slot.currentDetailByConfig?.[c.configLabel] ?? null,
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── RSI Regime optimizer (/rsi-regime-optimizer), Optimize: lib/rsiRegimeEngine runRsiRegimeItem +
// lib/rsiRegimeSweep runRsiRegimeSweep, the page's own per-name run and sweep (RSI 7, 14, 21 against oversold 20–35
// and overbought 65–80). spec: { list: metas, settings: RsiRunSettings without dateRange / inputSelection,
// datePreset, top }. The page reads "now" for the name's best configuration only, so the row carries it once.
const rsiRegime: ResearchRun = async (spec) => {
  const [eng, sw, ds, fr, input] = await Promise.all([
    import("@/lib/rsiRegimeEngine"), import("@/lib/rsiRegimeSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"),
  ]);
  const dates = await ds.getDates();
  // `metric`: the page's Input Series on a workbook metric (the RSI on the metric, what followed on the price).
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const directionOf = (cat: string) => (sw.RSI_CATEGORIES as Record<string, { direction: string }>)[cat]?.direction ?? null;
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket › combined (the names as one index); a pair comes as its row (pairA, pairB).
    const r = await eng.runRsiRegimeItem(meta, settings, null, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => sw.runRsiRegimeSweep(p) });
    const slot = r?.slot;
    // Too little history or no prices: said, not dropped. On a metric, the name may not carry it.
    if (!slot) return { ticker: meta.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    const configs = ranked(slot.configs as any[]);
    return {
      ticker: slot.ticker, swept: configs.length, bestCategory: slot.bestCategory, bestScore: slot.bestScore,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      now: { config: configs[0]?.configLabel ?? null, signal: slot.currentSignal ?? null, rsi: six(slot.currentRSI) },
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.config, best: c.bestCategory, score: c.bestScore,
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: directionOf(k.category) })),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Oscillators optimizer (/oscillators), Optimize: the Stochastic's sweep (lib/oscillatorsRun runStochSweep, moved
// out of the page's component) or the EWO's (lib/workerPool's kernels, handed the task the page hands its worker),
// on the page's own per-name fetch (lib/oscillatorsEngine fetchOscTickerData). spec: { family: "stoch" | "ewo",
// list: metas, settings: OscRunSettings, datePreset, top }. The page reads "now" on the name's best configuration.
const oscillators: ResearchRun = async (spec) => {
  const [evl, run, pool, ds, fr, basketOhlc, signal] = await Promise.all([
    import("@/lib/oscillatorsEvaluate"), import("@/lib/oscillatorsRun"), import("@/lib/workerPool"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
    import("@/lib/basketOhlc"), import("@/lib/signalSeries"),
  ]);
  const allDates = await ds.getDates();
  const dateRange = fr.createDateRangeFromPreset(spec.datePreset);
  const s = spec.settings;
  // `metric`: the page's Input Series on a workbook metric (the oscillator on the metric, its high and low the
  // metric too; what followed on the price). The page loads it for a list of names in one request.
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  if (metric && (spec.list as any[]).length > 1) await signal.primeSignalMetric((spec.list as any[]).map((m) => m.ticker), metric);
  // `combinedBasket`: the page's Basket › combined, its bars as the page shapes them (pages/Oscillators.tsx runOne).
  const basket = spec.combinedBasket ?? null;
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  // The EWO's kernels hold a name's whole grid while they run (about 22,000 configurations): one name at a time.
  const lanes = spec.family === "ewo" ? 1 : SWEEP_LANES;
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const none = { ticker: meta.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    // A pair comes as its row (pairA, pairB): the page's own spelling for one is "__PAIR__:A:B", under the pair's label.
    // The page's own load (its fetchTickerData): on hourly bars (`settings.hourly`, the page's hourlyRun) a name's
    // 60-minute bars.
    const priceData = basket
      ? await basketOhlc.getBasketOhlc(basket, dateRange).then((d: any) => (d ? { closes: d.closes, highs: d.highs, lows: d.lows, volumes: d.volumes, priceDates: d.priceDates, globalIndices: [] } : null))
      : await evl.oscFetchTickerData(meta.pairA && meta.pairB ? `__PAIR__:${meta.pairA}:${meta.pairB}` : meta.ticker, allDates, { hourlyRun: s.hourly === true, pairTickerA: "", pairTickerB: "", dateRange, runMetric: metric });
    // Under a year of bars (a basket's index can be that short) is skipped by the sweep itself, as on the page.
    if (!priceData) return none;
    let found: { configs: any[]; swept: number; dates: string[]; now: Record<string, unknown> };
    if (spec.family === "ewo") {
      // The page's daily branch skips a name under a year of bars before its worker sees it.
      if (run.ewoIsDaily(s) && priceData.closes.length < 252) return none;
      const task = run.ewoTaskOf(meta.ticker, meta.name, priceData, s, run.EWO_GRID);
      const r = task.type === "coarse" ? await pool.runEwoCoarseScan(task as any, () => false) : await pool.runEwoDailyScan(task as any, () => false);
      if (!r) return none;
      // Weekly and monthly bars are the kernel's own; W/D and M/D stay on the daily ones (as the page's price context).
      const coarse = task.type === "coarse" && (task as any).variant === "period";
      found = { configs: r.configs, swept: r.configsTested ?? r.configs.length, dates: coarse ? r.weekly.dates : priceData.priceDates,
        now: { config: r.bestConfigLabel ?? null, signal: r.currentSignal ?? null, value: six(r.currentValue), valuePct: six(r.currentValuePct) } };
    } else {
      const r = run.runStochSweep(priceData, s, run.STOCH_GRID);
      if (!r) return none;
      found = { configs: r.configs, swept: r.configs.length, dates: r.weeklyObj ? r.weeklyObj.dates : priceData.priceDates,
        now: { config: r.bestCfg.configLabel ?? null, signal: r.currentSignal, value: six(r.currentValue) } };
    }
    const configs = ranked(found.configs, found.now.config as string | null);
    return {
      ticker: meta.ticker, swept: found.swept, bestScore: configs[0]?.bestScore ?? null,
      bars: found.dates.length, from: found.dates[0] ?? null, to: found.dates.at(-1) ?? null, now: found.now,
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, best: c.bestCategory, score: c.bestScore,
        // A side is the buy signals or the sell signals: its category says which.
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: k.category })),
      })),
    };
  }, { concurrency: lanes });
  return { rows, asked: (spec.list as any[]).length };
};

// ── ROC optimizer (/roc-optimizer), Optimize: lib/rocEngine runRocItem + lib/rocSweep runRocSweep, the page's own
// per-name run and sweep (one signal type a run: periods 5 to 200, with thresholds, fast/slow pairs or slope
// look-backs; a configuration with under three signals is left out). spec: { list: metas, settings: RocOptimizeSettings without dateRange / inputSelection, datePreset,
// top }. The page reads "now" on the name's best configuration: its reading, and the ROC of that period.
const roc: ResearchRun = async (spec) => {
  const [eng, sw, meta, ds, fr, input] = await Promise.all([
    import("@/lib/rocEngine"), import("@/lib/rocSweep"), import("@/lib/rocSignalDetect"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"),
  ]);
  const dates = await ds.getDates();
  // `metric`: the page's Input Series on a workbook metric (the ROC of the metric, what followed on the price).
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const directionOf = (cat: string) => (meta.SIGNAL_META as Record<string, { direction?: string }>)[cat]?.direction ?? null;
  const rows = await boundedMap(spec.list as any[], async (m) => {
    // `combinedBasket`: the page's Basket › combined (the names as one index); a pair comes as its row (pairA, pairB).
    const slot = await eng.runRocItem(m, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => sw.runRocSweep(p) });
    // Too little history or no prices: said, not dropped. On a metric, the name may not carry it.
    if (!slot) return { ticker: m.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    const configs = ranked(slot.configs as any[]);
    const best = configs[0]?.config ?? {};
    return {
      ticker: slot.ticker, swept: configs.length, bestCategory: slot.bestCategory, bestScore: slot.bestScore,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      ...(settings.returnBasis === "relative" ? { peers: ((slot.priceContext?.benchmarkPrices ?? []) as number[]).some((v) => Number.isFinite(v)) } : {}),
      now: {
        config: configs[0]?.configLabel ?? null, signal: slot.currentSignal ?? null, roc: six(slot.currentROCByPeriod?.[best.period]),
        ...(best.slowPeriod ? { slowRoc: six(slot.currentSlowROCByPeriod?.[best.slowPeriod]) } : {}),
      },
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.config, best: c.bestCategory, score: c.bestScore,
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: directionOf(k.category) })),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── ROC optimizer's Grid Search (/roc-optimizer, its Grid Search button): lib/rocEngine runRocGridItem + lib/rocSweep
// runRocGridSweep, the page's own per-name run and sweep, every signal type at once over the configurations of a grid
// size (lib/rocDefaults rocGridConfigs). spec: research-roc's, with `gridSize`. Each side is what the page's grid table
// shows of it (Long and Short: signals, score, reached the target at 1M, 3M and 6M, the average return and the
// profit factor at 3M), and the date of its last signal.
const rocGrid: ResearchRun = async (spec) => {
  const [eng, sw, D, ds, fr, input] = await Promise.all([
    import("@/lib/rocEngine"), import("@/lib/rocSweep"), import("@/lib/rocDefaults"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"),
  ]);
  const dates = await ds.getDates();
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection };
  const gridConfigs = D.rocGridConfigs(String(spec.gridSize));
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const lastOf = (xs: { date: string }[] | undefined) => (xs ?? []).reduce<string | null>((a, x) => (x.date && (a == null || x.date > a) ? x.date : a), null);
  const sideOfGrid = (side: "long" | "short", sum: any, score: number, signals: number, when: { date: string }[] | undefined) => ({
    side, signals, score: six(score),
    ...(signals ? {
      hit: Object.fromEntries(["1M", "3M", "6M"].map((h) => [h, six(sum?.hitRate?.[h])])), avg3M: six(sum?.avgReturn?.["3M"]), pf3M: six(sum?.profitFactor?.["3M"]), last: lastOf(when),
    } : {}),
  });
  const rows = await boundedMap(spec.list as any[], async (m) => {
    const got = await eng.runRocGridItem(m, settings, { dates, combinedBasket: spec.combinedBasket ?? null }, gridConfigs, async (p) => sw.runRocGridSweep(p));
    if (!got) return { ticker: m.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    return {
      ticker: got.ticker, grid: true, kept: got.topCombos.length,
      bars: got.workingDates.length, from: got.workingDates[0] ?? null, to: got.workingDates.at(-1) ?? null,
      combos: got.topCombos.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.config, best: c.bestSide === "bull" ? "long" : "short", score: six(c.bestScore),
        sides: [sideOfGrid("long", c.bullSummary, c.bullScore, c.bullSignals, c.bullDates), sideOfGrid("short", c.bearSummary, c.bearScore, c.bearSignals, c.bearDates)],
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length, configs: gridConfigs.length };
};

// ── Slow Stochastic optimizer (/slow-stoch-optimizer), Optimize: lib/slowStochEngine loadSlowStochSeries +
// lib/slowStochSweep runStochOptimizer, the page's own per-name load and sweep (one signal a run, on the quick,
// standard or deep grid). spec: { list: metas, settings: SlowStochRunSettings without dateRange / variant, opts:
// OptimizerOptions without its grid, gridSize, datePreset, top, metric?, combinedBasket? }. The page reads "now" on
// the best configuration. `metric`: the page's Input Series on a workbook metric (the close-only Stochastic of it,
// what followed read on the price); `combinedBasket`: its Basket on "combined"; a pair is a row with its legs.
const slowStoch: ResearchRun = async (spec) => {
  const [eng, sw, ds, fr, input, pv, sig, hb] = await Promise.all([
    import("@/lib/slowStochEngine"), import("@/lib/slowStochSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"), import("@/lib/priceVariant"), import("@/lib/signalSeries"),
    import("@/lib/hourlyBars"),
  ]);
  const globalDates = await ds.getDates();
  const basketObj = spec.combinedBasket ?? null;
  const inputSelection = spec.metric ? { kind: "workbook", metric: spec.metric } : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), variant: pv.priceVariantOf(input.defaultInputSelection), ...(inputSelection ? { inputSelection } : {}) };
  // The page's rule for which runs read the metric (pairs and a combined basket stay on the price).
  const metric = eng.slowStochRunMetric(settings, !!(basketObj && settings.mode === "basket"));
  if (metric && (spec.list as any[]).length > 1) await sig.primeSignalMetric((spec.list as any[]).map((t) => t.ticker), metric);
  const grid = (sw.STOCH_GRIDS as Record<string, unknown>)[spec.gridSize];
  if (!grid) throw new Error(`no Slow Stochastic grid "${spec.gridSize}"`);
  // An hourly run counts a horizon at the page's bars a session, as its handleRun's options do.
  const opts = { ...spec.opts, grid, ...(hb.isHourlyFrequency(settings.frequency) ? { barsPerDay: hb.HOURLY_BARS_PER_DAY } : {}) };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const none = { ticker: meta.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    const series = await eng.loadSlowStochSeries(meta, settings, { globalDates, basketObj });
    if (!series) return none;
    // On a metric the signals are the metric's and what followed is the price's, as the page hands its sweep.
    const r = await sw.runStochOptimizer(meta.ticker, meta.name ?? meta.ticker, series.closes, series.highs, series.lows, series.priceCloses ? { ...opts, priceCloses: series.priceCloses } : opts);
    if (!r) return none;
    const configs = ranked(r.configs as any[], r.bestConfigLabel);
    return {
      ticker: meta.ticker, swept: configs.length, bestScore: r.bestScore,
      bars: series.closes.length, from: series.priceDates[0] ?? null, to: series.priceDates.at(-1) ?? null,
      now: { config: r.bestConfigLabel, signal: r.currentSignal, k: six(r.currentSlowK), d: six(r.currentSlowD) },
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.params, best: c.bestCategory, score: c.bestScore, signals: c.totalSignals,
        // A side is the buy signals or the sell signals: its category says which.
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: k.category })),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── TVA optimizer (/tva-optimizer), Optimize: lib/tvaEngine loadTvaWork + lib/tvaSweep runTvaSweep, the page's own
// per-name load and sweep (the signal types switched on, over length, smoothing, multiplier and threshold). The
// sweep keeps a name's six best configurations, so `top` is at most six. A name the page skips is skipped with the
// page's reason. spec: { list: metas, settings: TvaRunSettings without dateRange / variant, enabledSignalTypes,
// targetReturn, datePreset, top, priceSeries? }. `priceSeries`: the page's Input Series on another price series
// (lib/priceVariant), which the load reads on a single name's bars.
const tva: ResearchRun = async (spec) => {
  const [eng, sw, fr, idf, pv, ds] = await Promise.all([
    import("@/lib/tvaEngine"), import("@/lib/tvaSweep"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputDefaults"), import("@/lib/priceVariant"), import("@/lib/dataService"),
  ]);
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), variant: pv.priceVariantOf(idf.priceSeriesInput(spec.priceSeries ?? "close")) };
  // As the page hands it over: the date axis for pairs (a ratio is placed on it); empty for names and a basket,
  // and the load fills it.
  const globalDates: string[] = settings.runMode === "pair" || settings.runMode === "pairCombo" ? await ds.getDates() : [];
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket on "combined"; a pair is a row with its legs.
    const work = await eng.loadTvaWork(meta, settings, { globalDates, combinedBasketDef: spec.combinedBasket ?? null });
    if ("skip" in work) return { ticker: meta.ticker, none: true, why: work.skip };
    const { freq, workPrices, workVolumes, dailyPrices, workDates, weeklyResult, weeklyResampled } = work;
    const sweep = await sw.runTvaSweep({ workPrices, workVolumes, dailyPrices, weeklyResult, weeklyResampled, frequency: settings.frequency, freq, enabledSignalTypes: spec.enabledSignalTypes, targetReturn: spec.targetReturn });
    if (!sweep) return { ticker: meta.ticker, none: true, why: "no signals met thresholds" };
    return {
      ticker: meta.ticker, swept: new Set(((sweep.rankEntries ?? []) as any[]).map((e) => e.label)).size, bestScore: sweep.bestScore,
      bars: workPrices.length, from: workDates[0] ?? null, to: workDates.at(-1) ?? null,
      now: { config: sweep.bestConfigLabel, signal: sw.formatOsSignal(sweep.currentOs), os: six(sweep.currentOs), bull: six(sweep.currentBullP), bear: six(sweep.currentBearP) },
      configs: (sweep.topConfigs as any[]).slice(0, top).map((c) => ({
        label: c.configLabel, config: { length: c.length, smo: c.smo, mult: c.mult, threshold: c.threshold, signalType: c.signalType }, best: c.bestDirection, score: c.bestScore,
        // A direction is a side: long signals are read as buys, short ones as sells (the page's own reading).
        sides: (c.directions as any[]).map((d) => ({ ...sideOf({ category: d.direction, label: d.direction, summary: d.summary, composite: d.composite }), direction: d.direction === "long" ? "buy" : "sell" })),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Dual MA optimizer (/dual-ma-optimizer), Optimize: lib/dualMaEngine runDualMaItem + lib/dualMaSweep
// runDualMaSweep, the page's own per-name run and grid search: a trade-level backtest of each configuration, the
// best by Sharpe. The page reads every bar since 2000 (it has no date range). spec: { list: metas, settings:
// DualMaOptimizeSettings without dateRange / inputSelection, gridSize, top, metric?, priceSeries? }.
// "Now" is the page's Screen reading of the best configuration (dualMaScreenRow on loadDualMaSeries): its open
// position and last entry. It is given only where that reading's backtest is the grid search's own.
const dualMa: ResearchRun = async (spec) => {
  const [eng, sw, input, pr, bo, idf] = await Promise.all([import("@/lib/dualMaEngine"), import("@/lib/dualMaSweep"), import("@/lib/optimizerInputSeries"), import("@/lib/yahooPairsRatio"), import("@/lib/basketOhlc"), import("@/lib/optimizerInputDefaults")]);
  const gridCfg = (sw.GRID_CONFIGS as Record<string, any>)[spec.gridSize];
  if (!gridCfg) throw new Error(`no Dual MA grid "${spec.gridSize}"`);
  // `metric`: the page's Input Series on a workbook metric (the averages on the metric, the trades on the price);
  // `priceSeries`: on another price series (the averages and the trades on it); `combinedBasket`: its Basket on
  // "combined"; a pair is a row with its legs. A pair and a basket run on the price.
  const basketObj = spec.combinedBasket ?? null;
  const settings = { ...spec.settings, dateRange: input.createDateRange(), inputSelection: spec.metric ? { kind: "workbook", metric: spec.metric } : idf.priceSeriesInput(spec.priceSeries ?? "close") };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const same = (a: number, b: number) => a === b || (Number.isNaN(a) && Number.isNaN(b));
  // The bars a row's reading is taken on: a name's by the page's Screen loader; a pair's the ratio on every day both
  // legs have (daily bars, as the run reads it); a basket's the site's index on the run's bars. The reading is
  // answered only where it reproduces the sweep's own best statistics (`agrees`), so a series that isn't the
  // run's gives none.
  const seriesOf = async (meta: any): Promise<{ prices: number[]; dates: string[]; tradePrices?: number[] } | null> => {
    if (meta.pairA && meta.pairB) {
      const ratio = await pr.getYahooPairsRatio(meta.pairA, meta.pairB);
      return ratio && ratio.prices.length >= 50 ? { prices: ratio.prices, dates: ratio.dates } : null;
    }
    if (basketObj) {
      const ohlc = await bo.getBasketOhlc(basketObj, settings.dateRange);
      if (!ohlc) return null;
      if (settings.frequency !== "weekly" && settings.frequency !== "monthly") return { prices: ohlc.closes, dates: ohlc.dates };
      const rs = input.resampleWeekly({ dates: ohlc.dates, closes: ohlc.closes, adjCloses: ohlc.closes }, settings.frequency);
      return { prices: rs.closes, dates: rs.dates };
    }
    return eng.loadDualMaSeries(meta.ticker, settings);
  };
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const slot = await eng.runDualMaItem(meta, settings, { dates: [], basketObj, gridCfg, sweep: (p, cfg, k, b, trade) => sw.runDualMaSweep(p, cfg, k, b, trade) });
    if (!slot) return { ticker: meta.ticker, none: true };
    const series = await seriesOf(meta).catch(() => null);
    const best = slot.topK[0];
    // A pair's bars are daily whatever the frequency says (the page's run reads them so).
    const read = series ? eng.dualMaScreenRow(series, best.params, sw.barsPerYearFor(meta.pairA && meta.pairB ? "daily" : settings.frequency)) : null;
    const agrees = !!read && same(read.stats.sharpe, best.stats.sharpe) && read.stats.nTrades === best.stats.nTrades && same(read.stats.totalReturn, best.stats.totalReturn);
    return {
      ticker: slot.ticker, grid: sw.countGridCombos(gridCfg), kept: slot.topK.length,
      bars: series?.prices.length ?? null, from: series?.dates[0] ?? null, to: series?.dates.at(-1) ?? null,
      now: agrees ? { config: sw.paramsLabel(best.params), position: read!.inPosition, lastEntry: read!.lastEntry } : null,
      configs: slot.topK.slice(0, top).map((c) => {
        const { maOpts: _m, ...params } = c.params;
        return { label: sw.paramsLabel(c.params), config: params, stats: Object.fromEntries(Object.entries(c.stats).map(([k, v]) => [k, v === Infinity ? "inf" : six(v)])) };
      }),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── HARSI optimizer (/harsi-optimizer), Optimize: lib/harsiEngine loadHarsiItemData + lib/harsiSweep runHarsiSweep
// (the kernel the page's worker runs, handed the message the page posts it), on a grid of lib/harsiDefaults. spec:
// { list: metas, settings: HarsiRunSettings without dateRange / variant, params: the page's optimizerParams without
// its grid, gridSize, datePreset, top, metric?, combinedBasket? }. The kernel reads "now" on the first of its best
// configurations (a stable sort, so equal scores keep the grid's order): the row lists them that way. `metric`: the
// page's Input Series on a workbook metric (the HA-RSI of it, what followed read on the price); `combinedBasket`:
// its Basket on "combined"; a pair is a row with its legs.
const harsi: ResearchRun = async (spec) => {
  const [eng, sw, defs, ds, fr, input, pv, sig, hb] = await Promise.all([
    import("@/lib/harsiEngine"), import("@/lib/harsiSweep"), import("@/lib/harsiDefaults"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"), import("@/lib/priceVariant"), import("@/lib/signalSeries"),
    import("@/lib/hourlyBars"),
  ]);
  const dates = await ds.getDates();
  const combinedBasket = spec.combinedBasket ?? null;
  const inputSelection = spec.metric ? { kind: "workbook", metric: spec.metric } : null;
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), variant: pv.priceVariantOf(input.defaultInputSelection), ...(inputSelection ? { inputSelection } : {}) };
  // The page's rule for which runs read the metric (pairs and a combined basket stay on the price).
  const metric = eng.harsiRunMetric(settings, !!(combinedBasket && settings.runMode === "basket"));
  if (metric && (spec.list as any[]).length > 1) await sig.primeSignalMetric((spec.list as any[]).map((t) => t.ticker), metric);
  const grid = defs.GRID_PRESETS[spec.gridSize];
  if (!grid) throw new Error(`no HARSI grid "${spec.gridSize}"`);
  // An hourly run counts a horizon at the page's bars a session, as its optimizerParams do.
  const params = { ...spec.params, grid, ...(hb.isHourlyFrequency(settings.frequency) ? { barsPerDay: hb.HOURLY_BARS_PER_DAY } : {}) };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  // The widest grids are tens of thousands of configurations a name, each sweep on this thread: one name at a time.
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const none = { ticker: meta.ticker, none: true, ...(metric ? { why: `no "${metric}" on this name, or under a year of it` } : {}) };
    const data = await eng.loadHarsiItemData(meta, settings, { dates, combinedBasket });
    if (!data) return none;
    // On a metric the signals are the metric's and what followed is the price's, as the page posts its worker.
    const r = sw.runHarsiSweep({ type: "run", ticker: meta.ticker, name: meta.name ?? meta.ticker, closes: data.closes, highs: data.highs, lows: data.lows, ...(data.priceCloses ? { priceCloses: data.priceCloses } : {}), params, frequency: settings.frequency, timeframe: settings.resampleMode });
    if (!r) return none;
    const configs = [...(r.configs as any[])].sort((a, b) => b.bestScore - a.bestScore);
    return {
      ticker: meta.ticker, swept: configs.length, bestScore: configs[0]?.bestScore ?? null,
      bars: data.closes.length, from: data.priceDates[0] ?? null, to: data.priceDates.at(-1) ?? null,
      now: { config: configs[0]?.configLabel ?? null, signal: r.currentSignal, rsi: r.currentRsi, k: r.currentStochK, d: r.currentStochD, haClose: r.currentHaClose },
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, best: c.bestCategory, score: c.bestScore,
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: k.category })),
      })),
    };
  }, { concurrency: 1 });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Z-Score optimizer (/z-optimizer), Optimize: lib/zscoreEngine runZscoreItem + lib/zscoreSweep runZscoreSweep, the
// page's own per-name run and window sweep: a rolling z-score of a metric over windows of 21 to 1,260 bars, read
// where it crosses the buy and sell levels. The page's date presets are its own (lib/zscoreEngine). spec: { list:
// metas, settings: ZOptimizeSettings without dateRange, datePreset, top }. A window's sides are its buy and sell
// crossings: on "both", the breakouts and the reversions apart.
const zscore: ResearchRun = async (spec) => {
  const [eng, sw, ds] = await Promise.all([import("@/lib/zscoreEngine"), import("@/lib/zscoreSweep"), import("@/lib/dataService")]);
  const globalDates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: eng.createDateRangeFromPreset(spec.datePreset) };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const both = settings.signalType === "both";
  const way = settings.signalType === "reversion" ? "reversion" : "breakout";
  const sidesOf = (w: any) => [
    { category: `buy_${way}`, label: `Buy (${way})`, summary: w.buySummary, composite: w.buyComposite, direction: "buy" },
    { category: `sell_${way}`, label: `Sell (${way})`, summary: w.sellSummary, composite: w.sellComposite, direction: "sell" },
    ...(both ? [
      { category: "buy_reversion", label: "Buy (reversion)", summary: w.buyRevSummary, composite: w.buyRevComposite, direction: "buy" },
      { category: "sell_reversion", label: "Sell (reversion)", summary: w.sellRevSummary, composite: w.sellRevComposite, direction: "sell" },
    ] : []),
  ].map((k) => ({ ...sideOf(k), direction: k.direction }));
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket on "combined"; a pair is a row with its legs.
    const slot = await eng.runZscoreItem(meta, settings, { globalDates, basketObj: spec.combinedBasket ?? null, sweep: async (p) => sw.runZscoreSweep(p) });
    if (!slot) return { ticker: meta.ticker, none: true };
    // The page's best window is the last of equal scores (its reduce); the rest follow by score.
    const windows = (slot.results as any[]).map((w, i) => ({ w, i })).sort((a, b) => (b.w.compositeScore - a.w.compositeScore) || b.i - a.i).map((x) => x.w);
    return {
      ticker: slot.ticker, swept: windows.length, bestScore: slot.bestScore, bestWindow: slot.bestWindow,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      configs: windows.slice(0, top).map((w) => ({ window: w.window, ...(w.d != null ? { d: w.d } : {}), score: w.compositeScore, sides: sidesOf(w) })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Momentum optimizer (/momentum), Optimize: lib/momentumEngine runMomentumItem + lib/momentumSweep
// runMomentumSweep, the page's own per-name run and sweep: where a name's price momentum stands in its own year
// (four look-backs), beside its estimate revisions (three look-backs, when the name has the estimate), sorted into
// six classes; a signal is entering a class. spec: { list: metas, settings: MomOptimizeSettings without dateRange,
// datePreset, top }. The page reads "now" on the best configuration (the last of equal scores).
const momentum: ResearchRun = async (spec) => {
  const [eng, sw, defs, ds, fr] = await Promise.all([
    import("@/lib/momentumEngine"), import("@/lib/momentumSweep"), import("@/lib/momentumDefaults"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const globalDates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset) };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const buys = new Set(defs.MOM_BUY_CATEGORIES);
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket on "combined"; a pair is a row with its legs.
    const slot = await eng.runMomentumItem(meta, settings, { globalDates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => sw.runMomentumSweep(p) });
    if (!slot) return { ticker: meta.ticker, none: true };
    const configs = (slot.configs as any[]).map((c, i) => ({ c, i })).sort((a, b) => (b.c.bestScore - a.c.bestScore) || b.i - a.i).map((x) => x.c);
    return {
      ticker: slot.ticker, swept: configs.length, bestScore: slot.bestScore, bestCategory: slot.bestCategory,
      // Without the estimate the sweep has one configuration a momentum look-back, and every revision reads neutral.
      revisions: configs.length > sw.MOMENTUM_HORIZONS.length,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      now: { config: configs[0] ? defs.momConfigLabel(configs[0].config) : null, signal: slot.currentSignal },
      configs: configs.slice(0, top).map((c) => ({
        label: defs.momConfigLabel(c.config), config: c.config, best: c.bestCategory, score: c.bestScore,
        sides: (c.categories as any[]).map((k) => ({ ...sideOf(k), direction: buys.has(k.category) ? "buy" : "sell" })),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── A saved chart's state (Charts › My Charts): lib/savedChart buildSavedChart, which lays out the panes as a view
// does, reads each indicator by Open in Charts' rule and puts it on the price pane by the hand-off's apply. Not a
// backtest: it is here because those are the page's own modules, and this is the thread that runs them. Nothing is
// read from the site and nothing is saved here: the connector's save_chart posts the state it gets back.
// spec: lib/savedChart SavedChartSpec.
const chartState: ResearchRun = async (spec) => (await import("@/lib/savedChart")).buildSavedChart(spec);

// ── A Daily Ranks group's members (Daily Ranks › New list / Change): the nightly job's own resolver (lib/dailyGroup
// resolveDailyGroup, read fresh as the job reads it), which the editor's preview runs too. For a built group also the
// levels its pool shows and what the pool holds at each asked level, country and exchange (the workbook and the Global
// rows the resolver reads), which the connector's save_daily_ranks_list holds a group's words to. Nothing is saved.
// spec: { group: DailyGroup, levels?: string[], geo?: boolean }.
const dailyGroupRun: ResearchRun = async (spec) => {
  const [DG, WT, GS, CT] = await Promise.all([import("@/lib/dailyGroup"), import("@/lib/fetchWorkbookTickers"), import("@/lib/groupScope"), import("@/lib/classTaxonomy")]);
  const group = spec.group;
  if (!group?.kind) throw new Error("a group is needed");
  const members = await DG.resolveDailyGroup(group, true);
  const out: Record<string, unknown> = { members };
  if (group.kind === "filter") {
    const pool = GS.mergeScopePool(group.source, (await WT.fetchWorkbookTickers()) as any[], await DG.dailyFilterGlobal(group));
    const tax = CT.computeClassTaxonomy(pool as any[]);
    const distinct = (k: string) => [...new Set(pool.map((r: any) => String(r[k] ?? "").trim()).filter(Boolean))].sort();
    out.levels = tax.keys.map((k) => ({ key: k, label: tax.label(k) }));
    out.values = Object.fromEntries(((spec.levels ?? []) as string[]).map((k) => [k, distinct(k)]));
    if (spec.geo) { out.nations = distinct("nation"); out.exchanges = distinct("exchange"); }
  }
  return out;
};

// The order a wall's tiles take on the Walls page (lib/walls useWallTickers), which its Arrange grid lays on pages: the
// tiles as the page resolves them, with the page's baskets where the wall reads one (the saved lists, then the auto
// baskets, built here as the browser builds them), sorted as the page sorts (a metric sort on lib/wallData's latest
// values).
const wallOrder: ResearchRun = async (spec) => {
  if (!spec.wall?.source?.kind) throw new Error("a wall is needed");
  return { tickers: (await wallTickersFor(spec.wall)).tickers };
};
/** A wall's tiles as the Walls page resolves and orders them (lib/walls useWallTickers), with the baskets it read. */
export async function wallTickersFor(wall: import("@/lib/walls").Wall): Promise<{ tickers: string[]; baskets: import("@/lib/useBaskets").Basket[] }> {
  const [W, DS, RO, EX, WD] = await Promise.all([
    import("@/lib/walls"), import("@/lib/dataService"), import("@/lib/reclassificationOverrides"), import("@/lib/excludedTickers"),
    import("@/lib/wallData"),
  ]);
  const rawMetas = (await DS.getTickersRaw()) as any[];
  await RO.whenOverridesHydrated();
  const overrides = RO.loadOverrides();
  const metas = W.wallMetas(rawMetas, overrides);
  const needsGlobal = W.wallNeedsGlobal(wall);
  const globalRows = W.wallGlobalRows(needsGlobal ? await W.wallGlobalRecords() : [], rawMetas, overrides);
  const [excluded, excludedGlobal] = await Promise.all([EX.loadExcludedTickers("workbook"), EX.loadExcludedTickers("global")]);
  // Only a basket's wall and a basket's pairs read the baskets.
  let baskets: import("@/lib/useBaskets").Basket[] = [];
  if (wall.source.kind === "basket" || (wall.source.kind === "pairs" && wall.source.basketId)) {
    const [UB, AB] = await Promise.all([import("@/lib/useBaskets"), import("@/lib/autoBaskets")]);
    const saved = await UB.loadSavedBaskets();
    await DS.getTickers(); // waits for the reclassifications' first load (lib/reclassificationOverrides)
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
    baskets = [...saved, ...AB.getAutoBaskets()];
  }
  const raw = W.resolveWallTickers(wall, baskets, metas, W.wallExcludedSet(needsGlobal, excluded, excludedGlobal), globalRows);
  const metric = W.wallSortMetricOf(wall);
  return { tickers: W.orderedWallTickers(wall, raw, baskets, metric ? await WD.fetchLatestValues(metric) : undefined), baskets };
}

// A wall's indicators set by the connector (set_wall_indicators), as the wall page's Indicators panel sets them: the
// expressions become Charts indicators by Open in Charts' rule and go on by the hand-off's apply (as a saved chart's,
// lib/savedChart), onto every tile (the panel's apply to all, lib/wallCardEdits wallIndicatorsForAll) or onto the tiles
// given (an edit on a tile, lib/walls applyTileEdit, which writes the wall's own while Sync is on). Answers the wall
// edited, what went on, and each tile's line (the first series it plots, which its indicators draw on) for the engine's
// check. Nothing is saved. spec: { wall, tiles?: string[], expressions: string[], replace: boolean, lines: string[] }.
const wallIndicators: ResearchRun = async (spec) => {
  const [W, E, CI, HA, SC] = await Promise.all([
    import("@/lib/walls"), import("@/lib/wallCardEdits"), import("@/stock-alerts/viz/condition-indicators"), import("@/lib/handoffApply"),
    import("@/lib/savedChart"),
  ]);
  const wall = spec.wall as import("@/lib/walls").Wall;
  if (!wall?.source?.kind) throw new Error("a wall is needed");
  const expressions = (spec.expressions ?? []) as string[];
  const read = CI.conditionIndicators(expressions);
  const onto = (base: import("@/components/ChartPane").ActiveIndicators) => HA.applyHandoffIndicators(spec.replace ? {} : base, read.indicators);
  let next = wall;
  let labels: string[] = [];
  if (!spec.tiles) {
    const a = onto(wall.template.indicators ?? {});
    next = E.wallIndicatorsForAll(wall, a.ind);
    labels = a.labels;
  } else {
    for (const tk of spec.tiles as string[]) {
      const a = onto(W.effectiveTileTemplate(next, tk).indicators);
      next = W.applyTileEdit(next, tk, { indicators: a.ind });
      labels = a.labels;
    }
  }
  return {
    wall: next, labels, engine: read.engine, omitted: read.omitted, valuations: read.valuations ?? [], onCandlesOnly: SC.onCandlesOnlyOf(expressions),
    lines: Object.fromEntries(((spec.lines ?? []) as string[]).map((tk) => [tk, W.effectiveTileTemplate(wall, tk).metrics[0]])),
  };
};

// ── A wall's names (Chart Walls): what its tiles are, read as the Walls page reads them (lib/walls useWallTickers'
// pieces and resolveWallTickers): the workbook rows with the reclassifications, a global group's Global rows, and the
// names hidden on the workbook and, for a global group, on the Global Universe. Also what its group can be: the levels
// the pool shows (lib/classTaxonomy) and the values each asked level, country and exchange holds in that pool, which the
// connector's save_wall reads a group's words against. A group pairs wall (a pairs source with a `scope`) is read as its
// group editor reads it (pages/Walls WallGroupEditor): the group control's pool (lib/groupScope mergeScopePool on the
// reclassified workbook and the Global rows still listed), its members from the saved group (savedScopeFields, from
// blank, applyScope), and the legs it stores (lib/walls wallGroupPairLegs), whose pairs are the tiles. Nothing is saved.
// spec: { wall: a Wall, levels?: string[], geo?: boolean }.
const wallTiles: ResearchRun = async (spec) => {
  const [W, DS, RO, EX, GS, CT] = await Promise.all([
    import("@/lib/walls"), import("@/lib/dataService"), import("@/lib/reclassificationOverrides"), import("@/lib/excludedTickers"),
    import("@/lib/groupScope"), import("@/lib/classTaxonomy"),
  ]);
  const wall = spec.wall;
  if (!wall?.source?.kind) throw new Error("a wall is needed");
  const distinctIn = (pool: any[]) => (k: string) => [...new Set(pool.map((r: any) => String(r[k] ?? "").trim()).filter(Boolean))].sort();
  const poolWords = (pool: any[], out: Record<string, unknown>) => {
    const tax = CT.computeClassTaxonomy(pool);
    const distinct = distinctIn(pool);
    out.levels = tax.keys.map((k) => ({ key: k, label: tax.label(k) }));
    out.values = Object.fromEntries(((spec.levels ?? []) as string[]).map((k) => [k, distinct(k)]));
    if (spec.geo) { out.nations = distinct("nation"); out.exchanges = distinct("exchange"); }
    return out;
  };
  if (wall.source.kind === "pairs" && wall.source.scope) {
    const [GU, SR] = await Promise.all([import("@/lib/globalUniverse"), import("@/lib/scopeResolve")]);
    // The page's own names (pages/Walls getTickers) and useGroupScope's Global list (useGlobalUniverse).
    const [metas, all] = await Promise.all([DS.getTickers(), GU.loadGlobalRecords()]);
    const sc = wall.source.scope;
    const pool = GS.mergeScopePool(sc.source, metas as any[], all.filter((r) => !GU.isDelistedGlobal(r)) as any[]);
    const st = { ...GS.initialScopeState(), ...GS.savedScopeFields({ ...sc, nations: sc.nations ?? [], exchanges: sc.exchanges ?? [], limit: sc.limit ?? null, manual: sc.manual ?? [], start: "blank" }) };
    const members = GS.applyScope(pool, { filters: st.filters as any, nations: st.nations, exchanges: st.exchanges, manual: st.manual, limit: st.limit, start: st.start });
    const { legs, total } = W.wallGroupPairLegs(members);
    // A leg off the workbook plots prices only, as the editor's note says.
    const off = new Set(members.filter((m) => !m.inWorkbook).map((m) => (SR.scopeSymbolOf(m) ?? "").toUpperCase()));
    const tickers = W.resolveWallTickers({ ...wall, source: { ...wall.source, legs } }, [], metas);
    return poolWords(pool as any[], { tickers, legs, total, priceOnly: legs.filter((t) => off.has(t)) });
  }
  const rawMetas = (await DS.getTickersRaw()) as any[];
  await RO.whenOverridesHydrated();
  const overrides = RO.loadOverrides();
  const metas = W.wallMetas(rawMetas, overrides);
  const needsGlobal = W.wallNeedsGlobal(wall);
  const globalRows = W.wallGlobalRows(needsGlobal ? await W.wallGlobalRecords() : [], rawMetas, overrides);
  const [excluded, excludedGlobal] = await Promise.all([EX.loadExcludedTickers("workbook"), EX.loadExcludedTickers("global")]);
  const tickers = W.resolveWallTickers(wall, [], metas, W.wallExcludedSet(needsGlobal, excluded, excludedGlobal), globalRows);
  const priceOnly = new Set(W.wallPriceOnlyMetas(wall, metas, globalRows).map((m) => m.ticker.toUpperCase()));
  const out: Record<string, unknown> = { tickers, priceOnly: tickers.filter((t) => priceOnly.has(t)) };
  if (wall.source.kind === "class") poolWords(GS.mergeScopePool(wall.source.scope.source, metas as any[], globalRows) as any[], out);
  return out;
};

// ── Combo optimizer (/combo-optimizer), Optimize: lib/comboEngine runComboItem + lib/comboSweep runComboSweep, the
// page's own per-name run and sweep. spec: { list: metas, settings: ComboOptimizeSettings without dateRange,
// inputSelection, the triggers, the filters and the weights, rankBy, datePreset, top }.
// A combination is one trigger alone or with one or two filters, read at one horizon against its trigger alone.
const combo: ResearchRun = async (spec) => {
  const [eng, sw, ds, fr, input, sig] = await Promise.all([
    import("@/lib/comboEngine"), import("@/lib/comboSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"), import("@/lib/signalSeries"),
  ]);
  const globalDates = await ds.getDates();
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  // `metric`: the page's Input Series on a workbook metric (every leg reads it, what followed the price). The page
  // loads a metric for many names in one batch before its sweep (primeSignalMetric), as here.
  const metric = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  if (metric && (spec.list as any[]).length > 1) await sig.primeSignalMetric((spec.list as any[]).map((m) => m.ticker), metric);
  const settings = {
    ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection,
    allTriggers: sw.buildTriggers(), allFilters: sw.buildFilters(), scoreWeights: eng.comboScoreWeights(spec.rankBy),
    // The sweep keeps its best `topN`, cut after it has ordered them: a longer list starts with the shorter one.
    topN: Math.max(Number(spec.settings.topN) || 0, top),
  };
  const horizon = settings.horizon as string;
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // The sweep answers nothing when no combination has enough signals; the page skips the name without saying
    // which of its reasons it was, so the sweep is watched here.
    let swept = false, found = false;
    let slot: Awaited<ReturnType<typeof eng.runComboItem>> = null;
    // As the page's own catch: a name whose load fails is skipped.
    try {
      // `combinedBasket`: the page's Basket on "combined"; a pair is a row with its legs.
      slot = await eng.runComboItem(meta, settings, { globalDates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => { swept = true; const r = await sw.runComboSweep(p); found = !!r; return r; } });
    } catch { slot = null; }
    if (!slot) return { ticker: meta.ticker, none: true, ...(swept && !found ? { why: `no trigger, alone or filtered, had ${settings.minSignals} signals with an outcome at ${horizon}` } : {}) };
    return {
      ticker: slot.ticker, horizon, triggerSignals: slot.triggerCount, kept: slot.topCombos.length,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      combos: slot.topCombos.slice(0, top).map((c) => ({
        trigger: c.triggerLabel, kind: c.triggerKind, direction: c.direction, filters: c.filterLabels,
        signals: c.summary?.count ?? 0, baselineHitRate: six(c.baselineHitRate), baselineSignals: c.baselineCount,
        profitFactor: six(c.summary?.profitFactor?.[horizon]),
        summary: { count: c.summary?.count ?? 0, ...Object.fromEntries(SIDE_STATS.map((k) => [k, Object.fromEntries(Object.entries(c.summary?.[k] ?? {}).map(([h, v]) => [h, six(v)]))])) },
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── MA Slope (/ma-slope), its deep dive (the hub's Optimize): lib/maSlopeData loadSlopeSeriesFor + lib/maSlopeSweep
// runDeepDiveSweep on the page's own grid (deepDiveGrid). spec: { list: metas, freq, metric, settings: the page's
// { ddTypes, ddPeriods, det, minEvents, holdoutPct }, primaryH (bars), top }.
// It is an event study, not a read against a target: a turn's return at the horizon against every bar's.
/** One configuration of the deep dive (lib/maSlopeSweep ConfigEval) as a row: its ranking and the trade side's own
 *  study over the whole history, a row a horizon (the page's horizon table). */
const slopeConfigOut = (e: any, freq: string, horizonLabel: (freq: any, bars: number) => string, configLabel: (p: any) => string) => {
  const num = (v: unknown) => six(v);
  const study = e.side === "up" ? e.upStudy : e.downStudy;
  return {
    label: configLabel(e.params), maType: e.maType, period: e.period, side: e.side,
    edge: num(e.edge), tStat: num(e.tStat), score: num(e.score), insufficient: e.insufficient,
    rankN: e.rankN, rankPUp: num(e.rankPUp), rankMean: num(e.rankMean), rankWindow: e.rankWindow,
    nUp: e.nUp, nDown: e.nDown, eventsPerYear: num(e.eventsPerYear),
    holdout: e.holdout ? { splitDate: e.holdout.splitDate, trainN: e.holdout.trainN, hoN: e.holdout.hoN, hoEdge: num(e.holdout.hoEdge), hoT: num(e.holdout.hoT), confirmed: e.holdout.confirmed } : null,
    last: e.lastEvent ? { direction: e.lastEvent.direction, date: e.lastEvent.dailyDate, barsSince: e.barsSinceLast } : null,
    horizons: (study.stats as any[]).map((st) => {
      const base = (study.baseline as any[]).find((b) => b.horizon === st.horizon);
      return { horizon: horizonLabel(freq, st.horizon), count: st.count, mean: num(st.mean), median: num(st.median), pUp: num(st.pUp), base: num(base?.mean) };
    }),
  };
};
const maSlope: ResearchRun = async (spec) => {
  const [load, sw, lbl] = await Promise.all([import("@/lib/maSlopeData"), import("@/lib/maSlopeSweep"), import("@/lib/maSlope")]);
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const primaryH = Number(spec.primaryH);
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const got = await load.loadSlopeSeriesFor(meta.ticker, spec.freq, undefined, spec.metric);
    // The loader's own reason (no prices, no such metric, a metric that stopped, too few bars).
    if (!got.ok) return { ticker: meta.ticker, none: true, why: got.reason };
    const data = got.data;
    const evals = await sw.runDeepDiveSweep({ data, ...sw.deepDiveGrid(spec.settings, primaryH) });
    return {
      ticker: meta.ticker, swept: evals.length, ranked: evals.filter((e) => !e.insufficient).length,
      bars: data.closes.length, from: data.dailyDates[0] ?? null, to: data.dailyDates.at(-1) ?? null,
      horizon: load.horizonLabel(spec.freq, primaryH), ...(data.signalMetric ? { metric: data.signalMetric } : {}),
      configs: evals.slice(0, top).map((e) => slopeConfigOut(e, spec.freq, load.horizonLabel, lbl.configLabel)),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── MA Slope's Shootout (pages/MaSlope.tsx runShootout): lib/maSlopeSweep runMethodologyShootout, the deep dive run
// once for each of the page's seven ways of measuring a slope (SHOOTOUT_COMBOS: a measure, a normalization and a
// threshold mode laid over the detection settings), on the deep dive's own grid and settings (deepDiveGrid). Same
// spec as the deep dive. Each way's summary is the page's (summarizeShootout: how many were ranked, the holdout's
// verdicts, the median holdout edge) with its best configurations.
const maSlopeShootout: ResearchRun = async (spec) => {
  const [load, sw, lbl] = await Promise.all([import("@/lib/maSlopeData"), import("@/lib/maSlopeSweep"), import("@/lib/maSlope")]);
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const primaryH = Number(spec.primaryH);
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const got = await load.loadSlopeSeriesFor(meta.ticker, spec.freq, undefined, spec.metric);
    if (!got.ok) return { ticker: meta.ticker, none: true, why: got.reason };
    const data = got.data;
    const ways = await sw.runMethodologyShootout({ data, ...sw.deepDiveGrid(spec.settings, primaryH) });
    return {
      ticker: meta.ticker, shootout: true, swept: ways.reduce((n, w) => n + w.results.length, 0),
      bars: data.closes.length, from: data.dailyDates[0] ?? null, to: data.dailyDates.at(-1) ?? null,
      horizon: load.horizonLabel(spec.freq, primaryH), ...(data.signalMetric ? { metric: data.signalMetric } : {}),
      ways: ways.map((w) => ({
        key: w.key, label: w.label, overrides: w.overrides,
        ranked: w.summary.ranked, oosConfirmed: w.summary.oosConfirmed, oosRejected: w.summary.oosRejected, oosUncalled: w.summary.oosUncalled,
        medianHoEdge: six(w.summary.medianHoEdge),
        configs: w.results.slice(0, top).map((e) => slopeConfigOut(e, spec.freq, load.horizonLabel, lbl.configLabel)),
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── MA Slope's Evaluate: the Deep Dive's panel for one configuration (lib/maSlopeEvaluate, which the page's panel
// calls too). The configuration is evaluated as the deep dive evaluates it, on a grid of one type and one length.
// spec: { list: metas, freq, metric, settings: the page's { ddTypes: [type], ddPeriods: [length], det, minEvents,
// holdoutPct }, primaryH (bars) }. A side's study is over the whole history; the summary's edge is on the bars before
// the holdout when one is kept (ConfigEval.rankWindow).
const maSlopeEvaluate: ResearchRun = async (spec) => {
  const [load, sw, lbl, ev] = await Promise.all([import("@/lib/maSlopeData"), import("@/lib/maSlopeSweep"), import("@/lib/maSlope"), import("@/lib/maSlopeEvaluate")]);
  const primaryH = Number(spec.primaryH);
  const num = (v: unknown) => six(v);
  const split = (x: { n: number; hit: number; mean: number }) => ({ n: x.n, hit: num(x.hit), mean: num(x.mean) });
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const got = await load.loadSlopeSeriesFor(meta.ticker, spec.freq, undefined, spec.metric);
    if (!got.ok) return { ticker: meta.ticker, none: true, why: got.reason };
    const data = got.data;
    const e = (await sw.runDeepDiveSweep({ data, ...sw.deepDiveGrid(spec.settings, primaryH) }))[0];
    if (!e) return { ticker: meta.ticker, none: true };
    return {
      ticker: meta.ticker, bars: data.closes.length, from: data.dailyDates[0] ?? null, to: data.dailyDates.at(-1) ?? null,
      horizon: load.horizonLabel(spec.freq, primaryH), ...(data.signalMetric ? { metric: data.signalMetric } : {}),
      label: lbl.configLabel(e.params), maType: e.maType, period: e.period, side: e.side,
      edge: num(e.edge), tStat: num(e.tStat), score: num(e.score), insufficient: e.insufficient,
      rankN: e.rankN, rankPUp: num(e.rankPUp), rankMean: num(e.rankMean), rankWindow: e.rankWindow,
      nUp: e.nUp, nDown: e.nDown, eventsPerYear: num(e.eventsPerYear),
      holdout: e.holdout ? { splitDate: e.holdout.splitDate, trainN: e.holdout.trainN, hoN: e.holdout.hoN, hoEdge: num(e.holdout.hoEdge), hoT: num(e.holdout.hoT), confirmed: e.holdout.confirmed } : null,
      last: e.lastEvent ? { direction: e.lastEvent.direction, date: e.lastEvent.dailyDate, barsSince: e.barsSinceLast } : null,
      // Each side the panel shows: its horizon table and its event log (newest first).
      studies: ev.SLOPE_SIDES.flatMap((side) => {
        const study = ev.slopeStudyOf(e, side);
        if (!study) return [];
        return [{
          side, events: study.events.length,
          horizons: ev.slopeHorizonRows(study).map(({ stats: st, base, edge, t }) => ({
            horizon: load.horizonLabel(spec.freq, st.horizon), count: st.count, mean: num(st.mean), median: num(st.median), pUp: num(st.pUp),
            p25: num(st.p25), p75: num(st.p75), base: num(base?.mean), edge: num(edge), t: num(t),
          })),
          // The tool shows at most 500 turns a side (its `signals`), so no more are sent; `events` counts them all.
          log: ev.slopeEventLog(study).slice(0, 500).map((x) => ({
            date: x.date, slope: num(x.triggerValue),
            fwd: Object.fromEntries(Object.entries(x.fwd).map(([h, v]) => [load.horizonLabel(spec.freq, Number(h)), num(v)])),
          })),
        }];
      }),
      // What else was true when a turn worked: the slope's two sides.
      conditioners: (["up", "down"] as const).flatMap((side) => {
        const c = ev.slopeConditioners(data, e, side, primaryH, spec.settings.holdoutPct);
        if (!c) return [];
        return [{
          side: c.side, nTrain: c.nTrain, nHoldout: c.nHoldout,
          rows: c.rows.map((r) => ({ id: r.id, label: r.label, on: split(r.train.on), off: split(r.train.off), upliftMean: num(r.upliftMean), upliftHit: num(r.upliftHit), oosUplift: num(r.oosUplift), confirmed: r.confirmed })),
        }];
      }),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── The Reversion Scanner's Signal Analyzer for a name (the page's drill-down, pages/Scanner.tsx
// SingleSignalAnalyzer): lib/scannerEngine analyzeTicker on the prices the scan itself reads (a workbook name's
// from the workbook, any other's from the store), each of the four readings with every bucket of its history and
// the bucket today's reading is in. spec: { list: metas, bars: "daily" | "weekly" }.
const scannerEvaluate: ResearchRun = async (spec) => {
  const eng = await import("@/lib/scannerEngine");
  const inBook = new Set((await (await import("@/lib/dataService")).getTickers()).map((m: any) => String(m.ticker).toUpperCase()));
  const bars = spec.bars === "weekly" ? "weekly" : "daily";
  const num = (v: unknown) => six(v);
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const t = String(meta.ticker);
    let prices: Array<{ time: string; value: number }> | null = null;
    try { prices = inBook.has(t.toUpperCase()) ? await eng.loadScannerPrices(t) : await eng.loadYahooScannerPrices(t); } catch { prices = null; }
    if (!prices) return { ticker: t, none: true };
    let r: ReturnType<typeof eng.analyzeTicker> = null;
    try { r = eng.analyzeTicker(prices, t, undefined, bars); } catch { r = null; }
    if (!r) return { ticker: t, none: true };
    const best = r.bestNow;
    return {
      ticker: t, n: r.n, from: r.firstDate, to: r.lastDate, price: num(r.currentPrice), halfLife: num(r.halfLifeDays), over: eng.scannerHorizonLabel(20, bars),
      best: best ? {
        signal: best.signal, label: eng.signalLabel(best.signal), value: num(best.currentSignalValue), shown: eng.signalValueFormat(best.signal, best.currentSignalValue), bucket: best.bucket.label, n: best.bucket.n,
        quality: num(best.bucket.quality), direction: best.direction, expectedMove: num(best.expectedMove20dPct), expectedPrice: num(best.expectedPrice20d), rationale: best.rationale,
      } : null,
      signals: eng.SIGNAL_TYPES_LIST.map((sg) => {
        const value = r!.currentSignals.find((x) => x.signal === sg)?.value ?? null, buckets = r!.buckets[sg];
        return {
          signal: sg, label: eng.signalLabel(sg), value: num(value), shown: value == null ? null : eng.signalValueFormat(sg, value), active: eng.scannerActiveBucket(buckets, value),
          buckets: buckets.map((b) => ({
            label: b.label, n: b.n, quality: num(b.quality), priceLow: num(b.priceLevelLow), priceHigh: num(b.priceLevelHigh),
            // Each horizon slot by its label on these bars (5d / 10d / 20d / 60d, or 1w / 2w / 4w / 12w).
            fwd: eng.HORIZON_LABELS.map((h) => ({ h: eng.scannerHorizonLabel(Number(h.key.replace("d", "")), bars), avg: num((b as any)[`avg_${h.key}`]), hit: num((b as any)[`hit_${h.key}`]) })),
          })),
        };
      }),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Fibonacci's ladder for a name (the page's expanded row, pages/FibScreener.tsx): lib/fibScreenEngine fibScanItem,
// as the page's Run and the nightly screen call it, then fibLadder: every level, with no table filter, and the
// nearest of the kind asked for. spec: what the page's "Alert me" saves (lib/fibDefaults fibScreenSpec), names mode,
// on the price; only its filters' levelKind is read.
const fibEvaluate: ResearchRun = async (spec) => {
  const [eng, dp] = await Promise.all([import("@/lib/fibScreenEngine"), import("@/lib/datePresets")]);
  const dateRange = dp.getDateRangeFromPreset(spec.datePreset);
  const num = (v: unknown) => six(v);
  const rows = await boundedMap(spec.targets as any[], async (item) => {
    let r: Awaited<ReturnType<typeof eng.fibScanItem>>;
    try { r = await eng.fibScanItem(item, { dateRange, freq: spec.freq, fibCfg: spec.fibCfg, metric: null }, { globalDates: [] }); } catch (e: any) { return { ticker: item.key, none: true, why: String(e?.message ?? e) }; }
    if ("skip" in r) return { ticker: item.key, none: true, why: r.skip };
    const row = r.row;
    // The nearest level of the kind asked for, however far: the table's own pick with its distance and touch filters open.
    const shown = eng.fibDisplayRow(row, { levelKind: spec.filters?.levelKind ?? "all", maxAbsDistPct: Infinity, minTouchesFilter: 0, onlyRecentBounces: false });
    return {
      ticker: row.key, freq: row.freq, price: num(row.currentPrice), swingHigh: num(row.swingHigh), swingLow: num(row.swingLow), swingHighDate: row.swingHighDate, swingLowDate: row.swingLowDate, swingDirection: row.swingDirection,
      levels: eng.fibLadder(shown ?? { levels: row.levels, absDist: Number.NaN }).map(({ level: l, nearest }) => ({
        ratio: l.ratio, kind: l.kind, price: num(l.price), distancePct: num(l.distancePct), touchCount: l.touchCount, bounceReverseRate: num(l.bounceReverseRate), avgBounceMagnitudePct: num(l.avgBounceMagnitudePct),
        holdRate: num(l.holdRate), lastTouchDate: l.lastTouchDate, compositeScore: num(l.compositeScore), recentBounce: l.recentBounce, recentBounceDate: l.recentBounceDate, nearest,
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.targets as any[]).length };
};

// ── Gap Analysis (/gap-analysis): the page's Run on the names given (lib/gapAnalysisRun gapAnalysisRun, with the
// engine's own detectGaps where the page uses its worker pool), then what its tabs read of the run: the Summary's
// three groups, the timeline, the size buckets, the conditions and By name, each the page's own function on the
// gaps its view filters leave (filterGapEvents). spec: { list: metas, settings: the page's run settings (what is
// left out is the page's default), view: the page's view settings }.
const gapAnalysis: ResearchRun = async (spec) => {
  const [G, R, D] = await Promise.all([import("@/lib/gapAnalysis"), import("@/lib/gapAnalysisRun"), import("@/lib/gapAnalysisDefaults")]);
  const s: import("@/lib/gapAnalysisDefaults").GapSettings = { ...D.GAP_DEFAULT_SETTINGS, ...(spec.settings ?? {}), asOf: "" };
  const v: import("@/lib/gapAnalysisDefaults").GapViewSettings = { ...D.GAP_DEFAULT_VIEW, ...(spec.view ?? {}) };
  const out: import("@/lib/gapAnalysisRun").GapRun = { events: [], metas: [], skipped: [], truncated: false };
  await R.gapAnalysisRun({
    targets: (spec.list as any[]).map((m) => ({ ticker: String(m.ticker), name: String(m.name ?? m.ticker) })), s, out, cancel: { current: false }, lanes: SWEEP_LANES,
    detect: async (sym, bars, opts) => G.detectGaps(sym, bars, opts),
  });
  out.metas.sort((a, b) => a.sym.localeCompare(b.sym));
  // pages/GapAnalysis.tsx: the horizon picked, clamped to the bars' four; the gaps the tabs read; the size edges.
  const horizons = D.GAP_HORIZONS[s.freq], hIdx = Math.min(Math.max(0, v.hIdx), horizons.length - 1), h = horizons[hIdx];
  const label = (bars: number) => `${bars}${D.BAR_UNIT[s.freq]}`;
  const filtered = R.filterGapEvents(out.events, v, null, null);
  const edges = D.parseGapEdges(v.unit === "pct" ? v.pctEdges : v.atrEdges);
  const num = (x: unknown) => six(x);
  const rates = (rs: { h: number; rate: number | null; n: number }[]) => rs.map((r) => ({ h: label(r.h), rate: num(r.rate), n: r.n }));
  const bySym = new Map<string, typeof filtered>();
  for (const e of filtered) bySym.set(e.sym, [...(bySym.get(e.sym) ?? []), e]);
  const metaOf = new Map(out.metas.map((m) => [m.sym, m]));
  const rows = [
    ...G.byName(filtered, out.metas, horizons).map((r) => {
      const m = metaOf.get(r.sym)!;
      return {
        ticker: r.sym, bars: m.bars, from: m.firstDate, to: m.lastKey, lastClose: num(m.lastClose), n: r.n, up: r.up, down: r.down, rates: rates(r.rates), everRate: num(r.everRate), medianBars: num(r.medianBars),
        openNow: r.openNow, nearestPct: num(r.nearestPct), avgSize: num(r.avgSize),
        // The Gap log's rows for the name, newest first (the tool shows 500 at most).
        log: [...(bySym.get(r.sym) ?? [])].sort((x, y) => (x.key < y.key ? 1 : x.key > y.key ? -1 : 0)).slice(0, 500).map((e) => ({
          date: e.key, dir: e.dir, sizePct: num(e.sizePct), sizeAtr: num(e.sizeAtr), fillLevel: num(e.fillLevel), filled: e.filled, barsToFill: e.barsToFill, fillKey: e.fillKey, maxFillPct: num(e.maxFillPct), maePct: num(e.maePct),
          fwd: Object.fromEntries(horizons.map((hz, k) => [label(hz), num(e.fwd[k])])), closedWith: e.closedWith, earnings: e.earnings,
        })),
      };
    }),
    ...out.skipped.map((x) => ({ ticker: x.ticker, none: true, why: x.reason })),
  ];
  const cond = G.analyzeConditions(filtered, h, s.freq);
  return {
    rows, asked: (spec.list as any[]).length, truncated: out.truncated, horizon: label(h), horizons: horizons.map(label), gaps: filtered.length, gapsBeforeView: out.events.length,
    summary: R.gapSummaryGroups(filtered, horizons).map((g) => ({ key: g.key, n: g.s.n, filledEver: g.s.filledEver, everRate: num(g.s.everRate), sameBarRate: num(g.s.sameBarRate), rates: rates(g.s.rates), medianBars: num(g.s.medianBars), open: g.s.open, avgSize: num(g.s.avgSize) })),
    timeline: G.timeline(filtered, h).map((r) => ({ ...r, rate: num(r.rate) })),
    bySize: G.bucketTable(filtered, G.makeBuckets(edges, v.unit), v.unit, horizons, v.splitDir).map((b) => ({
      label: b.label, dir: b.dir, n: b.n, rates: rates(b.rates), everRate: num(b.everRate), medianBars: num(b.medianBars), avgMaxFill: num(b.avgMaxFill), avgMae: num(b.avgMae),
      avgFwd: Object.fromEntries(horizons.map((hz, k) => [label(hz), num(b.avgFwd[k])])), ladder: b.ladder ? b.ladder.map(num) : null,
    })),
    conditions: { baseline: num(cond.baseline), baseN: cond.baseN, results: cond.results.map((c) => ({ key: c.def.key, label: c.def.label, gapBar: !!c.def.gapBar, rows: c.rows.map((r) => ({ ...r, rate: num(r.rate), lift: num(r.lift), medianBars: num(r.medianBars) })) })) },
  };
};

// ── Valuation Screener › Attribution, "Study this setup" (components/valuation/AttributionScreenerTab.tsx
// runStudy): the tab's Load on the names given (./adapters.ts attributionInputs, which the nightly screen loads
// through too), then the tab's own request (lib/attributionScreenDefaults attrStudyParams, attrStudyHorizons,
// attrLookbackStart) to its engine (lib/attributionScreen createAttrEngine().study), and the headline's verdict
// (attrStudyVerdict) at the tab's horizon and measure. spec: { list: metas, groupField, basisMode, basisPeriod,
// windowDays, threshold, horizon, measure, lookback, cond, cooldown, edgeOnly }.
//
// Sent: the Stats-by-horizon table for each measure with the all-days baseline, the breakdowns by group and by
// year at the tab's horizon and measure (as its breakdown table reads them), who meets the condition now, and each
// name's own line of the By-name breakdown with its events from the event list (the newest 3,000 of the study,
// 500 a name at most). The day-by-day path and the histogram stay the page's.
const valattrEvaluate: ResearchRun = async (spec) => {
  const [{ attributionInputs }, { createAttrEngine }, D] = await Promise.all([import("./adapters"), import("@/lib/attributionScreen"), import("@/lib/attributionScreenDefaults")]);
  const names: string[] = (spec.list as any[]).map((x) => x.ticker);
  const { inputs, skipped } = await attributionInputs(names, spec);
  const none = skipped.map((ticker) => ({ ticker, none: true, why: "no price and estimate history on this basis longer than the window" }));
  if (!inputs.length) return { rows: none, asked: names.length, loaded: 0, events: 0, names: 0, horizons: D.attrStudyHorizons(spec.horizon), horizon: spec.horizon, measure: spec.measure };
  const eng = createAttrEngine();
  eng.load(inputs);
  const res = eng.study(D.attrStudyParams({
    windowDays: spec.windowDays, threshold: spec.threshold, cond: spec.cond, horizons: D.attrStudyHorizons(spec.horizon),
    cooldown: spec.cooldown, edgeOnly: spec.edgeOnly, startDate: D.attrLookbackStart(spec.lookback),
  }));
  // The tab's StudyPanel: the horizon's place among the study's, the first when it isn't one of them.
  const hIdx = Math.max(0, res.horizons.indexOf(spec.horizon)), m = spec.measure as keyof typeof res.stats;
  const full = (x: any) => (x ? { n: x.n, mean: six(x.mean), median: six(x.median), p25: six(x.p25), p75: six(x.p75), hit: six(x.hit), t: six(x.t), tClust: six(x.tClust) } : null);
  const lite = (x: any) => (x ? { n: x.n, mean: six(x.mean), median: six(x.median), hit: six(x.hit) } : null);
  const measures = D.ATTR_MEASURES.map((x) => x.key);
  const breakdown = (rows: typeof res.byGroup) => rows.map((r) => ({ key: r.key, n: r.n, lastDate: r.lastDate, stat: lite(r.stats[m][hIdx]) }));
  const byTicker = new Map(res.byTicker.map((r) => [r.key, r]));
  const firing = new Map(res.firingNow.map((f) => [f.ticker, f]));
  const verdict = D.attrStudyVerdict(res.stats[m]?.[hIdx] ?? null, res.baseline[m]?.[hIdx] ?? null);
  return {
    asked: names.length, loaded: inputs.length, maxDate: res.maxDate, horizons: res.horizons, horizon: res.horizons[hIdx], measure: spec.measure,
    events: res.nEvents, names: res.nTickers, firstDate: res.firstDate, lastDate: res.lastDate, eventsListed: res.events.length,
    verdict: { label: verdict.label, help: verdict.help },
    stats: Object.fromEntries(measures.map((k) => [k, res.stats[k].map(full)])), baseline: Object.fromEntries(measures.map((k) => [k, res.baseline[k].map(full)])),
    byGroup: breakdown(res.byGroup), byYear: breakdown(res.byYear),
    firingNow: res.firingNow.map((f) => ({ ticker: f.ticker, group: f.group, date: f.date, days: f.days, stale: f.stale, tot: six(f.tot), mult: six(f.mult), est: six(f.est) })),
    rows: [
      ...inputs.map((inp: any) => {
        const b = byTicker.get(inp.ticker), f = firing.get(inp.ticker), evs = res.events.filter((e) => e.ticker === inp.ticker);
        return {
          ticker: inp.ticker, group: inp.group, basis: inp.basis, bars: inp.dates.length, from: inp.dates[0], to: inp.dates[inp.dates.length - 1],
          n: b?.n ?? 0, lastDate: b?.lastDate ?? null, stat: b ? lite(b.stats[m][hIdx]) : null,
          firing: f ? { days: f.days, stale: f.stale, tot: six(f.tot), mult: six(f.mult), est: six(f.est) } : null,
          listed: evs.length,
          log: evs.slice(0, 500).map((e) => ({ date: e.date, state: e.state, tot: six(e.tot), mult: six(e.mult), est: six(e.est), fwd: Object.fromEntries(res.horizons.map((h, k) => [h, six(e.fwd[m][k])])) })),
        };
      }),
      ...none,
    ],
  };
};


// ── Range optimizer (/range-optimizer): lib/rangeEngine's runs, each as the page builds it (the bars, the indicator
// features and the search's payload), then lib/rangeSearch runRangeSearch. spec: { list: metas, settings: the search's
// settings (RangeSingleSettings without the input and the indicators), inputSelection?, pool?, combinedBasket?, top }.
// - a name each (the page's Single, rangeSingleRun), or the names as one pool (its Pool and Basket › each,
//   rangePoolItems);
// - a pair each (its Pair, rangePairRun: the ratio of the legs' prices), or the pairs as one pool (its Pair Combo,
//   rangePairComboItems);
// - the names as one basket (its Basket › combined, rangeBasketRun).
// The indicators are the six the page opens with (lib/rangeEngine defaultIndicators), or those asked (`activeIndicators`,
// the page's own Indicator objects: lib/rangeDefaults rangeIndicatorsOf). The input is the close unless a
// metric or another price series is asked (the page's Input Series), which a name and a pool of names read.
const range: ResearchRun = async (spec) => {
  const [eng, search, input, ds] = await Promise.all([import("@/lib/rangeEngine"), import("@/lib/rangeSearch"), import("@/lib/inputSeriesSelector"), import("@/lib/dataService")]);
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const activeIndicators: any[] = spec.activeIndicators ?? eng.defaultIndicators();
  const inputSelection = spec.inputSelection ?? input.DEFAULT_INPUT_SELECTION;
  const settings = { ...spec.settings, inputSelection, activeIndicators };
  const list = spec.list as any[];
  const band = (b: any) => ({
    parts: (b.parts as any[]).map((x) => x.display), hits: b.hits, winRate: six(b.winRate), meanReturn: six(b.meanReturn), medianReturn: six(b.medianReturn),
    lift: six(b.lift), tStat: six(b.tStat), lastDate: b.lastDate ?? null, currentlyIn: !!b.currentlyIn,
    ...(b.oosHits != null ? { oosHits: b.oosHits, oosMean: six(b.oosMean), oosLift: six(b.oosLift), oosWinRate: six(b.oosWinRate) } : {}),
  });
  const found = (r: any, now?: { longs: Map<number, string[]>; shorts: Map<number, string[]> }) => ({
    features: activeIndicators.map((i) => i.label), swept: r.totalBuckets,
    baselineMean: six(r.baselineMean), baselineN: r.baselineN, walkForward: !!r.walkForward,
    ...(r.walkForward ? { oosBaselineMean: six(r.oosBaselineMean), oosBaselineN: r.oosBaselineN ?? null } : {}),
    longsFound: r.longs.length, shortsFound: r.shorts.length,
    // In a pool, the names (or pairs) whose newest bar is in the band: the page's "Tickers now" (longsByTicker), keyed by
    // the band's place in the list.
    longs: r.longs.slice(0, top).map((b: any, i: number) => ({ ...band(b), ...(now ? { namesNow: now.longs.get(i) ?? [] } : {}) })),
    shorts: r.shorts.slice(0, top).map((b: any, i: number) => ({ ...band(b), ...(now ? { namesNow: now.shorts.get(i) ?? [] } : {}) })),
  });
  if (spec.pool) {
    // One search over every dataset (the page's Pool, Basket › each and Pair Combo): no walk-forward split.
    const pairs = list.some((m) => m.pairA);
    const items = pairs
      ? await eng.rangePairComboItems(list.map((m) => ({ a: m.pairA, b: m.pairB, label: m.ticker })), activeIndicators, await ds.getDates())
      : await eng.rangePoolItems(list.map((m) => m.ticker), { inputSelection, freqMode: settings.freqMode, activeIndicators });
    const kept = new Set(items.map((x) => x.ticker));
    // A name (pair) the page leaves out of the pool: too little history, or no prices (no ratio).
    const left = list.filter((m) => !kept.has(m.ticker)).map((m) => ({ ticker: m.ticker, none: true }));
    if (!items.length) return { rows: left, asked: list.length };
    const r = search.runRangeSearch(eng.rangePoolPayload(items, settings, pairs ? 252 : eng.rangeWarmup(settings.freqMode)));
    const firsts = items.map((x) => x.dates[0]).filter(Boolean).sort(), lasts = items.map((x) => x.dates.at(-1)!).filter(Boolean).sort();
    return { rows: [{
      ticker: "POOL", pool: items.map((x) => x.ticker), bars: items.reduce((n, x) => n + x.closes.length, 0), from: firsts[0] ?? null, to: lasts.at(-1) ?? null,
      ...found(r, { longs: new Map(r.longsByTicker ?? []), shorts: new Map(r.shortsByTicker ?? []) }),
    }, ...left], asked: list.length };
  }
  const dates = list.some((m) => m.pairA) ? await ds.getDates() : [];
  // One at a time: a search is CPU on this thread.
  const rows = await boundedMap(list, async (meta) => {
    let run: { dates: string[]; payload: any };
    // The page's own message for a name, pair or basket with no prices or too little history.
    try {
      run = meta.pairA ? await eng.rangePairRun(meta.pairA, meta.pairB, settings, dates)
        : spec.combinedBasket ? await eng.rangeBasketRun(spec.combinedBasket, settings)
        : await eng.rangeSingleRun(meta.ticker, settings);
    } catch (e: any) { return { ticker: meta.ticker, none: true, why: String(e?.message ?? e) }; }
    const r = search.runRangeSearch(run.payload);
    return { ticker: meta.ticker, bars: run.dates.length, from: run.dates[0] ?? null, to: run.dates.at(-1) ?? null, ...found(r) };
  }, { concurrency: 1 });
  return { rows, asked: list.length };
};

// ── Pair optimizer (/pair-optimizer): lib/pairOptEngine runPairAnalysis (the page's own analysis of one pair) +
// lib/pairSweep runPairSweep, over the pairs the page's scan reads (scanPairsOf) or the one pair of its manual mode.
// spec: { list: metas with their classification, settings: the page's state a run reads, maxPairs }.
// A pair's "buy" is long the first leg and short the second: outcomes are read on that hedged price.
const pairOpt: ResearchRun = async (spec) => {
  const [eng, sw, gd] = await Promise.all([import("@/lib/pairOptEngine"), import("@/lib/pairSweep"), import("@/lib/fetchGlobalDates")]);
  const dates = await gd.fetchGlobalDates();
  const st = spec.settings, list = spec.list as any[];
  const keep = Math.max(1, Math.min(100, Number(spec.maxPairs) || 20));
  const manual = st.mode === "manual";
  if (manual && list.length !== 2) throw new Error(`one pair is two names, and ${list.length} were given`);
  const pairs: [string, string][] = manual ? [[list[0].ticker, list[1].ticker]] : eng.scanPairsOf(list, st.groupBy);
  // No saved basket is a leg here; the sweep runs on this thread.
  const ctx = { baskets: [] as any[], sweep: async (p: any) => sw.runPairSweep(p) };
  const band = st.returnMode === "band" ? { minReturn: st.bandMin, maxReturn: st.bandMax } : null;
  const read = await boundedMap(pairs, async ([a, b]) => ({
    a, b, r: await eng.runPairAnalysis(ctx, a, b, st.selectedMetric, dates, st.targetReturn, st.buyThreshold, st.sellThreshold, band, st.spreadMethod, st.signalType, st.frequency),
  }), { concurrency: SWEEP_LANES });
  // As the page: a scan keeps the pairs that scored, the one pair of manual mode is kept whatever it scored; best first.
  const kept = read.filter((x) => x.r && (manual || x.r.compositeScore > 0)).map((x, i) => ({ x, i }))
    .sort((p, q) => q.x.r!.compositeScore - p.x.r!.compositeScore || p.i - q.i).map((p) => p.x);
  const way = st.signalType === "reversion" ? "reversion" : "breakout";
  const side = (category: string, label: string, summary: any, direction: string) => ({ ...sideOf({ category, label, summary, composite: { score: summary?.score ?? 0, bestHorizon: summary?.bestHorizon ?? null } }), direction });
  const rows: any[] = kept.slice(0, keep).map(({ a, b, r }) => ({
    ticker: `${a}/${b}`, legA: a, legB: b, score: r!.compositeScore, bestWindow: r!.bestWindow, bestHorizon: r!.bestHorizon,
    halfLife: six(r!.halfLife), adfPValue: six(r!.adfPValue), hurst: six(r!.hurstExponent),
    sides: [
      side(`buy_${way}`, `Buy (${way})`, r!.buySummary, "buy"), side(`sell_${way}`, `Sell (${way})`, r!.sellSummary, "sell"),
      ...(r!.buyRevSummary ? [side("buy_reversion", "Buy (reversion)", r!.buyRevSummary, "buy")] : []),
      ...(r!.sellRevSummary ? [side("sell_reversion", "Sell (reversion)", r!.sellRevSummary, "sell")] : []),
    ],
  }));
  // The page shows nothing for a pair it can't read, and doesn't say which of its reasons it was.
  if (manual && !kept.length) rows.push({ ticker: `${pairs[0][0]}/${pairs[0][1]}`, none: true, why: `the page has no result for this pair on ${st.selectedMetric}: a leg without the metric or prices, under 100 days both legs have, or too few bars for any window` });
  return { rows, asked: list.length, summary: { pairs: pairs.length, read: read.length, scored: kept.length, groupBy: manual ? null : st.groupBy } };
};

// ── Fractal Trendline backtest (/auto-trendline-backtest): lib/autoTrendlineEngine atlScanItem, the page's own
// scan of one name (the nightly screen's adapter calls it too). spec: { list, settings: what the page hands
// atlScanItem less the input series, primaryHorizon, top }. A row is one fractal length and one kind of cross.
const autoTrendlineBt: ResearchRun = async (spec) => {
  const [eng, input] = await Promise.all([import("@/lib/autoTrendlineEngine"), import("@/lib/inputSeriesSelector")]);
  const top = Math.max(1, Math.min(50, Number(spec.top) || 3));
  const h = String(spec.primaryHorizon);
  // The input the page opens on: the name's own price.
  const st = { ...spec.settings, inputSelection: input.DEFAULT_INPUT_SELECTION };
  // The page's opening order: the share that went the trade's way at the horizon, highest first. A row with no
  // completed outcome there goes last; equal rows keep the scan's order (lengths as given, kinds in the page's).
  const rate = (r: any) => (Number.isFinite(r.hitRate?.[h]) ? r.hitRate[h] : -Infinity);
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    let r: Awaited<ReturnType<typeof eng.atlScanItem>>;
    // As the page: a name it can't scan is skipped with the scan's own reason.
    try { r = await eng.atlScanItem({ ticker: meta.ticker, name: meta.name }, st, { globalDates: [], baskets: [] }); } catch (e: any) { return { ticker: meta.ticker, none: true, why: String(e?.message ?? "error") }; }
    if ("skip" in r) return { ticker: meta.ticker, none: true, why: r.skip };
    // The page lists nothing for a name none of whose cross kinds came often enough, and doesn't say so.
    if (!r.rows.length) return { ticker: meta.ticker, none: true, why: `no kind of cross came ${st.minSignals} times or more` };
    const ranked = r.rows.map((x, i) => ({ x, i })).sort((p, q) => rate(q.x) - rate(p.x) || p.i - q.i).map((p) => p.x);
    const per = (v: Record<string, number>) => Object.fromEntries(eng.HORIZONS.map((z) => [z.label, six(v?.[z.label])]));
    return {
      ticker: meta.ticker, swept: st.nValues.length * st.enabledKinds.length, found: r.rows.length, horizon: h,
      lines: ranked.slice(0, top).map((x) => ({
        n: x.n, kind: x.kind, direction: x.direction, count: x.count, nUsed: x.nUsed, hitRate: per(x.hitRate), avgReturn: per(x.avgReturn), medReturn: per(x.medReturn),
        lastSignalDate: x.lastSignalDate || null, barsSinceLast: x.barsSinceLast,
      })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── PCA (/pca): the page's three runs, moved out of the page: its workbook-sized run (lib/pcaRun pcaWorkbookRun:
// Fundamentals, and the return modes, Factors, Clustering and Residual, on price), its run on a metric's changes
// (pcaMetricRun) and its group run (names outside the workbook, or more than the page's own eigensolve takes:
// pcaGroupGiven, lib/pcaGroupRun pcaGroupCompute, pcaGroupResult). One run for the whole group, a row a name.
// spec: { list, settings: what the page hands the run; selectedMetrics empty = the metrics the page opens with;
// metric / change: the page's Series when it isn't the price }. The page picks the run as pages/PCA.tsx run does.
const pcaRun: ResearchRun = async (spec) => {
  const [run, ds, dm, df] = await Promise.all([import("@/lib/pcaRun"), import("@/lib/dataService"), import("@shared/derivedMetrics"), import("@/lib/pcaDefaults")]);
  const list = spec.list as any[];
  const book = await ds.getTickers();
  const held = new Set(book.map((t: any) => String(t.ticker).toUpperCase()));
  const names = list.map((m) => m.ticker as string);
  // The page's workbook names (universeTickers), in the order asked.
  const tickers = names.filter((t) => held.has(t.toUpperCase()));
  const offBook = names.filter((t) => !held.has(t.toUpperCase()));
  const st = { ...spec.settings };
  if (st.mode === "fundamentals" && !st.selectedMetrics?.length) {
    // The page's opening choice: the first six of its candidates that the workbook carries (stored or derived).
    const metricSet = new Set<string>();
    for (const t of book as any[]) for (const m of (t.metrics ?? []) as (string | { name: string })[]) metricSet.add(typeof m === "string" ? m : m.name);
    st.selectedMetrics = df.pcaDefaultMetrics(df.DEFAULT_FUNDAMENTAL_METRICS.filter((m: string) => dm.isMetricBacked(m, (x: string) => metricSet.has(x))));
  }
  // The page's choice of run: a metric's changes (workbook names only), else the group run when a name is outside the
  // workbook or there are more than it takes itself, else its workbook-sized run. Fundamentals is always the last.
  const metricRun = st.mode !== "fundamentals" && !!spec.metric;
  const groupRun = st.mode !== "fundamentals" && !metricRun && (offBook.length > 0 || names.length > df.PCA_GROUP_RUN_NAMES);
  let done: Awaited<ReturnType<typeof run.pcaWorkbookRun>>;
  // The page's own refusals (too few names, too few observations, a metric too sparse) are thrown as it words them.
  if (metricRun) {
    const { metricView } = await import("@/lib/metricView");
    done = await run.pcaMetricRun(tickers, metricView(spec.metric, spec.change), st, { sectorByTicker: {}, offBook: offBook.length });
  } else if (groupRun) {
    const [gr, pm, yb] = await Promise.all([import("@/lib/pcaGroupRun"), import("@/lib/pcaMath"), import("@/lib/yahooBars")]);
    const given = await run.pcaGroupGiven(tickers);
    const out = await gr.pcaGroupCompute({
      given, ids: offBook.map((t) => ({ id: t, label: t })),
      since: yb.sinceForWindow(pm.GROUP_PCA_BARS), origin: self.location.origin,
      minObs: st.minObsEff, numComponents: st.numComponents, kClusters: st.kClusters, standardizeMode: st.standardizeMode, mode: st.mode,
      returns: st.weeklyRet ? "weekly" : "daily",
    });
    done = run.pcaGroupResult(out, st, {});
  } else {
    done = await run.pcaWorkbookRun(tickers, st, { sectorByTicker: {} });
  }
  const r = done!.result, k = Math.min(st.numComponents, r.pca.eigenvalues.length);
  const first = (row: number[] | undefined) => Array.from({ length: k }, (_, c) => six(row?.[c]));
  const at = new Map(r.pointLabels.map((t, i) => [t, i]));
  const resid = new Map((r.residuals ?? []).map((x) => [x.ticker, x]));
  // Residual: the page's table opens on the s-score's size, largest first, a name without one last.
  const order = st.mode === "residual"
    ? [...r.pointLabels].map((t, i) => ({ t, i, z: run.absOrNeg(resid.get(t)?.residualZ ?? NaN) })).sort((p, q) => (q.z === p.z ? p.i - q.i : q.z - p.z)).map((p) => p.t)
    : r.pointLabels;
  const rows: any[] = order.map((t) => {
    const i = at.get(t)!, x = resid.get(t);
    return {
      ticker: t, ...(st.mode === "fundamentals" ? { scores: first(r.scatterSource[i]) } : { loadings: first(r.scatterSource[i]) }),
      ...(r.clusters ? { cluster: r.clusters[i] + 1 } : {}),
      ...(x ? { sScore: six(x.residualZ), halfLife: six(x.halfLife), betas: first(x.betas) } : {}),
    };
  });
  const inRun = new Set(r.pointLabels), dropped = new Set(r.dropped);
  // Why a name is out, in the page's words for its notes (the metric's and the group run's).
  const gp = r.report, mt = r.metric;
  const inList = (xs: string[] | undefined, t: string) => !!xs?.includes(t);
  for (const m of list) {
    const t = m.ticker as string;
    if (inRun.has(t)) continue;
    if (!held.has(t.toUpperCase()) && (st.mode === "fundamentals" || metricRun)) {
      rows.push({ ticker: t, none: true, why: st.mode === "fundamentals" ? "not a workbook name: fundamentals reads the workbook" : `not a workbook name: it has no ${mt?.metric ?? spec.metric}` });
    } else if (st.mode === "fundamentals") rows.push({ ticker: t, none: true, why: dropped.has(t) ? "over half its metrics are missing" : "no fundamentals for it" });
    else if (inList(mt?.sparse, t)) rows.push({ ticker: t, none: true, why: `${mt!.metric} updates quarterly or less often, or barely moves` });
    else if (inList(mt?.thin, t)) rows.push({ ticker: t, none: true, why: `${mt!.metric} on fewer than ${Math.round(run.METRIC_MIN_COVERAGE * 100)}% of the common dates` });
    else if (inList(gp?.missing, t)) rows.push({ ticker: t, none: true, why: "no prices" });
    else if (inList(gp?.tooShort, t)) rows.push({ ticker: t, none: true, why: "a short history, which would shrink everyone's window" });
    else if (inList(gp?.stale, t)) rows.push({ ticker: t, none: true, why: "stopped trading" });
    else rows.push({ ticker: t, none: true });
  }
  const sizes: Record<string, number> = {};
  for (const c of r.clusters ?? []) sizes[c + 1] = (sizes[c + 1] ?? 0) + 1;
  return {
    rows, asked: list.length,
    summary: {
      mode: st.mode, run: metricRun ? "metric" : groupRun ? "group" : "workbook", ...(mt ? { metric: mt.label } : {}),
      names: r.pointLabels.length, observations: r.pca.observations.length, from: r.obsDates[0] ?? null, to: r.obsDates.at(-1) ?? null,
      variance: r.pca.varianceExplained.map(six), cumulative: r.pca.cumulativeVariance.map(six), components: k,
      ...(r.clusters ? { clusterSizes: sizes } : {}),
      ...(st.mode === "fundamentals" ? { metrics: r.pca.variables, metricLoadings: r.pca.variables.map((_, v) => first(r.pca.loadings[v])) } : {}),
    },
  };
};

// ── Evaluate: one configuration's record on each name, signal by signal ──────────────────────────────────────────
/** A record as an Evaluate run answers it (lib/backtestResult BacktestResult): the horizons' table, every signal, and
 *  the running total at the page's primary horizon. Returns are percent, hit and win rates fractions, as the page
 *  holds them; the per-signal profiles the Hit Conditions panel reads stay out. */
const recordOf = (r: import("@/lib/backtestResult").BacktestResult) => ({
  signals: r.signalCount, first: r.firstSignalDate, last: r.lastSignalDate,
  horizons: r.rows.map((h) => ({ horizon: h.horizon, count: h.count, hitRate: six(h.hitRate), winRate: six(h.winRate), avgReturn: six(h.avgReturn), medianReturn: six(h.medianReturn), stdReturn: six(h.stdReturn), tStat: six(h.tStat), avgTrough: six(h.avgTrough) })),
  record: r.signals.map((x) => ({ n: x.num, date: x.date, entry: six(x.entryPrice), returns: Object.fromEntries(Object.entries(x.returns).map(([h, v]) => [h, six(v)])), hit: x.hitTarget })),
  total: r.equityCurve.length ? six(r.equityCurve[r.equityCurve.length - 1].cumReturn) : null, totalOver: r.equityCurve.length,
});

/** An Evaluate run on each name of the list, as a page's single-name mode reads one: `one` is the page's moved
 *  handler on a name. No record: the name is said with the page's own note where it wrote one. */
/** What an optimizer page's Evaluate handler is told it reads, in the page's own modes: a pair's row (pairA, pairB)
 *  is its Pair mode on those legs, `combinedBasket` its Basket on "combined" (one row for the whole list), and any
 *  other row one name. `modeKey` is the page's name for its mode. */
const evaluateScope = (spec: any, ticker: string, meta: any, modeKey: string) => {
  const basket: string[] | null = Array.isArray(spec.combinedBasket?.tickers) ? spec.combinedBasket.tickers : null;
  return meta.pairA && meta.pairB ? { [modeKey]: "pair", pairTickerA: meta.pairA, pairTickerB: meta.pairB, selectedTicker: "", basketTickers: [], basketMode: "separate" }
    : basket ? { [modeKey]: "basket", pairTickerA: "", pairTickerB: "", selectedTicker: "", basketTickers: basket, basketMode: "combined" }
    : { [modeKey]: "single", pairTickerA: "", pairTickerB: "", selectedTicker: ticker, basketTickers: [], basketMode: "separate" };
};

const evaluateEach = async (spec: any, one: (ticker: string, dateRange: any, meta: any) => Promise<{ result: import("@/lib/backtestResult").BacktestResult; priceContext: { dates: string[] } } | { note: string } | null>) => {
  const fr = await import("@/lib/forwardReturns");
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const out = await one(meta.ticker, fr.createDateRangeFromPreset(spec.datePreset), meta);
    if (!out) return { ticker: meta.ticker, none: true };
    if ("note" in out) return { ticker: meta.ticker, none: true, why: out.note };
    const d = out.priceContext.dates;
    return { ticker: meta.ticker, bars: d.length, from: d[0] ?? null, to: d[d.length - 1] ?? null, ...recordOf(out.result) };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// RSI Regime (/rsi-regime), Evaluate: lib/rsiRegimeEvaluate rsiEvaluateRun, the page's own handler moved out, on each
// name as the page's single-name mode reads one. spec: { list: metas, datePreset, settings: the Evaluate tab's state }.
const rsiEvaluate: ResearchRun = async (spec) => {
  const [ev, input] = await Promise.all([import("@/lib/rsiRegimeEvaluate"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.rsiEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "runMode") as { runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    filteredByUniverse: [], baskets: [],
    // `inputMetric`: the page's Input Series on a workbook metric.
    inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency,
    evalSignalMode: s.evalSignalMode, evalRsiPeriod: s.evalRsiPeriod, evalOsLevel: s.evalOsLevel, evalObLevel: s.evalObLevel, evalSide: s.evalSide, targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// Slow Stochastic (/slow-stoch-optimizer), Evaluate: lib/slowStochEvaluate slowStochEvaluateRun.
// spec: { list: metas, datePreset, settings: the Evaluate tab's state }.
const slowStochEvaluate: ResearchRun = async (spec) => {
  const [ev, eng, input] = await Promise.all([import("@/lib/slowStochEvaluate"), import("@/lib/slowStochEngine"), import("@/lib/optimizerInputSeries")]);
  // `inputMetric`: the page's Input Series on a workbook metric.
  const s = spec.settings, inputSelection = s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection;
  return evaluateEach(spec, (ticker, dateRange, meta) => {
    const scope = evaluateScope(spec, ticker, meta, "mode") as { mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string };
    return ev.slowStochEvaluateRun({
    ...scope, filteredTickers: [], baskets: [],
    inputSelection, dateRange, freqKey: s.freqKey, hourlyRun: s.hourlyRun === true, runMetric: eng.slowStochRunMetric({ mode: scope.mode, inputSelection } as any, scope.basketMode === "combined"), stochCloseOnly: s.stochCloseOnly,
    evalSignalKind: s.evalSignalKind, evalKLength: s.evalKLength, evalSmoothK: s.evalSmoothK, evalSmoothD: s.evalSmoothD, evalOBThr: s.evalOBThr, evalOSThr: s.evalOSThr, evalSide: s.evalSide,
    targetReturn: s.targetReturn, minHold: s.minHold,
    });
  });
};

// TVA (/tva-optimizer), Evaluate: lib/tvaEvaluate tvaEvaluateRun. Same spec.
const tvaEvaluate: ResearchRun = async (spec) => {
  const [ev, idf] = await Promise.all([import("@/lib/tvaEvaluate"), import("@/lib/optimizerInputDefaults")]);
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.tvaEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "runMode") as { runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    filteredAllTickers: [], baskets: [],
    // `priceSeries`: the page's Input Series on another price series, read on a single name's bars.
    inputSelection: idf.priceSeriesInput(s.priceSeries ?? "close"), dateRange, resampleMode: s.resampleMode,
    length: s.length, smo: s.smo, mult: s.mult, threshold: s.threshold, signalType: s.signalType, evalSide: s.evalSide, targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// Oscillators (/oscillators), Evaluate: lib/oscillatorsEvaluate oscEvaluateRun, on the price itself (no metric). Same spec.
const oscEvaluate: ResearchRun = async (spec) => {
  const ev = await import("@/lib/oscillatorsEvaluate");
  const s = spec.settings;
  // A pair's row (pairA, pairB) is the page's Pair mode on those legs; the page's Evaluate has no combined basket.
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.oscEvaluateRun({
    ...(meta.pairA && meta.pairB ? { mode: "pair", pairTickerA: meta.pairA, pairTickerB: meta.pairB, selectedTicker: "" } : { mode: "single", pairTickerA: "", pairTickerB: "", selectedTicker: ticker }),
    filteredAllTickers: [],
    // `runMetric`: the page's Input Series on a workbook metric.
    dateRange, frequency: s.frequency, ht: s.ht, hourlyRun: s.hourlyRun === true, runMetric: s.runMetric ?? null, closeOnlyRun: s.closeOnlyRun,
    subMode: s.subMode, stochSignalMode: s.stochSignalMode, stochK: s.stochK, stochSmoothK: s.stochSmoothK, stochSmoothD: s.stochSmoothD, stochOS: s.stochOS, stochOB: s.stochOB,
    ewoFast: s.ewoFast, ewoSlow: s.ewoSlow, ewoThreshPct: s.ewoThreshPct, evalSide: s.evalSide, targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// ROC (/roc-optimizer), Evaluate: lib/rocEvaluate rocEvaluateRun. Same spec. A pair is the page's Pair mode on its
// legs, a basket its Basket on "combined" (the index of the names typed in: no saved basket's own weights).
const rocEvaluate: ResearchRun = async (spec) => {
  const [ev, input] = await Promise.all([import("@/lib/rocEvaluate"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.rocEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "mode") as { mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    filteredByUniverse: [], userBaskets: [],
    // `inputMetric`: the page's Input Series on a workbook metric.
    inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency, timeframeMode: s.timeframeMode, hourlyRun: s.hourlyRun === true,
    signalType: s.signalType, period: s.period, slowPeriod: s.slowPeriod, threshold: s.threshold, slopeLookback: s.slopeLookback, evalSide: s.evalSide, targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// HARSI (/harsi-optimizer), Evaluate: lib/harsiEvaluate harsiEvaluateRun. Same spec; `inputMetric`: the page's
// Input Series on a workbook metric.
const harsiEvaluate: ResearchRun = async (spec) => {
  const [ev, eng, input] = await Promise.all([import("@/lib/harsiEvaluate"), import("@/lib/harsiEngine"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings, inputSelection = s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection;
  return evaluateEach(spec, (ticker, dateRange, meta) => {
    const scope = evaluateScope(spec, ticker, meta, "runMode") as { runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string };
    return ev.harsiEvaluateRun({
    ...scope, filteredByUniverse: [], baskets: [],
    inputSelection, dateRange, resampleMode: s.resampleMode, hourlyRun: s.hourlyRun === true, runMetric: eng.harsiRunMetric({ runMode: scope.runMode, inputSelection } as any, scope.basketMode === "combined"),
    candleSmoothing: s.candleSmoothing, rsiSmoothed: s.rsiSmoothed, stochFit: s.stochFit,
    evalSignalKind: s.evalSignalKind, evalCandleLen: s.evalCandleLen, evalRsiLen: s.evalRsiLen, evalStochLen: s.evalStochLen, evalSmoothK: s.evalSmoothK, evalSmoothD: s.evalSmoothD,
    evalObThreshold: s.evalObThreshold, evalOsThreshold: s.evalOsThreshold, evalConfirmation: s.evalConfirmation, evalCompositeLookback: s.evalCompositeLookback, evalSide: s.evalSide,
    targetReturn: s.targetReturn, minHold: s.minHold,
    });
  });
};

// Z-Score (/z-optimizer), Evaluate: lib/zscoreEvaluate zEvaluateRun. Same spec.
const zEvaluate: ResearchRun = async (spec) => {
  const ev = await import("@/lib/zscoreEvaluate");
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.zEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "mode") as { mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    tickers: [], baskets: [],
    selectedMetric: s.selectedMetric, dateRange, frequency: s.frequency, freqKey: s.freqKey,
    transform: s.transform, evalFracDiffD: s.evalFracDiffD, evalSignalType: s.evalSignalType, evalWindow: s.evalWindow, evalThreshold: s.evalThreshold, evalSide: s.evalSide,
    targetReturn: s.targetReturn, evalHold: s.evalHold,
  }));
};

// Momentum (/momentum), Evaluate: lib/momentumEvaluate momEvaluateRun, on the price or (`inputMetric`) the page's
// Input Series on a workbook metric. Same spec.
const momEvaluate: ResearchRun = async (spec) => {
  const [ev, input] = await Promise.all([import("@/lib/momentumEvaluate"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.momEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "runMode") as { runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    filteredByUniverse: [], baskets: [],
    inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency, freqKey: s.freqKey, rollAdj: s.rollAdj,
    signalMode: s.signalMode, momentumLookback: s.momentumLookback, evalThreshold: s.evalThreshold, evalRevLookback: s.evalRevLookback, evalRevMetric: s.evalRevMetric, evalSide: s.evalSide,
    targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// Combo (/combo-optimizer), Evaluate: lib/comboEvaluate comboEvaluateRun, with the page's own triggers and filters, on
// the price or (`inputMetric`) the page's Input Series on a workbook metric. Same spec.
const comboEvaluate: ResearchRun = async (spec) => {
  const [ev, sw, input] = await Promise.all([import("@/lib/comboEvaluate"), import("@/lib/comboSweep"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings, allTriggers = sw.buildTriggers(), allFilters = sw.buildFilters();
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.comboEvaluateRun({
    allTriggers, allFilters, evalTriggerKey: s.evalTriggerKey, evalFilterKeys: s.evalFilterKeys, evalDirection: s.evalDirection,
    ...(evaluateScope(spec, ticker, meta, "runMode") as { runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    filteredAllTickers: [], baskets: [],
    inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency, targetReturn: s.targetReturn, minHold: s.minHold, horizon: s.horizon,
  }));
};

// MA Cross (/ma-crossover), Evaluate: lib/maCrossEvaluate maCrossEvaluateRun, on the price itself and its own returns
// (the page's Relative basis reads the workbook's classes: it stays the page's). Same spec.
const maCrossEvaluate: ResearchRun = async (spec) => {
  const [ev, input] = await Promise.all([import("@/lib/maCrossEvaluate"), import("@/lib/optimizerInputSeries")]);
  const s = spec.settings;
  return evaluateEach(spec, (ticker, dateRange, meta) => ev.maCrossEvaluateRun({
    ...(evaluateScope(spec, ticker, meta, "mode") as { mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),
    tickers: [], baskets: [],
    // `inputMetric`: the page's Input Series on a workbook metric.
    inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency, returnBasis: s.returnBasis, peerLevel: s.peerLevel,
    signalType: s.signalType, maType: s.maType, evalSlowMaType: s.evalSlowMaType, evalFastPeriod: s.evalFastPeriod, evalSlowPeriod: s.evalSlowPeriod, evalMidPeriod: s.evalMidPeriod, evalWithPrice: s.evalWithPrice,
    legA: s.legA, legB: s.legB, signalFamily: s.signalFamily, slopeLookback: s.slopeLookback, indicatorSource: s.indicatorSource, indicatorSourcePeriod: s.indicatorSourcePeriod,
    framaFC: s.framaFC, framaSC: s.framaSC, t3Vf: s.t3Vf, almaOffset: s.almaOffset, almaSigma: s.almaSigma, evalSide: s.evalSide, targetReturn: s.targetReturn, minHold: s.minHold,
  }));
};

// Dual MA (/dual-ma-optimizer), Evaluate: lib/dualMaEvaluate dualMaEvaluateRun, a backtest trade by trade, on the page's
// own date range (every bar since 2000). spec: { list: metas, settings: the Evaluate tab's state }. The page shows
// nothing where the run fails on a name: so here.
const dualMaEvaluate: ResearchRun = async (spec) => {
  const [ev, input, idf] = await Promise.all([import("@/lib/dualMaEvaluate"), import("@/lib/optimizerInputSeries"), import("@/lib/optimizerInputDefaults")]);
  const s = spec.settings, dateRange = (input as any).createDateRange();
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    // `combinedBasket`: the page's Basket on "combined" (its Evaluate has no pair); `inputMetric` or `priceSeries`:
    // its Input Series.
    const basket: string[] | null = Array.isArray(spec.combinedBasket?.tickers) ? spec.combinedBasket.tickers : null;
    const out = await ev.dualMaEvaluateRun({
      ...(basket ? { mode: "basket", selectedTicker: "", basketTickers: basket, basketMode: "combined" } : { mode: "single", selectedTicker: meta.ticker, basketTickers: [], basketMode: "separate" }),
      evalTicker: "", filteredTickers: [], baskets: [],
      inputSelection: s.inputMetric && !basket ? { kind: "workbook", metric: s.inputMetric } : !basket ? idf.priceSeriesInput(s.priceSeries ?? "close") : input.defaultInputSelection, dateRange, frequency: s.frequency,
      biasMAType: s.biasMAType, biasLen: s.biasLen, triggerMAType: s.triggerMAType, triggerLen: s.triggerLen, slopeMethod: s.slopeMethod, slopeLookback: s.slopeLookback, slopeMinPct: s.slopeMinPct, allowShort: s.allowShort,
    }).catch(() => null);
    if (!out) return { ticker: meta.ticker, none: true };
    const d = out.dates, st = out.result.stats;
    return {
      ticker: meta.ticker, bars: d.length, from: d[0] ?? null, to: d[d.length - 1] ?? null,
      stats: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, typeof v === "number" && Number.isFinite(v) ? six(v) : null])),
      // The trades oldest first, each on its bars' own dates. Returns are fractions, as the page holds them.
      trades: out.result.trades.map((t, i) => ({ n: i + 1, side: t.side, entry: d[t.entryIdx] ?? null, exit: d[t.exitIdx] ?? null, entryPrice: six(t.entryPrice), exitPrice: six(t.exitPrice), bars: t.bars, ret: six(t.ret) })),
    };
  }, { concurrency: SWEEP_LANES });
  return { rows, asked: (spec.list as any[]).length };
};

// ── Universal Hit-Rate (/universal-screener): the page's Run on single names, lib/universalSweep runUniversalSweep,
// with the settings as the page resolves them (none picked = its default signals). The answer is the library the
// page would then hold, slim as its "Alert me" keeps it (the nightly re-detection reads these fields); `full` keeps
// each setup's every horizon and its recent signal dates, which the page's table shows (the hub's Evaluate). No
// worker here: the sweep's pool runs each name on this thread, as the page's does where a worker won't start.
const universalSweep: ResearchRun = async (spec) => {
  const [US, CAT] = await Promise.all([import("@/lib/universalSweep"), import("@/lib/universalSignalCatalog")]);
  const tickers: string[] = Array.isArray(spec.tickers) ? spec.tickers.map(String) : [];
  if (!tickers.length) throw new Error("no names to sweep");
  const st = spec.settings as import("@/lib/universalSweepDefaults").SweepSettings;
  if (st.mode !== "single") throw new Error("the sweep here is single names: pairs run on the page");
  const known = new Set(CAT.UNIVERSAL_SIGNAL_CATALOG.map((x) => x.id));
  const bad = st.enabledSignalIds.filter((id) => !known.has(id));
  if (bad.length) throw new Error(`not a signal the screener has: ${bad.slice(0, 5).join(", ")}; its signals are ${[...known].join(", ")}`);
  // pages/UniversalScreener.tsx resolvedSettings.
  const settings = { ...st, enabledSignalIds: st.enabledSignalIds.length > 0 ? st.enabledSignalIds : CAT.defaultEnabledSignalIds() };
  const rows = await US.runUniversalSweep({
    tickers, pairList: [], settings, onProgress: () => {}, onRows: () => {}, cancelRef: { current: false },
    priceOnly: new Set<string>(Array.isArray(spec.priceOnly) ? spec.priceOnly.map(String) : []),
  });
  return { rows: spec.full ? rows : rows.map((r) => ({ ...r, allHorizons: [], recentSignalDates: [] })), settings, names: tickers.length, signals: settings.enabledSignalIds.length };
};

export const RESEARCH: Record<string, ResearchRun> = {
  "research-rsi-evaluate": rsiEvaluate,
  "research-slow-stoch-evaluate": slowStochEvaluate,
  "research-tva-evaluate": tvaEvaluate,
  "research-oscillators-evaluate": oscEvaluate,
  "research-roc-evaluate": rocEvaluate,
  "research-harsi-evaluate": harsiEvaluate,
  "research-zscore-evaluate": zEvaluate,
  "research-momentum-evaluate": momEvaluate,
  "research-combo-evaluate": comboEvaluate,
  "research-ma-cross-evaluate": maCrossEvaluate,
  "research-dual-ma-evaluate": dualMaEvaluate,
  "research-universal-sweep": universalSweep,
  "research-ma-cross": maCross,
  "research-rsi-regime": rsiRegime,
  "research-oscillators": oscillators,
  "research-roc": roc,
  "research-roc-grid": rocGrid,
  "research-slow-stoch": slowStoch,
  "research-tva": tva,
  "research-dual-ma": dualMa,
  "research-harsi": harsi,
  "research-zscore": zscore,
  "research-momentum": momentum,
  "research-combo": combo,
  "research-ma-slope": maSlope,
  "research-ma-slope-shootout": maSlopeShootout,
  "research-ma-slope-evaluate": maSlopeEvaluate,
  "research-scanner-evaluate": scannerEvaluate,
  "research-fib-evaluate": fibEvaluate,
  "research-gap-evaluate": gapAnalysis,
  "research-valattr-evaluate": valattrEvaluate,
  "research-range": range,
  "research-pair-opt": pairOpt,
  "research-auto-trendline": autoTrendlineBt,
  "research-pca": pcaRun,
  "research-chart-state": chartState,
  "research-wall-tiles": wallTiles,
  "research-wall-order": wallOrder,
  "research-wall-indicators": wallIndicators,
  "research-daily-group": dailyGroupRun,
};
