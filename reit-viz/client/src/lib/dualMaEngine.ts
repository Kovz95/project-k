// Dual MA optimizer — Evaluate "Screen" per-ticker series + backtest row,
// moved verbatim out of pages/DualMAOptimizer.tsx so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange, resampleWeekly, getWorkbookSeries } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { runBacktest, type DualMAParams, type BacktestStats } from "@/lib/dualMaSweep";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";

export interface DualMaScreenSettings { inputSelection: any; dateRange: any; frequency: string }

/** Resample a signal series (and, for metric runs, its aligned traded price) to the
 *  page's frequency on ONE index map, so signal bar k and price bar k are the same date. */
export function resampleDualMaSeries(
  prices: number[], priceDates: string[], frequency: string, tradePrices?: number[] | null,
): { prices: number[]; dates: string[]; tradePrices?: number[] } {
  let dates = priceDates;
  let tp = tradePrices ?? null;
  if (frequency === "weekly" || frequency === "monthly") {
    const rs = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency);
    if (tp) { const src = tp; tp = (rs.dailyIndexMap as number[]).map((di) => src[di]); }
    prices = rs.closes;
    dates = Array.isArray(rs.dates) ? rs.dates : priceDates;
  } else if (frequency.endsWith("_on_daily")) {
    const ds = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
    if (tp) { const src = tp; tp = ds.weekIndex.map((i) => src[i]); }
    prices = ds.prices;
    dates = ds.weekIndex.map((i) => priceDates[i] ?? "");
  }
  return tp ? { prices, dates, tradePrices: tp } : { prices, dates };
}

/** The screen's working series for one ticker (null = skipped, as the page skips it).
 *  A metric input (docs/metric-expansion-plan.md M5): `prices` is the metric carried onto
 *  price dates (the signal) and `tradePrices` the aligned close the backtest trades. The
 *  old workbook path traded the metric's own values; a metric run now trades price. */
export async function loadDualMaSeries(ticker: string, st: DualMaScreenSettings): Promise<{ prices: number[]; dates: string[]; tradePrices?: number[] } | null> {
  const { inputSelection, dateRange, frequency } = st;
  let prices: number[];
  let priceDates: string[];
  if (isMetricInput(inputSelection)) {
    const ss = await loadSignalSeries(ticker, inputSelection, { dateRange, minBars: 50 });
    if (!ss) return null;
    const r = resampleDualMaSeries(ss.signal, ss.dates, frequency, ss.price);
    if (r.prices.length < (frequency.startsWith("monthly") ? 24 : 50)) return null;
    return r;
  } else if (inputSelection.kind === "workbook") {
    const ws = await getWorkbookSeries(ticker, inputSelection, { dateRange });
    if (!ws || ws.closes.length < 50) return null;
    prices = ws.closes;
    priceDates = ws.dates;
  } else {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
    if (!raw || raw.adjCloses.length < 50) return null;
    const filtered = filterByDateRange(raw, dateRange);
    prices = filtered.adjCloses;
    priceDates = filtered.dates;
  }
  let dates = priceDates;
  if (frequency === "weekly" || frequency === "monthly") {
    const rs = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency);
    prices = rs.closes;
    dates = Array.isArray(rs.dates) ? rs.dates : priceDates;
  } else if (frequency.endsWith("_on_daily")) {
    const ds = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
    prices = ds.prices;
    dates = ds.weekIndex.map((i) => priceDates[i] ?? "");
  }
  if (prices.length < (frequency.startsWith("monthly") ? 24 : 50)) return null;
  return { prices, dates };
}

/** One screen row: the config's backtest stats, its last entry, and the open position. */
export function dualMaScreenRow(s: { prices: number[]; dates: string[]; tradePrices?: number[] }, params: DualMAParams, bpy: number): {
  stats: BacktestStats; lastEntry: { side: "long" | "short"; date: string; barsAgo: number } | null; inPosition: "long" | "short" | null;
} {
  const res = runBacktest(s.prices, params, bpy, s.tradePrices);
  const n = s.prices.length;
  const last = res.trades[res.trades.length - 1] ?? null;
  const pos = res.position[n - 1];
  return {
    stats: res.stats,
    lastEntry: last ? { side: last.side, date: s.dates[last.entryIdx] ?? "", barsAgo: n - 1 - last.entryIdx } : null,
    inPosition: pos === 1 ? "long" : pos === -1 ? "short" : null,
  };
}
