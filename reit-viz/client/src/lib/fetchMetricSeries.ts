// fetchMetricSeries: returns a dense [{time, value}] series for one metric.
// Used in EvaluatorPanel, Attribution, Distributions, FactorBacktest, MacroRegime,
// RelativeStrength, SigmaMove, signalUtils.
//
// The live backend has no /api/metric-series route; the metric comes from
// GET /api/ticker/<sym> ({ dates, metrics }). See lib/tickerData.ts.

import { fetchTickerRawSlim, getDenseSeries, denseSeriesInputs } from "@/lib/tickerData";
import { isDefaultMetricName, resolveDefaultMetricFor } from "@/lib/defaultEarningsMetric";
import { getTickers } from "@/lib/dataService";

export type MetricSeriesPoint = { time: string; value: number };

/** Warm one slim record holding every series `metrics` read for `ticker`, so
 *  the fetchMetricSeries calls that follow — even sequential ones — share it
 *  instead of each making a request. */
export async function prefetchDenseSeries(ticker: string, metrics: string[]): Promise<void> {
  const metas = metrics.some(isDefaultMetricName) ? await getTickers() : null;
  const meta = metas?.find((t) => t.ticker === ticker);
  const inputs = metrics.flatMap((m) => denseSeriesInputs(isDefaultMetricName(m) ? resolveDefaultMetricFor(m, meta) : m));
  await fetchTickerRawSlim(ticker, inputs).catch(() => {});
}

export async function fetchMetricSeries(
  ticker: string,
  metric: string,
  _opts?: { start?: string; end?: string; [key: string]: any }
): Promise<MetricSeriesPoint[]> {
  // Default pseudo-metrics: resolve per ticker via the Universe-tab rules.
  if (isDefaultMetricName(metric)) {
    const metas = await getTickers();
    metric = resolveDefaultMetricFor(metric, metas.find((t) => t.ticker === ticker));
  }
  // One metric (+ its stale-multiple inputs), not the full record.
  const raw = await fetchTickerRawSlim(ticker, denseSeriesInputs(metric));
  if (!raw) return [];
  let series = getDenseSeries(raw, metric);

  // Optional client-side date-range trim (the original API accepted start/end).
  const start = _opts?.start;
  const end = _opts?.end;
  if (start || end) {
    series = series.filter(
      (p) => (!start || p.time >= start) && (!end || p.time <= end)
    );
  }
  return series;
}
