// Scanner — signal maths (rolling z / 200d distance / RSI / percentile
// buckets) and per-ticker analysis, moved verbatim out of pages/Scanner.tsx so
// the page and its nightly alert (server/alerts/adapters.ts) run the same code.
import { getClassTaxonomy, taxonomyLabelMap } from "@/lib/classTaxonomy";
import { fetchWorkbookTickers } from "@/lib/queryClient";
import { fetchOhlcSeries } from "@/lib/queryClient";
import { navigateToTicker, navigateToPairs } from "@/lib/navigateToPairs";
import {
  signalLabel as pairSignalLabel,
  signalValueFormat as pairSignalValueFormat,
  analyzePairSignals,
} from "@/lib/pairSignalAnalyzer";
import { analyzeTicker, type ScannerBars, type ScannerSignalInput, type SignalType } from "@/lib/scannerSingle";
import { scannerPairRow, tradeHitOf, scannerPairAlertScore, SCANNER_PAIR_ALERT, type PairResult } from "@/lib/scannerPairRow";
import { fetchDailyAnySymbol, fetchDailyMetric } from "@/lib/mtfData";
import { isPriceMetric } from "@shared/metricChange";
import type { GateResult } from "@shared/metricDensity";
import { alignMetricOnPrice, metricMaxStaleDays, metricWindowGate, type MetricPt } from "@/lib/metricOnPrice";
import { directionWords } from "@/lib/metricDirection";

// ── Types ─────────────────────────────────────────────────────────────────────

export type UniverseMode = "workbook" | "basket" | "classification";
export type ScanMode = "singles" | "pairs";

export interface SingleResult {
  ticker: string;
  classification: string;
  currentPrice: number;
  bestSignal: string | null;
  bestSignalValue: number | null;
  bestBucketLabel: string;
  direction: "long" | "short" | "neutral" | null;
  quality: number;
  expectedMove20dPct: number | null;
  expectedPrice20d: number | null;
  hit20d: number | null;
  tradeHit20d?: number | null;
  n: number;
  halfLifeDays: number | null;
}

export type { PairResult };

export * from "@/lib/scannerSingle";

export const SIGNAL_TYPES_LIST = ["price_z", "dist_200ma", "rsi14", "pct"] as const;
export const HORIZON_LABELS = [{ key: "5d", label: "5d" }, { key: "10d", label: "10d" }, { key: "20d", label: "20d" }, { key: "60d", label: "60d" }];

// ── Format helpers ────────────────────────────────────────────────────────────

export const fmtAvg = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
export const fmtHit = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `${v.toFixed(0)}%`;
export const fmtPrice = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `$${v.toFixed(2)}`;
export const colorAvg = (v: number | null | undefined) => v == null ? "text-muted-foreground" : v > 0.5 ? "text-emerald-400" : v < -0.5 ? "text-rose-400" : "text-muted-foreground";
export const colorHit = (v: number | null | undefined) => v == null ? "text-muted-foreground" : v >= 65 ? "text-emerald-400 font-semibold" : v >= 55 ? "text-emerald-400 dark:text-emerald-400/70" : v <= 35 ? "text-rose-400 font-semibold" : v <= 45 ? "text-rose-400 dark:text-rose-400/85" : "text-muted-foreground";

/** A close series cut after `asOf` (YYYY-MM-DD) — as-of replay; empty = untouched. */
export function cutScannerPricesAsOf<T extends { time: string }>(pts: T[], asOf?: string): T[] {
  if (!asOf) return pts;
  let n = pts.length;
  while (n > 0 && pts[n - 1].time > asOf) n--;
  return n === pts.length ? pts : pts.slice(0, n);
}

/** Close series as runScan loads it (≥250 positive bars, else null); `asOf`
 *  cuts it after that day first, so the scan ranks what it would have that day. */
export async function loadScannerPrices(ticker: string, asOf?: string): Promise<Array<{ time: string; value: number }> | null> {
  const data = await fetchOhlcSeries(ticker);
  const pts = cutScannerPricesAsOf(data.dates.map((d: string, j: number) => ({ time: d, value: data.closes[j] })).filter((p: any) => p.value > 0 && isFinite(p.value)), asOf);
  return pts.length >= 250 ? pts : null;
}

/** Adjusted closes on the name's own calendar, for names outside the workbook.
 *  fetchOhlcSeries reads the workbook date axis and would drop foreign sessions. */
export async function yahooScannerPoints(symbol: string): Promise<Array<{ time: string; value: number }>> {
  const d = await fetchDailyAnySymbol(symbol);
  if (!d) return [];
  const px = d.adjCloses.length === d.dates.length ? d.adjCloses : d.closes;
  return d.dates.map((time, j) => ({ time, value: px[j] })).filter((p) => p.value > 0 && isFinite(p.value));
}

export async function loadYahooScannerPrices(symbol: string, asOf?: string): Promise<Array<{ time: string; value: number }> | null> {
  const pts = cutScannerPricesAsOf(await yahooScannerPoints(symbol), asOf);
  return pts.length >= 250 ? pts : null;
}

// ── Signal on a metric (docs/metric-expansion-plan.md §3.11) ──────────────────
// The four signals read the metric (carried onto the price dates as of its own
// dates); forward returns, % worked, quality and targets stay on price. Pairs stay
// on the price ratio.

/** How a metric run labels and orients its signals. */
export interface ScannerMetricOpts {
  metric: string;
  /** High readings are cheap (yields, cap rates): a high bucket expects a price RISE. */
  highMeansCheap: boolean;
  /** Words for a reading above / below the signal's centre ("rich" / "cheap", else "high" / "low"). */
  highWord: string;
  lowWord: string;
}

/** null for price (the old scan). */
export function scannerMetricOpts(metric: string | null | undefined): ScannerMetricOpts | null {
  if (isPriceMetric(metric)) return null;
  const m = String(metric);
  const w = directionWords(m);
  if (w.kind === "valuation") {
    const highCheap = w.upGood === true;
    return { metric: m, highMeansCheap: highCheap, highWord: highCheap ? "cheap" : "rich", lowWord: highCheap ? "rich" : "cheap" };
  }
  return { metric: m, highMeansCheap: false, highWord: "high", lowWord: "low" };
}

/** "rich" / "cheap" / "high" / "low" for a signal reading (centre 0 for z and % from 200d, 50 for RSI / percentile). */
export function signalSideWord(o: ScannerMetricOpts | null, signal: SignalType | string | null, value: number | null | undefined): string | null {
  if (!o || !signal || value == null || !Number.isFinite(value)) return null;
  const centre = signal === "rsi14" || signal === "pct" ? 50 : 0;
  return value === centre ? null : value > centre ? o.highWord : o.lowWord;
}

export type ScannerSignalLoad =
  | { ok: true; prices: MetricPt[]; signal: number[]; gate: GateResult | null }
  | { ok: false; reason: string; gate?: GateResult | null };

/** Price closes (as loadScannerPrices, before its 250-bar gate) + the metric carried onto them.
 *  Refuses: no metric for the name, a stopped metric, a quarterly / monthly series (the density
 *  gate: daily signals on a series that changes a few times a year mostly read the reporting
 *  calendar), or under 250 bars once aligned. `asOf` cuts both before anything is computed. */
export async function loadScannerSignal(ticker: string, metric: string, asOf?: string, preloaded?: Array<{ time: string; value: number }>): Promise<ScannerSignalLoad> {
  const data = await fetchOhlcSeries(ticker);
  const prices = cutScannerPricesAsOf(data.dates.map((d: string, j: number) => ({ time: d, value: data.closes[j] })).filter((p: any) => p.value > 0 && isFinite(p.value)), asOf);
  if (!prices.length) return { ok: false, reason: "no prices" };
  // `preloaded`: the metric for this name from one batch request for the whole universe
  // (getMetricSeriesForTickers) — per-name fetches made a 72-name metric scan take minutes.
  let pts: MetricPt[];
  if (preloaded) {
    pts = preloaded
      .filter((p) => Number.isFinite(p.value))
      .map((p) => ({ time: p.time.slice(0, 10), value: p.value }))
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  } else {
    const md = await fetchDailyMetric(ticker, metric).catch(() => null);
    pts = md ? md.dates.map((time, i) => ({ time, value: md.closes[i] })) : [];
  }
  const aligned = alignMetricOnPrice(prices, pts, metricMaxStaleDays(metric));
  if (!aligned) return { ok: false, reason: pts.length ? `${metric} has stopped updating` : `no ${metric}` };
  const gate = metricWindowGate("seasonal", pts, aligned.prices);
  if (gate?.verdict === "block") return { ok: false, reason: gate.reason, gate };
  if (aligned.prices.length < 250) return { ok: false, reason: `under 250 bars of ${metric}`, gate };
  return { ok: true, prices: aligned.prices, signal: aligned.signal, gate };
}

/** One Singles row, exactly as runScan builds it. `sig`: signal on a metric (absent = price). */
export function scannerSingleRow(ticker: string, classification: string, prices: Array<{ time: string; value: number }>, sig?: ScannerSignalInput, bars: ScannerBars = "daily"): SingleResult {
  const analysis = analyzeTicker(prices, ticker, sig, bars);
  let row: SingleResult;
  if (analysis) {
    const best = analysis.bestNow;
    row = { ticker, classification, currentPrice: analysis.currentPrice, bestSignal: best?.signal ?? null, bestSignalValue: best?.currentSignalValue ?? null, bestBucketLabel: best?.bucket.label ?? "—", direction: best?.direction ?? null, quality: best?.bucket.quality ?? 0, expectedMove20dPct: best?.expectedMove20dPct ?? null, expectedPrice20d: best?.expectedPrice20d ?? null, hit20d: best?.bucket.hit_20d ?? null, tradeHit20d: tradeHitOf(best?.bucket), n: best?.bucket.n ?? 0, halfLifeDays: analysis.halfLifeDays };
  } else {
    row = { ticker, classification, currentPrice: prices[prices.length - 1].value, bestSignal: null, bestSignalValue: null, bestBucketLabel: sig ? `insufficient ${sig.metric} history (<${bars === "weekly" ? "120 weeks" : "250 bars"})` : `insufficient history (<${bars === "weekly" ? "120 weeks" : "250 bars"})`, direction: null, quality: 0, expectedMove20dPct: null, expectedPrice20d: null, hit20d: null, n: 0, halfLifeDays: null };
  }
  if (analysis && !analysis.bestNow) row.bestBucketLabel = "current buckets too small (n<20)";
  return row;
}

export { scannerPairRow, tradeHitOf, scannerPairAlertScore, SCANNER_PAIR_ALERT };

/** The tables' base filter (before the text filter and column filters). */
export function scannerRowShown(r: { bestSignal: string | null; n: number }, hideSmall: boolean, minN: number): boolean {
  return hideSmall ? r.bestSignal != null && r.n >= minN : (r.bestSignal == null || r.n >= minN);
}
