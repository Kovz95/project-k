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
  const [eng, { runMaSweep }, ds, fr, input] = await Promise.all([
    import("@/lib/maCrossEngine"), import("@/lib/maSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries"),
  ]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: null, sweep: async (p) => runMaSweep(p) });
    // Too little history (under a year of bars) or no prices: said, not dropped.
    if (!slot) return { ticker: meta.ticker, none: true };
    const configs = [...(slot.configs as any[])].sort((a, b) => (b?.bestScore ?? 0) - (a?.bestScore ?? 0));
    return {
      ticker: slot.ticker, swept: configs.length, bestCategory: slot.bestCategory, bestScore: slot.bestScore,
      bars: slot.priceContext?.prices?.length ?? null, from: slot.priceContext?.dates?.[0] ?? null, to: slot.priceContext?.dates?.at?.(-1) ?? null,
      // On the relative basis: whether the name had a peer group to be read against (without one its returns are its own).
      ...(settings.returnBasis === "relative" ? { peers: ((slot.priceContext?.benchmarkPrices ?? []) as number[]).some((v) => Number.isFinite(v)) } : {}),
      configs: configs.slice(0, top).map((c) => ({
        label: c.configLabel, config: c.config, best: c.bestCategory, score: c.bestScore,
        sides: (c.categories as any[]).map(sideOf),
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
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const directionOf = (cat: string) => (sw.RSI_CATEGORIES as Record<string, { direction: string }>)[cat]?.direction ?? null;
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const r = await eng.runRsiRegimeItem(meta, settings, null, { dates, combinedBasket: null, sweep: async (p) => sw.runRsiRegimeSweep(p) });
    const slot = r?.slot;
    if (!slot) return { ticker: meta.ticker, none: true };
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
  const [eng, run, pool, ds, fr] = await Promise.all([
    import("@/lib/oscillatorsEngine"), import("@/lib/oscillatorsRun"), import("@/lib/workerPool"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const allDates = await ds.getDates();
  const dateRange = fr.createDateRangeFromPreset(spec.datePreset);
  const s = spec.settings;
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  // The EWO's kernels hold a name's whole grid while they run (about 22,000 configurations): one name at a time.
  const lanes = spec.family === "ewo" ? 1 : SWEEP_LANES;
  const rows = await boundedMap(spec.list as any[], async (meta) => {
    const none = { ticker: meta.ticker, none: true };
    const priceData = await eng.fetchOscTickerData(meta.ticker, allDates, { pairTickerA: "", pairTickerB: "", dateRange });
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
  const settings = { ...spec.settings, dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: input.defaultInputSelection };
  const top = Math.max(1, Math.min(50, Number(spec.top) || 5));
  const directionOf = (cat: string) => (meta.SIGNAL_META as Record<string, { direction?: string }>)[cat]?.direction ?? null;
  const rows = await boundedMap(spec.list as any[], async (m) => {
    const slot = await eng.runRocItem(m, settings, { dates, combinedBasket: null, sweep: async (p) => sw.runRocSweep(p) });
    if (!slot) return { ticker: m.ticker, none: true };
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

// ── A saved chart's state (Charts › My Charts): lib/savedChart buildSavedChart, which lays out the panes as a view
// does, reads each indicator by Open in Charts' rule and puts it on the price pane by the hand-off's apply. Not a
// backtest: it is here because those are the page's own modules, and this is the thread that runs them. Nothing is
// read from the site and nothing is saved here: the connector's save_chart posts the state it gets back.
// spec: lib/savedChart SavedChartSpec.
const chartState: ResearchRun = async (spec) => (await import("@/lib/savedChart")).buildSavedChart(spec);

export const RESEARCH: Record<string, ResearchRun> = {
  "research-ma-cross": maCross,
  "research-rsi-regime": rsiRegime,
  "research-oscillators": oscillators,
  "research-roc": roc,
  "research-chart-state": chartState,
};
