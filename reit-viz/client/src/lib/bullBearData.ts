// Bull / bear P/FFO — data loading (docs/bull-bear-multiple-plan.md, phase B0).
//
// Builds the pure engine's inputs (lib/bullBearMultiple BBTickerInput) on the
// main thread through the existing loaders, so the worker (B2) only receives
// plain arrays:
//   • raw P/FFO   — loadBasisAligned(t, "FFO", period, { rollAdjust: false })
//   • NTM P/FFO   — close ÷ ntmEstimate(FFO FY1, FFO FY2, roll dates); the roll
//                   dates come from loadBasisAligned(..., { rollAdjust: true })
//                   (Bloomberg "fy_roll" events, else detection), independent of
//                   the app-wide attribution toggle. No rolls found → raw.
//                   LTM: raw (no roll). Why NTM: lib/bullBearMultiple header.
//   • growth      — FFO FY2 / FFO FY1 − 1 from the raw estimate series.
//   • 10Y         — DGS10 from the macro static pipeline.
// The series are shared through the slim-record cache, so the second
// loadBasisAligned call and the FY1/FY2 reads cost no extra request.

import { loadBasisAligned } from "./attribution";
import { fetchMetricSeries } from "./fetchMetricSeries";
import { fetchStaticSeries } from "./macroStatic";
import { ntmEstimate, type BBTickerInput, type RateSeries } from "./bullBearMultiple";
import { onDataCleared } from "@/lib/dataCaches";
import { sameYearFrom } from "@shared/fyRoll";

export type BBPeriod = "FY1" | "FY2" | "LTM";
export const BB_PERIODS: { key: BBPeriod; label: string }[] = [
  { key: "FY1", label: "P/FFO FY1" },
  { key: "FY2", label: "P/FFO FY2" },
  { key: "LTM", label: "P/FFO LTM" },
];

// Session cache: settings changes re-run the engine, never the loads. Keyed by
// period + ticker; a data-mode switch reloads the page (boot mode), so no mode key.
const inputCache = new Map<string, Promise<BBTickerInput | null>>();
onDataCleared(() => inputCache.clear());

/** One name's engine input (cached per session), or null when it has no positive P/FFO history. */
export function loadBullBearInput(ticker: string, period: BBPeriod): Promise<BBTickerInput | null> {
  const key = `${period}:${ticker}`;
  let p = inputCache.get(key);
  if (!p) {
    p = loadBullBearInputUncached(ticker, period).catch(() => null);
    inputCache.set(key, p);
  }
  return p;
}

async function loadBullBearInputUncached(ticker: string, period: BBPeriod): Promise<BBTickerInput | null> {
  const raw = await loadBasisAligned(ticker, "FFO", period, { rollAdjust: false }).catch(() => null);
  if (!raw || raw.basis !== "FFO" || raw.aligned.dates.length < 2) return null;
  const [f1, f2] = await Promise.all([
    fetchMetricSeries(ticker, "FFO FY1").catch(() => []),
    fetchMetricSeries(ticker, "FFO FY2").catch(() => []),
  ]);
  const m1 = new Map(f1.map((p) => [p.time, p.value]));
  const m2 = new Map(f2.map((p) => [p.time, p.value]));
  const a = raw.aligned;
  const fy1 = a.dates.map((d) => m1.get(d) ?? NaN);
  const fy2 = a.dates.map((d) => m2.get(d) ?? NaN);
  // After a roll between uploads FY1 and FY2 are the same year (shared/fyLabels.ts): growth stays the last known.
  const same = sameYearFrom(fy1, fy2);
  const growth = a.dates.map((_, i) => { const j = same > 0 && i >= same ? same - 1 : i; return fy1[j] > 0 && fy2[j] > 0 ? fy2[j] / fy1[j] - 1 : NaN; });
  let ntm: number[] | null = null;
  if (period !== "LTM") {
    const adj = await loadBasisAligned(ticker, "FFO", period, { rollAdjust: true }).catch(() => null);
    const est = ntmEstimate(a.dates, fy1, fy2, adj?.aligned.rollDates ?? []);
    if (est) ntm = a.dates.map((_, i) => (est[i] > 0 ? a.close[i] / est[i] : NaN));
  }
  return { ticker, dates: a.dates, close: a.close, raw: a.multiple, ntm: ntm ?? a.multiple.slice(), growth };
}

/** Engine inputs for many names, a few at a time; `onProgress(done, total)`. */
export async function loadBullBearInputs(
  tickers: string[],
  period: BBPeriod,
  onProgress?: (done: number, total: number) => void,
  concurrency = 6,
): Promise<{ inputs: BBTickerInput[]; skipped: string[] }> {
  const inputs: BBTickerInput[] = [];
  const skipped: string[] = [];
  let next = 0, done = 0;
  const worker = async () => {
    while (next < tickers.length) {
      const t = tickers[next++];
      const inp = await loadBullBearInput(t, period);
      if (inp) inputs.push(inp); else skipped.push(t);
      onProgress?.(++done, tickers.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tickers.length) }, worker));
  inputs.sort((x, y) => x.ticker.localeCompare(y.ticker));
  return { inputs, skipped: skipped.sort() };
}

let tenYear: Promise<RateSeries | null> | null = null;
/** DGS10 (percent) for anchor D (cached per session); null when the macro pipeline has nothing. */
export function loadTenYear(): Promise<RateSeries | null> {
  if (!tenYear) tenYear = loadTenYearUncached().catch(() => null);
  return tenYear;
}

async function loadTenYearUncached(): Promise<RateSeries | null> {
  const rows = await fetchStaticSeries("DGS10").catch(() => []);
  const pts = rows
    .map((r) => ({ time: String(r.time).slice(0, 10), value: Number(r.value) }))
    .filter((r) => Number.isFinite(r.value))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  if (pts.length < 2) return null;
  return { dates: pts.map((p) => p.time), values: pts.map((p) => p.value) };
}
