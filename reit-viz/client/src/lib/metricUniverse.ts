/**
 * The app-wide metric universe for pickers: every metric the loaded universe
 * exposes (`TickerMeta.metrics`), plus the client-derived pseudo-metrics
 * (Volume, SI Δ, HV, "(Default)" slots, guidance @Issue), plus a curated base
 * list that is always offered (metrics every data mode is expected to carry —
 * `isMetricUnavailable` still hides any the loaded data cannot back).
 *
 * Before docs/metric-picker-rollout-plan.md every picker built this union
 * itself with its own curated list (ten of them, all slightly different).
 * This is the single source now; page subsets are expressed as category /
 * family predicates on the picker, never as separate lists.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTickers, getTickersCacheSync } from "@/lib/dataService";
import { DERIVED_METRICS } from "@/lib/metricCategories";
import { reportedMetricNames, useMetricCatalogVersion } from "@/lib/metricCatalog";

/** Union of the former page-local curated lists (Pairs, Ranking, Screener,
 *  Scatter, Valuation, FactorBacktest, BasketMetricInspector,
 *  CorrelationPickerPanel, PairRatios, Correlation, Distributions). */
export const CURATED_BASE_METRICS: readonly string[] = [
  // Price
  "close", "open", "high", "low",
  // Default pseudo-metrics (resolved per ticker from the Universe-tab rules)
  "EPS (Default)", "EPS FY1 (Default)", "EPS Growth (Default)", "EPS Growth FY1 (Default)",
  // Multiples
  "P/E LTM", "P/E FY2", "P/S LTM", "P/S FY2",
  "EV/EBITDA LTM", "EV/EBITDA FY2", "P/FFO LTM", "P/FFO FY2",
  "P/AFFO LTM", "P/AFFO FY2", "Implied Cap Rate", "Enterprise Value",
  // Yields
  "FFO Yield LTM", "FFO Yield FY2", "AFFO Yield LTM", "AFFO Yield FY2", "Dividend Yield",
  // Estimates / reported
  "EPS FY1", "EPS FY2", "EPS LTM", "EPS FY0",
  "FFO FY1", "FFO FY2", "FFO LTM", "FFO FY0",
  "AFFO FY1", "AFFO FY2", "AFFO LTM", "AFFO FY0",
  "EBITDA FY1", "EBITDA FY2", "EBITDA LTM",
  "Sales FY1", "Sales FY2", "Sales LTM",
  "Dividend",
  // Growth
  "FY1 EPS Growth", "FY2 EPS Growth", "FY1 FFO Growth", "FY2 FFO Growth",
  "FY1 AFFO Growth", "FY2 AFFO Growth", "FY2 EBITDA Growth", "Sales growth (FY2)",
  // Performance
  "1Y Price Chg%", "6M Price Chg%", "3M Price Chg%", "1M Price Chg%",
  "52wk High", "52wk Low", "% off 52wk High", "% off 52wk Low",
  // Ratings / sentiment
  "Short Interest%", "Buy Ratings", "Hold Ratings", "Sell Ratings", "Bull%", "Bear%",
];

/** Pure union: curated base + derived + every ticker's metrics (+ extras). */
/** Structural ticker shape: both TickerMeta flavours (dataService / @shared/schema) fit. */
type HasMetrics = { metrics?: readonly string[] | null };
export function metricUniverseFrom(tickers: readonly HasMetrics[] | null | undefined, extra?: readonly string[]): string[] {
  // + the cross-company concept metrics the loaded fundamentals back ("Reported · FFO per share (Q)")
  const s = new Set<string>([...CURATED_BASE_METRICS, ...DERIVED_METRICS, ...reportedMetricNames(), ...(extra ?? [])]);
  for (const t of tickers ?? []) for (const m of t.metrics || []) s.add(m);
  return [...s];
}

/**
 * Hook: the metric universe, recomputed when the ticker list resolves. Uses
 * the same react-query key every page already warms, so no extra fetch.
 * `extra` adds host-specific names (e.g. "Attr: …" pseudo-metrics).
 */
export function useMetricUniverse(extra?: readonly string[]): string[] {
  const { data } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers, staleTime: 5 * 60_000 });
  const tickers = data ?? getTickersCacheSync();
  const extraKey = extra ? extra.join("\u0001") : "";
  const catalogVersion = useMetricCatalogVersion(); // concept metrics appear once the catalog loads
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => metricUniverseFrom(tickers, extra), [tickers, extraKey, catalogVersion]);
}
