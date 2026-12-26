// Ranking's templates (pages/Ranking.tsx's Templates menu), moved out of the page as they stood: the built-in ones,
// how a saved one is read from /api/ranking-templates, and the order a template sets. The connector's run
// (server/alerts/pageRuns.ts, research-ranking) reads them from here, as the page does.
import { REPORTED_RANKING_TEMPLATE, REPORTED_ACCEL_RANKING_TEMPLATE } from "@/lib/reportedTemplates";

export interface RankingTemplate {
  label: string;
  metrics: string[];
  showRevisions?: boolean;
  revMetric?: string;
  /** Composite signs seeded by the template (−1 = lower is better). */
  metricDirections?: Record<string, number>;
  /** Composite weights seeded by the template (relative; absent = equal). */
  metricWeights?: Record<string, number>;
  /** Column toggles / sort / history window the template turns on. */
  colVis?: Partial<Record<"value" | "zScore" | "histPctile" | "histZScore" | "sparkline", boolean>>;
  sortCol?: string;
  sortDir?: "asc" | "desc";
  sparklineLookback?: number;
}

export interface CustomTemplate {
  id: number;
  label: string;
  metrics: string[];
  showRevisions: boolean;
  revMetric: string | null;
  metricWeights?: Record<string, number> | null;
  metricDirections?: Record<string, number> | null;
}

export const RANKING_TEMPLATES: RankingTemplate[] = [
  // Reported numbers (uploaded fundamentals): growth of the per-share cash
  // metrics, operating quality, leverage — the cross-company `Reported ·`
  // names, so every covered company ranks (plan P7).
  {
    label: "Reported growth & quality",
    metrics: REPORTED_RANKING_TEMPLATE.metrics,
    metricDirections: REPORTED_RANKING_TEMPLATE.metricDirections,
    metricWeights: REPORTED_RANKING_TEMPLATE.metricWeights,
  },
  // Second-derivative read: is the reported growth rate accelerating or rolling over
  // (docs/fundamental-drivers-plan.md Phase 0).
  {
    label: "Reported acceleration",
    metrics: REPORTED_ACCEL_RANKING_TEMPLATE.metrics,
    metricDirections: REPORTED_ACCEL_RANKING_TEMPLATE.metricDirections,
    metricWeights: REPORTED_ACCEL_RANKING_TEMPLATE.metricWeights,
  },
  {
    label: "Rel Value",
    metrics: [
      "P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2", "FFO Yield FY2",
      "Dividend Yield", "FY1 FFO Growth", "FY2 FFO Growth", "% off 52wk High", "1M Price Chg%",
      "Short Interest%", "SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "P/FFO LTM", "P/AFFO LTM", "P/E LTM",
      "EV/EBITDA LTM", "AFFO Yield FY2", "FFO Yield LTM", "AFFO Yield LTM", "FY1 AFFO Growth",
      "FY2 AFFO Growth", "FY1 EPS Growth", "FY2 EPS Growth",
    ],
  },
  {
    label: "REIT FFO Overview",
    metrics: ["P/FFO FY2", "FFO FY2", "FY2 FFO Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "FFO FY2",
  },
  {
    label: "REIT AFFO Overview",
    metrics: ["P/AFFO FY2", "AFFO FY2", "FY2 AFFO Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "AFFO FY2",
  },
  {
    label: "EPS Overview",
    metrics: ["P/E FY2", "EPS FY2", "FY2 EPS Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "EPS FY2",
  },
  {
    label: "Valuation Multiples",
    metrics: ["P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2", "Dividend Yield"],
  },
  {
    label: "Estimate Revisions",
    metrics: ["FFO FY2", "FFO FY1", "AFFO FY2", "EPS FY2"],
    showRevisions: true,
    revMetric: "FFO FY2",
  },
  {
    label: "Yields & Income",
    metrics: ["FFO Yield FY2", "AFFO Yield FY2", "Dividend Yield"],
  },
  {
    label: "Growth",
    metrics: ["FY2 FFO Growth", "FY2 AFFO Growth", "FY2 EPS Growth", "1Y Price Chg%"],
  },
  {
    label: "Multiples & Growth",
    metrics: [
      "P/FFO FY2", "P/AFFO FY2", "FY1 AFFO Growth", "FY1 FFO Growth", "FY2 AFFO Growth",
      "FY2 FFO Growth",
    ],
  },
  {
    label: "Short Squeeze Screen",
    metrics: ["Short Interest%", "SI Δ 1M", "SI Δ 3M", "P/FFO FY2", "1M Price Chg%"],
  },
  {
    label: "Performance",
    metrics: ["1M Price Chg%", "3M Price Chg%", "6M Price Chg%", "1Y Price Chg%", "% off 52wk High"],
  },
  // The retired Relative Strength Engine's default framework (its XS/TS blend
  // is the Validate tab's "XS share"); signs per its metric directions.
  {
    label: "Relative Strength",
    metrics: ["P/AFFO FY2", "P/FFO FY2", "FY2 AFFO Growth", "Dividend Yield", "3M Price Chg%", "% off 52wk High"],
    metricDirections: { "P/AFFO FY2": -1, "P/FFO FY2": -1 },
  },
  // The retired Ridge Ranker's features on workbook metrics (12-1M / 3M
  // momentum, valuation richness, short-interest change; its 63d vol has no
  // metric). Validate › Fitted weights is the ridge.
  {
    label: "Ridge Ranker",
    metrics: ["1Y Price Chg%", "3M Price Chg%", "P/FFO FY2", "SI Δ 3M"],
    metricDirections: { "P/FFO FY2": -1, "SI Δ 3M": -1 },
  },
  // The retired /spread page: Dividend Yield − Treasury as a metric
  // (lib/divSpreadSeries). Value = spread, Hist Z / Hist % = its z-score and
  // history percentile over the history window, sparkline = the trail.
  {
    label: "Dividend Spread",
    metrics: ["Dividend Yield − 10Y Treasury", "Dividend Yield − 2Y Treasury"],
    colVis: { histZScore: true, histPctile: true },
    sortCol: "sub:hz::Dividend Yield − 10Y Treasury",
    sortDir: "desc",
    sparklineLookback: 1260,
  },
  // Seasonal Rank (docs/seasonal-rank-plan.md): point-in-time seasonal edge
  // (prior years only, vs subindustry peers) with momentum and value for context.
  // Validate tests it month-end by month-end like any composite.
  {
    label: "Seasonal",
    metrics: ["Seasonal edge 1M vs peers", "Seasonal edge 3M vs peers", "Seasonal avg return 1M", "3M Price Chg%", "P/FFO FY2"],
    metricDirections: { "P/FFO FY2": -1 },
    sortCol: "sub:val::Seasonal edge 1M vs peers",
    sortDir: "desc",
  },
];

/** The order a built-in template sets (its own, else the composite: highest first when it signs its metrics). A saved
 *  template sets the composite, lowest first (the menu's custom items). */
export function templateOrder(t: RankingTemplate): { sortCol: string; sortDir: "asc" | "desc" } {
  return { sortCol: t.sortCol ?? "compositeZ", sortDir: t.sortDir ?? (t.metricDirections ? "desc" : "asc") };
}

/** The saved templates as /api/ranking-templates answers them (metrics and weights may come as JSON text). */
export function customTemplatesFrom(backendTemplatesRaw: any[]): CustomTemplate[] {
  const parseJson = (raw: any) => {
    if (!raw) return null;
    if (typeof raw === "string") {
      try { return JSON.parse(raw); } catch { return null; }
    }
    return raw;
  };
  return backendTemplatesRaw.map((t: any) => ({
    id: t.id,
    label: t.label,
    metrics: typeof t.metrics === "string" ? JSON.parse(t.metrics) : t.metrics,
    showRevisions: !!t.showRevisions,
    revMetric: t.revMetric,
    metricWeights: parseJson(t.metricWeights),
    metricDirections: parseJson(t.metricDirections),
  }));
}
