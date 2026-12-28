// The Analogs page's run (pages/Analogs.tsx), moved out of the page as it stood so the page and the connector's run
// (server/alerts/pageRuns.ts) read one set: its defaults and horizons, the bars it reads (cut at the as-of date, a
// pair's ratio, finished weeks or months), the macro and metric readings carried onto them, the outcome on a metric,
// the benchmark, the regime split, and the request runAnalogs takes.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { getMetricSeries } from "@/lib/dataService";
import { loadExternal } from "@/lib/analogExternal";
import { ratioOhlcv } from "@/lib/analogPair";
import { downsampleOhlc, downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import { MEASURE_BY_ID, defaultParams, tfChoices, tfOf, type MeasureDef } from "@/lib/analogMeasures";
import { THIN_N, type AnalogCondition, type AnalogRequest, type HorizonRow, type Reading } from "@/lib/analogEngine";
import { bandsFrom } from "@/lib/analogPool";
import type { RegimeMode, RegimeSpec } from "@/lib/analogRegime";
import { fmtOutcome, type AnalogOutcome } from "@/lib/analogOutcome";
import type { OhlcBar } from "@/lib/indicators";
import { metricView } from "@/lib/metricView";
import { normalizeMetricParam, carryForwardOntoDates, type ChangeMode, type ChangeUnitLabel } from "@shared/metricChange";
import { densityGate } from "@shared/metricDensity";
import { maxStaleBars } from "@shared/derivedMetrics";

export type AnalogFreq = "daily" | "weekly" | "monthly";
export const ANALOG_HORIZONS: Record<AnalogFreq, { bars: number; label: string }[]> = {
  daily: [{ bars: 5, label: "1W" }, { bars: 10, label: "2W" }, { bars: 21, label: "1M" }, { bars: 63, label: "3M" }, { bars: 126, label: "6M" }, { bars: 252, label: "1Y" }],
  weekly: [{ bars: 1, label: "1W" }, { bars: 4, label: "1M" }, { bars: 13, label: "3M" }, { bars: 26, label: "6M" }, { bars: 52, label: "1Y" }],
  monthly: [{ bars: 1, label: "1M" }, { bars: 3, label: "3M" }, { bars: 6, label: "6M" }, { bars: 12, label: "1Y" }, { bars: 24, label: "2Y" }],
};
/** The horizon the page shows first (its `hIdx`), clamped to the bar size's list. */
export const ANALOG_HORIZON_PICK = 3;

/** What a run reads: the page's config less its panels' scopes. */
export interface AnalogRunConfig {
  ticker: string;
  freq: AnalogFreq;
  asOf: string;
  bench: string;
  /** Second leg: the run is on the ticker ÷ this ratio. */
  pairB?: string;
  conditions: AnalogCondition[];
  regime?: RegimeConfig;
  /** Forward stats measured on this metric's change (P10). Absent / "close" = price. */
  outcome?: string;
  outcomeChange?: ChangeMode;
}

let nextId = 1;
export const newCondition = (m: MeasureDef): AnalogCondition => ({
  id: `${m.id}-${Date.now().toString(36)}-${nextId++}`, measure: m.id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any",
});
/** Drop a timeframe the bars can't take (not coarser than them). */
export const fitTf = (c: AnalogCondition, freq: string): AnalogCondition => {
  const tf = tfOf(c.params);
  if (!tf || tfChoices(freq).includes(tf)) return c;
  const { tf: _drop, tfAt: _at, ...params } = c.params;
  return { ...c, params };
};
/** The page as it opens: ADC, daily, RSI and the distance from its moving average, each at its own band. */
export const defaultAnalogConfig = (): AnalogRunConfig => ({
  ticker: "ADC", freq: "daily", asOf: "", bench: "",
  conditions: [newCondition(MEASURE_BY_ID.get("rsi")!), newCondition(MEASURE_BY_ID.get("madist")!)],
});

// ── The regime split (moved from components/AnalogRegime.tsx, which re-exports it) ──
export interface RegimeConfig {
  /** Macro series id; empty is off. */
  series: string;
  mode: RegimeMode;
  /** Change window for rising and falling. */
  months: number;
  level: number;
}
export const DEFAULT_REGIME: RegimeConfig = { series: "DGS10", mode: "direction", months: 3, level: 0 };
const BARS_PER_MONTH: Record<string, number> = { daily: 21, weekly: 13 / 3, monthly: 1 };
/** The regime series on these bars, for the page's run and the peer run alike. */
export async function loadRegime(r: RegimeConfig, ticker: string, times: string[], freq: string): Promise<{ points: { time: string; value: number }[]; spec: RegimeSpec } | null> {
  if (!r.series) return null;
  const points = await loadExternal("macro", { series: r.series, change: 0 }, ticker, times).catch(() => undefined);
  if (!points?.length) return null;
  return { points, spec: { mode: r.mode, bars: Math.max(1, Math.round(r.months * BARS_PER_MONTH[freq])), level: r.level } };
}

/** Prices for a bar series: adjusted closes, on the same period ends. */
export function pricesFor(bars: OhlcBar[], dates: string[], adj: number[], freq: AnalogFreq): number[] {
  const pts = dates.map((time, i) => ({ time, value: adj[i] }));
  const on = freq === "daily" ? pts : downsampleSeries(pts, freq);
  return bars.map((_, i) => on[i]?.value ?? bars[i].close);
}

/** Last benchmark price on or before each bar. */
export function benchOn(bars: OhlcBar[], dates: string[], adj: number[]): (number | null)[] {
  let k = -1;
  return bars.map((b) => {
    while (k + 1 < dates.length && dates[k + 1] <= b.time) k++;
    return k >= 0 ? adj[k] : null;
  });
}

export interface AnalogSeries { bars: OhlcBar[]; prices: number[]; error?: string }
/** Bars for this stock, cut at the as-of date so nothing later is visible. */
export async function loadAnalogBars(cfg: Pick<AnalogRunConfig, "ticker" | "pairB" | "freq" | "asOf">): Promise<AnalogSeries> {
  const pairB = (cfg.pairB ?? "").trim();
  const o = await fetchTickerOHLCV(cfg.ticker);
  if (!o.dates.length) return { bars: [], prices: [], error: `No prices for ${cfg.ticker}.` };
  let dates = o.dates, opens = o.opens, highs = o.highs, lows = o.lows, closes = o.closes, adj = o.adjCloses;
  if (pairB) {
    const b = await fetchTickerOHLCV(pairB);
    if (!b.dates.length) return { bars: [], prices: [], error: `No prices for ${pairB}.` };
    // A ratio has one value per day, so high and low are that value (lib/analogPair, shared with alerts).
    const r = ratioOhlcv(o, b);
    dates = r.dates; opens = r.opens; highs = r.highs; lows = r.lows; closes = r.closes; adj = r.adjCloses;
  }
  const keep = dates.filter((d) => !cfg.asOf || d <= cfg.asOf).length;
  const daily: OhlcBar[] = dates.slice(0, keep).map((time, i) => ({ time, open: opens[i], high: highs[i], low: lows[i], close: closes[i] }));
  // Finished weeks or months only, as of the reading's day (F1): today's reading is the last finished period's.
  const bars = cfg.freq === "daily" ? daily : finishedPeriods(downsampleOhlc(daily, cfg.freq), cfg.freq, dates.slice(0, keep), cfg.asOf);
  return { bars, prices: pricesFor(bars, dates.slice(0, keep), adj.slice(0, keep), cfg.freq) };
}

/** Macro and metric readings, carried onto the bars. Each counts only from the date it would have been public. */
export async function loadAnalogExtra(conditions: AnalogCondition[], ticker: string, times: string[]): Promise<Record<string, { time: string; value: number }[]>> {
  const next: Record<string, { time: string; value: number }[]> = {};
  for (const c of conditions) {
    if (!MEASURE_BY_ID.get(c.measure)?.external) continue;
    try {
      const points = await loadExternal(c.measure, c.params, ticker, times);
      if (points) next[c.id] = points;
    } catch { /* the row shows no reading */ }
  }
  return next;
}

/** Outcome on a metric (P10): a ratio run stays on its own ratio, so pairs are price-only. */
export function analogOutcomeOf(cfg: Pick<AnalogRunConfig, "pairB" | "outcome" | "outcomeChange">): { metric: string; outcome: AnalogOutcome | null } {
  const pairB = (cfg.pairB ?? "").trim();
  const metric = pairB ? "close" : normalizeMetricParam(cfg.outcome);
  const ov = metricView(metric, cfg.outcomeChange);
  return { metric, outcome: ov.isPrice ? null : { metric: ov.metric, label: ov.label, unit: ov.unit, change: { mode: ov.spec.mode, scale: ov.spec.scale } } };
}

/** The request the run sends runAnalogs: the outcome's series on these bars (or the benchmark), the regime split. */
export async function analogRequest(a: {
  series: AnalogSeries; cfg: AnalogRunConfig; outcome: AnalogOutcome | null;
  outcomePts: { time: string; value: number }[] | null; outcomeGate: ReturnType<typeof densityGate> | null;
  regime: RegimeConfig; barTimes: string[]; horizons: { bars: number }[]; extra: Record<string, { time: string; value: number }[]>;
}): Promise<{ payload: AnalogRequest; regimeMissing: string }> {
  const { series, cfg, outcome, outcomePts, outcomeGate, regime, barTimes, horizons, extra } = a;
  let bench: (number | null)[] | null = null;
  let outcomePrices: number[] | null = null;
  if (outcome) {
    // Run pressed before the background load finished: wait for the series here.
    const pts = outcomePts ?? (await getMetricSeries(cfg.ticker, outcome.metric).catch(() => [] as { time: string; value: number }[]));
    if (!pts.length) throw new Error(`No ${outcome.metric} history for ${cfg.ticker}.`);
    const gate = outcomeGate ?? densityGate("seasonal", pts);
    if (gate.verdict === "block") throw new Error(`${outcome.metric}: ${gate.reason}`);
    outcomePrices = carryForwardOntoDates(pts, barTimes, maxStaleBars(outcome.metric, cfg.freq)).map((v) => (v == null ? NaN : v));
  } else if (cfg.bench) {
    const b = await fetchTickerOHLCV(cfg.bench);
    if (!b.dates.length) throw new Error(`No prices for benchmark ${cfg.bench}.`);
    bench = benchOn(series.bars, b.dates, b.adjCloses);
  }
  const split = await loadRegime(regime, cfg.ticker, barTimes, cfg.freq);
  const regimeMissing = regime.series && !split ? regime.series : "";
  const payload: AnalogRequest = outcomePrices && outcome
    ? { bars: series.bars, prices: outcomePrices, bench: null, change: outcome.change, conditions: cfg.conditions, extra, regime: split, horizons: horizons.map((h) => h.bars), trials: 1000 }
    : { bars: series.bars, prices: series.prices, bench, conditions: cfg.conditions, extra, regime: split, horizons: horizons.map((h) => h.bars), trials: 1000 };
  return { payload, regimeMissing };
}

/** The one-line reading of a result. */
export function plainRead(row: HorizonRow, label: string, normal: HorizonRow | undefined, u: ChangeUnitLabel = "%"): string {
  if (!row.n) return `No finished episodes at ${label} yet.`;
  const start = `${row.n} episode${row.n === 1 ? "" : "s"}: median ${fmtOutcome(row.median, u)} over ${label}, against ${fmtOutcome(normal?.median, u)} on an ordinary day.`;
  if (row.n < THIN_N) return `${start} That's too few to lean on.`;
  if (row.q != null && row.q < 0.1) return `${start} Unlikely to be luck, even after allowing for everything tested here.`;
  if (row.luck == null) return `${start} The luck test couldn't run on this one.`;
  if (row.luck < 0.05) return `${start} Looks better than chance alone, but not once you allow for everything tested here.`;
  return `${start} Random dates did about as well, so this isn't evidence of an edge.`;
}

/** The page's "Alert me" (pages/Analogs.tsx), moved here as it stood: its name for the screen, and the spec the nightly
 *  kind reads: the name (or the pair's ratio), each condition's band as today's readings set it (fixed from then on),
 *  and the bars they were read on. */
export const analogsScreenName = (cfg: Pick<AnalogRunConfig, "ticker" | "conditions">, pairB: string) =>
  `Analogs · ${cfg.ticker}${pairB ? `/${pairB}` : ""} · ${cfg.conditions.length} conditions`;
export function analogsScreenSpec(cfg: Pick<AnalogRunConfig, "ticker" | "freq" | "asOf" | "conditions">, pairB: string, readings: Reading[]): { error: string } | { spec: Record<string, unknown>; summary: string } {
  if (pairB && cfg.conditions.some((c) => MEASURE_BY_ID.get(c.measure)?.external === "metric")) return { error: "Workbook-metric conditions don't apply to a pair. Remove them first." };
  if (cfg.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
  if (!cfg.conditions.length || readings.length !== cfg.conditions.length) return { error: "Add conditions and wait for today's readings." };
  const names = readings.map((r) => r.name).join(", ");
  // freq: the bands were read on these bars, so the nightly check resamples the same way
  // (absent in alerts saved before 2026-11-20 = daily, what they always ran on).
  return {
    spec: { tickers: [cfg.ticker], bands: bandsFrom(cfg.conditions, readings, undefined, true), setup: names, ...(cfg.freq !== "daily" ? { freq: cfg.freq } : {}), ...(pairB ? { pairB } : {}) },
    summary: `Every night: report ${pairB ? `the ${cfg.ticker} / ${pairB} ratio` : cfg.ticker} when it's back inside these ranges together on ${cfg.freq} bars: ${names}. The ranges stay as they are now.`,
  };
}
