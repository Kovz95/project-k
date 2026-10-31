/**
 * Cross-section templates on the REPORTED numbers (docs/fundamentals-
 * integration-plan.md, Phase E / P7). One place for the metric lists the
 * Heatmap "Reported KPIs" template, the Ranking "Reported growth & quality"
 * template and the Scatter presets share, all spelled with the virtual
 * cross-company names (`Reported · <concept> (Q)…`, the reported × market
 * ratios), so every uploaded company that maps the concept takes part and
 * nothing is tied to a ticker.
 */
import { conceptMetricName } from "@shared/fundamentalConcepts";
import { transformName } from "@shared/fundamentalTransforms";
import { conceptSignalMetric } from "@/lib/fundamentalSignals";

/** Level of a quarterly concept. */
const level = (concept: string) => conceptMetricName(concept, "Q");
/** Trailing-twelve-month YoY of a quarterly flow concept ("… (Q) TTM YoY %"). */
const ttmYoy = (concept: string) => transformName(level(concept), "YoY", "%", true);
/** Acceleration of that TTM growth rate: "… (Q) TTM YoY % ΔQoQ" (pts; + = accelerating). */
const ttmYoyAccel = (concept: string) => transformName(level(concept), "YoY", "%", true, "ΔQoQ");
/** Acceleration of a percent-unit concept that is already a growth rate (SS NOI growth): its QoQ change in pts. */
const levelAccel = (concept: string) => transformName(level(concept), "QoQ", "Δpts");

export const REPORTED_LEVERAGE = "Net debt / Reported EBITDA (annualised)";
export const REPORTED_PAYOUT_AFFO = "Reported Payout (AFFO)";
export const REPORTED_P_FFO_TTM = "P / Reported FFO (TTM)";

export interface ReportedKpiColumn {
  metric: string;
  /** short header */
  short: string;
  lowerIsGreen: boolean;
}

/** Heatmap "Reported KPIs": one column per headline operating KPI, every covered name, period chip per cell. */
export const REPORTED_KPI_COLUMNS: ReportedKpiColumn[] = [
  { metric: level("ss_noi_growth"), short: "SS NOI growth", lowerIsGreen: false },
  { metric: level("occupancy"), short: "Occupancy", lowerIsGreen: false },
  { metric: level("leasing_spread_cash"), short: "Cash leasing spread", lowerIsGreen: false },
  { metric: conceptSignalMetric("ffo_ps", "yoy"), short: "FFO/sh YoY", lowerIsGreen: false },
  { metric: ttmYoy("affo_ps"), short: "AFFO/sh TTM YoY", lowerIsGreen: false },
  { metric: ttmYoyAccel("ffo_ps"), short: "FFO/sh accel", lowerIsGreen: false },
  { metric: level("net_debt_ebitda"), short: "Net debt / EBITDA", lowerIsGreen: true },
];

export interface ReportedRankingTemplate {
  metrics: string[];
  /** −1 = lower is better */
  metricDirections: Record<string, number>;
  /** composite weights (relative) */
  metricWeights: Record<string, number>;
}

/** Ranking "Reported growth & quality": growth of the per-share cash metrics, operating quality, leverage. */
export const REPORTED_RANKING_TEMPLATE: ReportedRankingTemplate = {
  metrics: [
    ttmYoy("ffo_ps"), ttmYoy("affo_ps"), level("ss_noi_growth"), level("occupancy"), level("leasing_spread_cash"),
    REPORTED_LEVERAGE, REPORTED_PAYOUT_AFFO,
  ],
  metricDirections: { [REPORTED_LEVERAGE]: -1, [REPORTED_PAYOUT_AFFO]: -1 },
  metricWeights: {
    [ttmYoy("ffo_ps")]: 2, [ttmYoy("affo_ps")]: 2, [level("ss_noi_growth")]: 1.5, [level("occupancy")]: 1,
    [level("leasing_spread_cash")]: 1, [REPORTED_LEVERAGE]: 1.5, [REPORTED_PAYOUT_AFFO]: 0.5,
  },
};

/** Ranking "Reported acceleration" (docs/fundamental-drivers-plan.md Phase 0): is the growth rate
 *  itself rising or rolling over? ΔQoQ of the TTM YoY growth of the per-share cash metrics and
 *  revenue, plus the QoQ change of same-store NOI growth (already a rate). Higher = accelerating. */
export const REPORTED_ACCEL_RANKING_TEMPLATE: ReportedRankingTemplate = {
  metrics: [ttmYoyAccel("ffo_ps"), ttmYoyAccel("affo_ps"), ttmYoyAccel("revenue"), levelAccel("ss_noi_growth"), ttmYoy("ffo_ps"), level("ss_noi_growth")],
  metricDirections: {},
  metricWeights: {
    [ttmYoyAccel("ffo_ps")]: 2, [ttmYoyAccel("affo_ps")]: 2, [ttmYoyAccel("revenue")]: 1, [levelAccel("ss_noi_growth")]: 1.5,
    [ttmYoy("ffo_ps")]: 0.5, [level("ss_noi_growth")]: 0.5,
  },
};

/** Pairs templates: A/B of the same reported concept (occupancy gap, margin spread, reported multiple vs multiple). */
export const REPORTED_PAIR_TEMPLATES: { label: string; metricA: string; metricB: string }[] = [
  { label: "Reported occupancy / occupancy", metricA: level("occupancy"), metricB: level("occupancy") },
  { label: "Reported NOI margin / NOI margin", metricA: level("noi_margin"), metricB: level("noi_margin") },
  { label: "Reported SS NOI growth / SS NOI growth", metricA: level("ss_noi_growth"), metricB: level("ss_noi_growth") },
  { label: "P / Reported FFO (TTM) / same", metricA: REPORTED_P_FFO_TTM, metricB: REPORTED_P_FFO_TTM },
];

/** Scatter presets: reported growth / quality / leverage against the Street's multiple. */
export const REPORTED_SCATTER_PRESETS: { label: string; x: string; y: string; z?: string }[] = [
  { label: "Reported FFO growth vs P/FFO", x: "P/FFO FY2", y: ttmYoy("ffo_ps") },
  { label: "Reported AFFO growth vs P/AFFO", x: "P/AFFO FY2", y: ttmYoy("affo_ps") },
  { label: "Reported SS NOI growth vs P/FFO", x: "P/FFO FY2", y: level("ss_noi_growth") },
  { label: "Reported FFO acceleration vs P/FFO", x: "P/FFO FY2", y: ttmYoyAccel("ffo_ps") },
  { label: "Reported leverage vs P/FFO", x: REPORTED_LEVERAGE, y: "P/FFO FY2" },
  { label: "Reported occupancy vs implied cap rate", x: level("occupancy"), y: "Implied Cap Rate" },
];
