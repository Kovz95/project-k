// Dual MA's Evaluate (pages/DualMAOptimizer.tsx, its Evaluate tab): one configuration's backtest on one series, trade
// by trade. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where the page
// left the result empty and returned, this answers null. It also hands back the bars' dates (the page keeps the
// entries' alone). The page, and the connector's research_evaluate through the screens' worker
// (server/alerts/research.ts), call it.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange, resampleWeekly, getWorkbookSeries } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { resampleDualMaSeries } from "@/lib/dualMaEngine";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { runBacktest, barsPerYearFor, type BacktestResult } from "@/lib/dualMaSweep";

/** The page's state an Evaluate reads. */
export interface DualMaEvaluateInput {
  mode: string; evalTicker: string; selectedTicker: string; filteredTickers: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; frequency: any;
  biasMAType: string; biasLen: number; triggerMAType: string; triggerLen: number; slopeMethod: string; slopeLookback: number; slopeMinPct: number; allowShort: boolean;
}
/** What the page then shows: the backtest, and each entry's date for the Charts hand-off. `dates` are the bars' own. */
export interface DualMaEvaluateOutput {
  result: BacktestResult;
  dates: string[];
  entries: { ticker: string; entries: { date: string; side: "long" | "short" }[] };
}

export async function dualMaEvaluateRun(a: DualMaEvaluateInput): Promise<DualMaEvaluateOutput | null> {
  const { mode, evalTicker, selectedTicker, filteredTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency,
    biasMAType, biasLen, triggerMAType, triggerLen, slopeMethod, slopeLookback, slopeMinPct, allowShort } = a;
  let prices: number[];
  let priceDates: string[];
  // Metric input (M5): `prices` is the signal, `tradePrices` what the backtest trades.
  let tradePrices: number[] | null = null;
  // Symbol the run is on (for the Charts hand-off); "" when not plottable.
  let usedTicker = "";

  if (mode === "basket") {
    if (basketTickers.length === 0) { return null; }
    if (basketMode === "combined") {
      const bkt = buildBasketOhlc(basketTickers, baskets);
      const ohlc = await getBasketOhlc(bkt, dateRange);
      if (!ohlc || ohlc.closes.length < 50) { return null; }
      prices = ohlc.closes;
      priceDates = ohlc.dates;
    } else {
      const first = basketTickers[0];
      usedTicker = first;
      const ss = isMetricInput(inputSelection) ? await loadSignalSeries(first, inputSelection, { dateRange, minBars: 50 }) : null;
      if (isMetricInput(inputSelection)) {
        if (!ss) { return null; }
        prices = ss.signal; priceDates = ss.dates; tradePrices = ss.price;
      } else {
        const raw = withPriceVariant(await (fetchTickerOHLCV as any)(first), priceVariantOf(inputSelection));
        if (!raw || raw.adjCloses.length < 50) { return null; }
        const filtered = filterByDateRange(raw, dateRange);
        prices = filtered.adjCloses;
        priceDates = filtered.dates;
      }
    }
  } else {
    const ticker = evalTicker || selectedTicker || filteredTickers[0]?.ticker;
    if (!ticker) { return null; }
    usedTicker = ticker;
    if (isMetricInput(inputSelection)) {
      const ss = await loadSignalSeries(ticker, inputSelection, { dateRange, minBars: 50 });
      if (!ss) { return null; }
      prices = ss.signal; priceDates = ss.dates; tradePrices = ss.price;
    } else if (inputSelection.kind === "workbook") {
      const ws = await getWorkbookSeries(ticker, inputSelection, { dateRange });
      if (!ws || ws.closes.length < 50) { return null; }
      prices = ws.closes;
      priceDates = ws.dates;
    } else {
      const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
      if (!raw || raw.adjCloses.length < 50) { return null; }
      const filtered = filterByDateRange(raw, dateRange);
      prices = filtered.adjCloses;
      priceDates = filtered.dates;
    }
  }

  // Bar-aligned dates of the resampled series (entry indices → dates).
  let evalDates: string[] = priceDates;
  if (tradePrices) {
    const r = resampleDualMaSeries(prices, priceDates, frequency as string, tradePrices);
    prices = r.prices; evalDates = r.dates; tradePrices = r.tradePrices ?? null;
  } else if (frequency === "weekly" || frequency === "monthly") {
    const rs = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency);
    prices = rs.closes;
    evalDates = Array.isArray(rs.dates) ? rs.dates : priceDates;
  } else if (frequency.endsWith("_on_daily")) {
    const ds = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
    prices = ds.prices;
    evalDates = ds.weekIndex.map((i) => priceDates[i] ?? "");
  }

  if (prices.length < (frequency.startsWith("monthly") ? 24 : 50)) { return null; }

  const result = runBacktest(prices, {
    biasMAType, biasLen, triggerMAType, triggerLen,
    slopeMethod, slopeLookback, slopeMinPct, allowShort,
  }, barsPerYearFor(frequency), tradePrices);
  return { result, dates: evalDates, entries: {
    ticker: usedTicker,
    entries: result.trades.map((t) => ({ date: evalDates[t.entryIdx] ?? "", side: t.side })).filter((e) => !!e.date),
  } };
}
