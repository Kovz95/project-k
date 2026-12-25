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
    const configs = [...(slot.configs as any[])].sort((a, b) => (b?.bestScore ?? 0) - (a?.bestScore ?? 0));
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

export const RESEARCH: Record<string, ResearchRun> = {
  "research-ma-cross": maCross,
  "research-rsi-regime": rsiRegime,
};
