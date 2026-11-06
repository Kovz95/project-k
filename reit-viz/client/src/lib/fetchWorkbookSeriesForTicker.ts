// Hand-written from call-site inference (AutoTrendlineBacktest.tsx, PatternScreener.tsx,
// ComboOptimizer, HarsiOptimizer, MomentumOptimizer, RSIRegimeOptimizer)
//
// The live backend has no /api/workbook/series route; the series is derived from
// GET /api/ticker/<sym> ({ dates, metrics }). For a fundamental-metric selection the
// metric's values become `closes` (the series the optimizers consume); otherwise the
// daily close is used. See lib/tickerData.ts.

import { fetchTickerRawSlim, toDenseOHLCV, getDenseSeries, OHLCV_INPUTS, denseSeriesInputs } from "@/lib/tickerData";
import { applyPriceVariant, priceVariantOf } from "@/lib/priceVariant";

export interface WorkbookSeriesResult {
  closes: number[];
  highs: number[];
  lows: number[];
  opens: number[];
  priceDates: string[];
  metric?: string;
}

const PRICE_KINDS = new Set(["close", "price", "ohlcv"]);

export async function fetchWorkbookSeriesForTicker(
  ticker: string,
  selection?: { kind?: string; metric?: string; [key: string]: any }
): Promise<WorkbookSeriesResult | null> {
  const metric = selection?.metric;
  // The selected metric (if any) + OHLCV fallback — not the full record.
  const raw = await fetchTickerRawSlim(ticker, [...OHLCV_INPUTS, ...(metric && !PRICE_KINDS.has(metric) ? denseSeriesInputs(metric) : [])]);
  if (!raw) return null;

  const wantMetric = !!metric && !PRICE_KINDS.has(metric.toLowerCase());

  if (wantMetric) {
    // A name without this metric has no data for it. Falling back to price here
    // made sweeps mix metric rows with price rows under one heading.
    const series = getDenseSeries(raw, metric!);
    if (series.length === 0) return null;
    const closes = series.map((p) => p.value);
    return {
      closes,
      highs: closes,
      lows: closes,
      opens: closes,
      priceDates: series.map((p) => p.time),
      metric,
    };
  }

  const d = toDenseOHLCV(raw);
  if (d.closes.length === 0) return null;
  // Price variant from the Input Series picker (HL/2, OHLC/4, Heikin, Log).
  const v = applyPriceVariant({ opens: d.opens, highs: d.highs, lows: d.lows, closes: d.closes }, priceVariantOf(selection));
  return {
    closes: v.closes,
    highs: v.highs,
    lows: v.lows,
    opens: d.opens,
    priceDates: d.dates,
    metric: "close",
  };
}
