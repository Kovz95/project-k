// Research → Charts indicator hand-off (docs/screeners-optimizers-merge-plan.md §8.3).
//
// An optimizer / screener row describes the indicator configuration it found
// (MA 50/200 crossover, RSI 14 zones, Slow Stoch 14/3, Z-score window 63, …)
// as a list of HandoffIndicator descriptors. sendConfigToCharts() stores them
// in sessionStorage under `reit-viz:chart-indicators:<TICKER>` and jumps to
// Charts for that ticker; ChartArea drains the slot on arrival and applies each
// descriptor to the ticker's price pane through the existing per-instance
// indicator API (setMaLines / setInstances) — the same descriptors the
// IndicatorsPanel already renders, so nothing new is drawn by hand.
//
// Optional `signals` (dated entries of the config) ride along through
// lib/chartBridge so the chart shows the indicator AND the entries. Every
// payload carries `source: "research:<page>"` so the Charts side can list and
// clear what came from research separately from the user's own indicators.
//
// Only what Charts can render is expressible here: MA types (MA_KEYS), the
// built-in instance indicators (rsi / macd / atr / roc / stochastic / obv /
// bollinger) and registry ids (slowstoch, zscore, madist, maslope, williamsr…).
// HARSI / TVA / EWO have no chart renderer; their pages hand off signals only.

import { stashChartSignals, clearChartSignals, type ChartSignal } from "@/lib/chartBridge";
import { markResearchOrigin } from "@/lib/researchReturn";
import { MA_TYPES as REGISTRY_MA_TYPES } from "@/lib/maEngine";
import { PRICE_VARIANT_LABELS, type PriceVariant } from "@/lib/priceVariant";
import type { ActiveIndicators, SubTransformSetting } from "@/components/ChartPane";
import type { RegimeBand } from "@/lib/regimeShading";

export type HandoffFreq = "chart" | "weekly" | "monthly";
/** The Charts switches the hand-off turns on (ActiveIndicators' fields). */
export type HandoffFlag = "vwap" | "heikinAshi" | "fibLevels" | "autoTrendlines";
/** Heikin-Ashi's smoothing by the hand-off's number (indicatorCatalog's heikin_ashi draw: the engine's `smooth`). */
export const HA_SMOOTH_TYPES = ["none", "SMA", "EMA", "WMA"] as const;
/** What turning a switch on sets on the pane, and its chip's label. */
/** `also`: the switch's settings, kept in fields of their own (Trendlines v2's `autoTrendlineCfg`: its pivot period and
 *  pivots per side, at Charts' defaults left out). */
export function flagSetting(field: HandoffFlag, params?: Record<string, number>): { value: unknown; label: string; also?: Record<string, unknown> } {
  if (field === "autoTrendlines") {
    const cfg: { pivotPeriod?: number; pivotCount?: number } = {};
    if (params?.pivotPeriod && params.pivotPeriod !== 20) cfg.pivotPeriod = params.pivotPeriod;
    if (params?.pivotCount && params.pivotCount !== 3) cfg.pivotCount = params.pivotCount;
    return { value: true, label: "Trendlines v2", also: { autoTrendlineCfg: Object.keys(cfg).length ? cfg : undefined } };
  }
  if (field === "heikinAshi") {
    const type = HA_SMOOTH_TYPES[params?.smooth ?? 0] ?? "none";
    const period = params?.period ?? 10;
    return type === "none" || period <= 1 ? { value: true, label: "Heikin-Ashi" } : { value: { type, period }, label: `Heikin-Ashi ${type} ${period}` };
  }
  return { value: true, label: field === "fibLevels" ? "Fibonacci" : field.toUpperCase() };
}

export type HandoffIndicator =
  | { kind: "ma"; maType: string; period: number; freq?: HandoffFreq }
  | { kind: "builtin"; key: "rsi" | "macd" | "atr" | "roc" | "stochastic" | "obv" | "bollinger"; params: Record<string, number>; freq?: HandoffFreq }
  /** `text`: a registry def's text settings (the Alert indicator's `expr`, an alert-engine expression). */
  | { kind: "registry"; id: string; params: Record<string, number>; text?: Record<string, string>; freq?: HandoffFreq }
  /** A Charts switch, turned on for the pane: VWAP over 20 bars and Fibonacci Levels over 252 at their fixed settings,
   *  Heikin-Ashi with its smoothing (`params.smooth`: 0 none, 1 SMA, 2 EMA, 3 WMA; `params.period`), Trendlines v2 with
   *  its `pivotPeriod` and `pivotCount`. It has no weekly or monthly form: one with a `freq` isn't applied. */
  | { kind: "flag"; field: HandoffFlag; params?: Record<string, number>; freq?: HandoffFreq }
  /** Charts "Fractal Trendlines" overlay (period n, pivot timeframe, optional as-of anchor). */
  | { kind: "fractalLines"; n: number; timeframe?: "daily" | "weekly" | "monthly"; anchorDate?: string; freq?: HandoffFreq }
  /** Charts "Trendlines v2" overlay (optional pivot knobs + as-of anchor). */
  | { kind: "autoTrendlines"; pivotPeriod?: number; pivotCount?: number; anchorDate?: string; freq?: HandoffFreq };

/** The series the research ran on — Charts plots exactly this, alone. */
export type HandoffSeries =
  | { kind: "price"; /** Input Series picker variant the run used (HL/2, OHLC/4, Heikin, Log). */ variant?: PriceVariant }
  | { kind: "metric"; metric: string }
  | { kind: "ratio"; a: string; b: string; metric?: string }
  /** An indicator OF price as the pane's own series (e.g. MA Cross
   *  "RSI × MA": the MA line then computes on the RSI itself). */
  | { kind: "derived"; of: "rsi" | "roc" | "momentum"; period: number };

export interface ChartIndicatorHandoff {
  ticker: string;
  /** Researched series; omitted = the ticker's price (an "A/B" ticker = its price ratio). */
  series?: HandoffSeries;
  /** Further series the config ALSO conditions on (e.g. Momentum's revision
   *  leg), each shown as its own pane under the main one. Metrics only. */
  extraSeries?: HandoffSeries[];
  /** The optimizer's Input Series variant — applied when the series is price. */
  priceVariant?: PriceVariant | null;
  /** Human label of the config, e.g. "EMA 20 × SMA 50 crossover". */
  label: string;
  /** "research:<page-key>" — see lib/researchRegistry keys. */
  source: string;
  indicators: HandoffIndicator[];
  /** Optional dated entries for the same config (drawn as vertical lines). */
  signals?: ChartSignal[];
  /** Re-rate analysis instead of one pane (see ResearchViewRequest.rerate). */
  rerate?: RerateHandoff;
  /** Dated background bands (e.g. a seasonal window in every year) and the range to open on. */
  periods?: RegimeBand[];
  range?: string;
  createdAt: number;
}

/** A valuation / metric "re-rate" read: price, the metric with its rolling
 *  median / p10 / p90 bands, and its rolling percentile, z-score and
 *  reward:risk over `lookbackDays` (Dashboard's loadRerateAnalysis). */
export interface RerateHandoff {
  metricKey: string;
  lookbackDays: number;
}

const PREFIX = "reit-viz:chart-indicators:";
const RESEARCH_VIEW_KEY = "reit-viz:research-view";

/** Charts-side request to build the temporary Research view (one pane = the
 *  researched series). Drained once by Dashboard on mount. */
export interface ResearchViewRequest {
  /** Pane anchor ticker (leg A for a ratio) — the indicator/signal slots are keyed by it. */
  ticker: string;
  series: HandoffSeries;
  extraSeries?: HandoffSeries[];
  label: string;
  source: string;
  createdAt: number;
  /** A Chart Wall tile, carried whole (docs/wall-sync-plan.md W4): Charts
   *  rebuilds that ONE pane with the tile's metrics, its exact indicator set
   *  (incl. Fractal / Trendlines v2 replay dates), LOG / transform / C·W·M
   *  and the wall's range. When present it wins over `series`. */
  tile?: WallTileHandoff;
  /** Build the re-rate analysis (5 stacked panes, with bands) for `ticker`
   *  inside the research view. When present it wins over `series`. */
  rerate?: RerateHandoff;
  /** Background bands drawn behind the pane (docs/live-window-course-plan.md C2). */
  periods?: RegimeBand[];
  /** Range to open on ("5Y", "10Y", "Max"…). */
  range?: string;
}

export interface WallTileHandoff {
  metrics: string[];
  overlayClose?: boolean;
  indicators?: ActiveIndicators;
  view?: { log?: boolean; transform?: SubTransformSetting; freq?: "chart" | "weekly" | "monthly" };
  range?: string;
}
const MAX_AGE_MS = 60 * 60 * 1000;

export const MA_TYPE_KEYS = ["sma", "ema", "hma", "wma", "dema", "tema", "kama", "frama", "t3", "alma", "lsma", "slsma"] as const;

/** Map an optimizer's MA type label ("EMA", "Hull", "SMMA"…) onto a Charts MA key; null when Charts has no such line. */
export function toChartMaType(label: string | undefined | null): string | null {
  if (!label) return null;
  const s = String(label).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const alias: Record<string, string> = {
    sma: "sma", simple: "sma", ema: "ema", exponential: "ema", hma: "hma", hull: "hma", wma: "wma", weighted: "wma",
    dema: "dema", tema: "tema", kama: "kama", frama: "frama", t3: "t3", alma: "alma", lsma: "lsma", linreg: "lsma", slsma: "slsma",
  };
  const k = alias[s];
  return k && (MA_TYPE_KEYS as readonly string[]).includes(k) ? k : null;
}

/** MA label → the `maType` option index of the registry indicators (maslope / madist); {} when unknown (registry default). */
export function registryMaTypeParam(label: string | undefined | null): { maType?: number } {
  const k = toChartMaType(label);
  const i = k ? REGISTRY_MA_TYPES.findIndex((t) => t.toLowerCase() === k) : -1;
  return i >= 0 ? { maType: i } : {};
}

const slot = (ticker: string) => PREFIX + ticker.toUpperCase();

export function writeIndicatorHandoff(payload: Omit<ChartIndicatorHandoff, "createdAt"> & { createdAt?: number }): void {
  const full: ChartIndicatorHandoff = { ...payload, ticker: payload.ticker.toUpperCase(), createdAt: payload.createdAt ?? Date.now() };
  try { sessionStorage.setItem(slot(full.ticker), JSON.stringify(full)); } catch {}
}

/** Read AND clear the slot for a ticker (Charts side). Expired slots are dropped. */
export function consumeIndicatorHandoff(ticker: string): ChartIndicatorHandoff | null {
  try {
    const raw = sessionStorage.getItem(slot(ticker));
    if (!raw) return null;
    sessionStorage.removeItem(slot(ticker));
    const parsed = JSON.parse(raw) as ChartIndicatorHandoff;
    if (!parsed || !Array.isArray(parsed.indicators)) return null;
    if (typeof parsed.createdAt === "number" && Date.now() - parsed.createdAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Read the pending Research-view request without clearing it (Dashboard reads
 *  it in a state initializer — StrictMode may run that twice — and clears it
 *  with clearResearchView() in a mount effect). */
export function peekResearchView(): ResearchViewRequest | null {
  try {
    const raw = sessionStorage.getItem(RESEARCH_VIEW_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as ResearchViewRequest;
    if (!p || !p.ticker || !p.series) return null;
    if (typeof p.createdAt === "number" && Date.now() - p.createdAt > MAX_AGE_MS) return null;
    return p;
  } catch {
    return null;
  }
}

export function clearResearchView(): void {
  try { sessionStorage.removeItem(RESEARCH_VIEW_KEY); } catch {}
}

/** Default series for a hand-off ticker: "A/B" → its price ratio, else price. */
export function resolveHandoffSeries(ticker: string, series?: HandoffSeries): HandoffSeries {
  if (series) return series;
  const i = ticker.indexOf("/");
  if (i > 0 && i < ticker.length - 1) return { kind: "ratio", a: ticker.slice(0, i), b: ticker.slice(i + 1), metric: "close" };
  return { kind: "price" };
}

/** Human label for a series ("Price", "P/FFO LTM", "PLD / O ratio"). */
export function handoffSeriesLabel(series: HandoffSeries, nameOf: (ticker: string) => string = (t) => t): string {
  if (series.kind === "price") return series.variant && series.variant !== "close" ? PRICE_VARIANT_LABELS[series.variant] : "Price";
  if (series.kind === "metric") return series.metric;
  if (series.kind === "derived") return derivedSeriesName(series);
  const m = series.metric && series.metric !== "close" ? ` ${series.metric}` : "";
  return `${nameOf(series.a)} / ${nameOf(series.b)}${m} ratio`;
}

/** Pane/series name of a derived series ("RSI(14)", "ROC(21)", "Momentum(63)"). */
export function derivedSeriesName(series: { of: string; period: number }): string {
  const name = series.of === "rsi" ? "RSI" : series.of === "roc" ? "ROC" : "Momentum";
  return `${name}(${series.period})`;
}

/** Peek without clearing (probes / diagnostics). */
export function peekIndicatorHandoff(ticker: string): ChartIndicatorHandoff | null {
  try { const raw = sessionStorage.getItem(slot(ticker)); return raw ? (JSON.parse(raw) as ChartIndicatorHandoff) : null; } catch { return null; }
}

/**
 * Store the config and jump to Charts, which opens a temporary Research view:
 * ONE pane showing exactly the researched series (price, a metric such as
 * P/FFO LTM, or an A/B ratio) with only this config's indicators and signals.
 * The user's own layout is not touched (Charts keeps autosaving it and offers
 * "Restore my layout"); Charts also offers "← Back to Research".
 */
export function sendConfigToCharts(
  payload: Omit<ChartIndicatorHandoff, "createdAt">,
  /** keepSignals: a plain "open this name" (navigateToTicker, the tables' chart icon) leaves the
   *  name's stored markers alone — emitChartSignals stores its dates and then opens through here.
   *  newWindow: from a window that never shows Charts (the Stock Alerts inbox pop-out, when the
   *  viz window it came from is gone): open Charts in a new tab and leave this window alone. */
  opts?: { keepSignals?: boolean; newWindow?: boolean },
): void {
  const raw = (payload.ticker || "").trim();
  if (!raw) return;
  let series = resolveHandoffSeries(raw, payload.series);
  if (series.kind === "price" && payload.priceVariant && payload.priceVariant !== "close") series = { kind: "price", variant: payload.priceVariant };
  // Basket ids are case-sensitive; plain symbols upper-case.
  const norm = (t: string) => (t.startsWith("BASKET:") ? t : t.toUpperCase());
  const anchor = norm(series.kind === "ratio" ? series.a : raw);
  const normSeries: HandoffSeries = series.kind === "ratio" ? { ...series, a: norm(series.a), b: norm(series.b) } : series;
  writeIndicatorHandoff({ ...payload, ticker: anchor, series: normSeries });
  const signals = (payload.signals ?? []).filter((s) => s && typeof s.date === "string" && s.date.length > 0);
  // A Plot without dates clears the name's old ones: the research view shows only THIS
  // config's entries, never the lines a previous Plot left for the same name.
  if (signals.length) stashChartSignals({ ticker: anchor, label: payload.label, signals: signals.map((s) => ({ ...s, ticker: anchor })) });
  else if (!opts?.keepSignals) clearChartSignals(anchor);
  const extraSeries = (payload.extraSeries ?? []).filter((x) => x.kind === "metric" || x.kind === "price");
  const req: ResearchViewRequest = { ticker: anchor, series: normSeries, ...(extraSeries.length ? { extraSeries } : {}), ...(payload.rerate ? { rerate: payload.rerate } : {}), ...(payload.periods?.length ? { periods: payload.periods } : {}), ...(payload.range ? { range: payload.range } : {}), label: payload.label, source: payload.source, createdAt: Date.now() };
  try { sessionStorage.setItem(RESEARCH_VIEW_KEY, JSON.stringify(req)); } catch {}
  // Charts shows "← Back to Research" and returns to the page (or hub) the Plot came from.
  markResearchOrigin();
  if (typeof window !== "undefined" && opts?.newWindow) {
    // window.open gives the new tab a copy of this sessionStorage, request included.
    window.open(`${window.location.origin}${window.location.pathname}#/`, "_blank");
    clearResearchView();
    return;
  }
  if (typeof window !== "undefined") {
    const url = new URL(window.location.href);
    url.searchParams.delete("ticker");
    url.hash = "#/";
    window.location.href = url.toString();
  }
}

/** Open a ticker's re-rate analysis (price + the metric with rolling median /
 *  p10 / p90 bands + its percentile, z-score and reward:risk) on Charts as a
 *  temporary research view: the user's layout is parked, Restore + Back. */
export function sendRerateToCharts(ticker: string, metricKey: string, lookbackDays: number, source: string): void {
  const t = (ticker || "").trim();
  if (!t || !metricKey) return;
  // Fundamentals series already carry the name ("ADC · Total revenues (Q)"): don't say it twice.
  const named = metricKey.toUpperCase().startsWith(`${t.toUpperCase()} · `);
  sendConfigToCharts({
    ticker: t,
    series: { kind: "metric", metric: metricKey },
    label: `${named ? metricKey : `${t.toUpperCase()} · ${metricKey}`} re-rate`,
    source,
    indicators: [],
    rerate: { metricKey, lookbackDays: Number(lookbackDays) || 1260 },
  });
}

/** Open a Chart Wall tile in Charts as a temporary view (the user's own layout
 *  is parked and comes back with "Restore my layout"). `newWindow` = from a
 *  kiosk wall window: open a new tab (window.open copies sessionStorage into
 *  it) and leave this window alone; otherwise switch this window to Charts. */
export function openWallTileInCharts(ticker: string, tile: WallTileHandoff, wallName: string, newWindow: boolean): void {
  const tk = ticker.toUpperCase();
  const series: HandoffSeries = { kind: "metric", metric: tile.metrics[0] ?? "close" };
  const req: ResearchViewRequest = { ticker: tk, series, label: `${tk} · ${wallName}`, source: "Chart Wall", createdAt: Date.now(), tile };
  try { sessionStorage.setItem(RESEARCH_VIEW_KEY, JSON.stringify(req)); } catch {}
  if (newWindow) {
    window.open(`${window.location.origin}${window.location.pathname}#/`, "_blank");
    clearResearchView();
    return;
  }
  const url = new URL(window.location.href);
  url.searchParams.delete("ticker");
  url.hash = "#/";
  window.location.href = url.toString();
}

/** Open the Research view of an A/B ratio (of `metric`) in a NEW window,
 *  leaving this one alone (wall windows). The request rides in sessionStorage,
 *  which window.open copies into the new tab; this tab's copy is then dropped
 *  so a later Charts load here doesn't replay it. */
export function openRatioInChartsWindow(a: string, b: string, metric: string, source = "Chart Wall"): void {
  const series: HandoffSeries = { kind: "ratio", a: a.toUpperCase(), b: b.toUpperCase(), metric };
  const req: ResearchViewRequest = { ticker: series.a, series, label: `${series.a}/${series.b}`, source, createdAt: Date.now() };
  try { sessionStorage.setItem(RESEARCH_VIEW_KEY, JSON.stringify(req)); } catch {}
  window.open(`${window.location.origin}${window.location.pathname}#/`, "_blank");
  clearResearchView();
}
