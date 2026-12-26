// Dual MA optimizer — Evaluate "Screen" per-ticker series + backtest row,
// moved verbatim out of pages/DualMAOptimizer.tsx so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange, resampleWeekly, getWorkbookSeries } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { runBacktest, barsPerYearFor, type DualMAParams, type BacktestStats, type GridConfig, type ParamResult, type TickerResult as DualMaTickerResult } from "@/lib/dualMaSweep";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { getDates } from "@/lib/dataService";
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

// ── Optimize: one name's row ────────────────────────────────────────────────
// The page's Optimize run for one name (pages/DualMAOptimizer.tsx handleRun's runItem), moved out as it stood
// (2026-12-25) so the page and the connector's research run (server/alerts/research.ts) run the same code. Only
// its exits changed: a name the page skipped is null, its row is returned, and the grid search is handed in (the
// page's worker pool, or the search itself on a server thread).

/** The page's state an Optimize run reads. */
export interface DualMaOptimizeSettings {
  mode: string; pairTickerA: string; pairTickerB: string; dateRange: any; inputSelection: any; frequency: string; topK: number;
}

/** One name's optimizer row (its best configurations by Sharpe), or null where the page skips it. */
export async function runDualMaItem(
  item: { ticker: string; name?: string; pairA?: string; pairB?: string },
  st: DualMaOptimizeSettings,
  ctx: {
    dates: string[]; basketObj: any; gridCfg: GridConfig;
    sweep: (prices: number[], cfg: GridConfig, topK: number, barsPerYear: number, tradePrices: number[] | null) => Promise<ParamResult[] | null | undefined>;
  },
): Promise<DualMaTickerResult | null> {
  const { mode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, topK } = st;
  const { dates, basketObj, gridCfg } = ctx;
  try {
    const isPair = mode === "pair" || mode === "pairCombo";
    const pA = isPair ? (item.pairA ?? pairTickerA) : "";
    const pB = isPair ? (item.pairB ?? pairTickerB) : "";
    let prices: number[] | null = null;
    let priceDates: string[] | null = null;
    // Metric input (M5): signal on the metric, trades on the aligned price. Per-ticker
    // items only; pairs and the combined basket run on price.
    let tradePrices: number[] | null = null;

    if (isPair) {
      const allDates = dates.length ? dates : await getDates();
      const ratio = await getYahooPairsRatio(pA, pB, allDates);
      prices = ratio && ratio.prices.length >= 50 ? ratio.prices : null;
    } else if (basketObj && mode === "basket") {
      const ohlc = await getBasketOhlc(basketObj, dateRange);
      if (!ohlc || ohlc.closes.length < 50) return null;
      prices = ohlc.closes;
      priceDates = ohlc.dates;
    } else if (isMetricInput(inputSelection)) {
      const ss = await loadSignalSeries(item.ticker, inputSelection, { dateRange, minBars: 50 });
      if (!ss) return null;
      prices = ss.signal;
      priceDates = ss.dates;
      tradePrices = ss.price;
    } else if (inputSelection.kind === "workbook") {
      const ws = await getWorkbookSeries(item.ticker, inputSelection, { dateRange });
      if (!ws || ws.closes.length < 50) return null;
      prices = ws.closes;
      priceDates = ws.dates;
    } else {
      const raw = withPriceVariant(await (fetchTickerOHLCV as any)(item.ticker), priceVariantOf(inputSelection));
      if (!raw || raw.adjCloses.length < 50) return null;
      const filtered = filterByDateRange(raw, dateRange);
      prices = filtered.adjCloses;
      priceDates = filtered.dates;
    }

    if (!prices) return null;

    let series = prices;
    let trade: number[] | null = null;
    if (tradePrices && priceDates) {
      const r = resampleDualMaSeries(prices, priceDates, frequency as string, tradePrices);
      series = r.prices;
      trade = r.tradePrices ?? null;
    } else if (!isPair && priceDates && (frequency === "weekly" || frequency === "monthly")) {
      series = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency).closes;
    } else if (!isPair && priceDates && frequency.endsWith("_on_daily")) {
      series = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined).prices;
    }

    if (series.length < (frequency.startsWith("monthly") ? 24 : 50)) return null;

    const s = series;
    const bpy = barsPerYearFor(isPair ? "daily" : frequency);
    const topResults = (await ctx.sweep(s, gridCfg, topK, bpy, trade)) ?? [];
    if (topResults.length === 0) return null;
    return { ticker: item.ticker, name: (item as any).name ?? item.ticker, topK: topResults };
  } catch {
    return null;
  }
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
