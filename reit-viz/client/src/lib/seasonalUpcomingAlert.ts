// Seasonal Patterns' Upcoming panel's "Alert me" (pages/eventlab/PerfFamily.tsx UpcomingWindowsPanel), moved as it
// stood, so the connector's worker (server/alerts/pageScreenSpecs.ts) saves what the panel saves.
import { isCoarse, type MetricView } from "@/lib/metricView";
import type { SeasonalScanOpts } from "@shared/seasonalScan";
import type { SeasonalPatternRow, SeasonalView } from "@/lib/seasonalWindows";
import type { UpcomingDir } from "@/lib/seasonalUpcomingDefaults";

/** The panel's "Alert me" name. */
export const seasonalUpcomingScreenName = (mv: MetricView, dirFilter: UpcomingDir, lookaheadDays: number): string =>
  `Seasonality${mv.isPrice ? "" : ` (${mv.metric})`} · ${dirFilter === "all" ? "windows" : `${(dirFilter === "bullish" ? mv.words.up : mv.words.down).toLowerCase()} windows`} · next ${lookaheadDays}d`;

/** `data` = the visible rows (filters / rank / Show N applied); `scan` + `view` go into the spec so the nightly run sees
 *  the same windows. */
export function seasonalUpcomingScreenSpec(data: SeasonalPatternRow[], scan: SeasonalScanOpts, view: SeasonalView, lookaheadDays: number, dirFilter: UpcomingDir, mv: MetricView): { error: string } | { spec: Record<string, unknown> & { tickers: string[] }; summary: string } {
  const { minDays, maxDays } = scan;
  const tickers = [...new Set(data.map((r) => r.ticker))];
  if (tickers.length === 0) return { error: "No seasonal pattern rows in scope." };
  return {
    // The page's scan + window filters / rank / Show N, so the
    // nightly run reports the same windows this table lists.
    // Metric runs add metric / change / unit / words (absent = price, so older alerts are unchanged).
    spec: { tickers, minYears: scan.minYears, minDays, maxDays, steps: scan.steps, grid: scan.grid, top: scan.top, distinct: scan.distinct, view, lookaheadDays, dirFilter,
      ...(mv.isPrice ? {} : { metric: mv.metric, change: mv.mode, unit: mv.unit, words: { up: mv.words.up, down: mv.words.down } }),
      // Weekly / monthly bars (absent = daily, every alert saved before 2026-11-20).
      ...(isCoarse(mv) ? { bar: mv.bar } : {}) },
    summary: `Every night: check ${tickers.length} names and report ${dirFilter === "all" ? "" : `${(dirFilter === "bullish" ? mv.words.up : mv.words.down).toLowerCase()} `}seasonal windows${mv.isPrice ? "" : ` in ${mv.label}`} that go live or start within ${lookaheadDays} days.`,
  };
}

/** What the alert reopens with: the panel's own controls (its serialize) and the run's metric and bars. */
export const seasonalUpcomingScreenConfig = (panel: Record<string, unknown>, mv: MetricView) => ({ ...panel, ...(mv.isPrice ? {} : { metric: mv.metric, changeMode: mv.mode }), ...(isCoarse(mv) ? { barMode: mv.bar } : {}) });
