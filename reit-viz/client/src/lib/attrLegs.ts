/**
 * Computed attribution legs ("Attr: …" pseudo-metrics) for Pairs & Formula ›
 * Pair Math › Correlation. Each one is the trailing-window est-vs-multiple
 * decomposition from lib/attribution rolled over time, e.g. correlate a
 * ticker's rolling multiple-share % against its own price rate.
 *
 * Δln P = Δln M + Δln E (log-%). "Total Δ" IS the rolling price rate; the
 * shares are |mult| / (|mult| + |est|) in percent. Values are signed, so join
 * them with a finite-only inner join (leadLag.alignByTime), never
 * pairMath.alignSeries (which drops values ≤ 0).
 */
import type { MetricGroup } from "@/lib/useMetricFamilyScope";
import {
  loadBasisAlignedAny, buildRollingPath,
  type BasisMode, type BasisPeriod,
} from "@/lib/attribution";

export const ATTR_METRICS = [
  "Attr: Multiple Δ",
  "Attr: Estimate Δ",
  "Attr: Total Δ (price rate)",
  "Attr: Multiple share %",
  "Attr: Estimate share %",
] as const;

export const isAttrMetric = (m: string) => m.startsWith("Attr: ");

/** Pinned above the family tabs in a leg's metric picker. */
export const ATTR_GROUPS: readonly MetricGroup[] = [
  { category: "Attribution (computed)", metrics: [...ATTR_METRICS] },
];

export interface AttrLegOpts {
  /** Trailing decomposition window in trading days. */
  win: number;
  basis: BasisMode;
  period: BasisPeriod;
}

export const DEFAULT_ATTR_OPTS: AttrLegOpts = { win: 63, basis: "auto", period: "FY2" };

/** One computed attribution leg as a {time, value} series ([] when the ticker
 *  has no usable estimate basis). */
export async function loadAttrLeg(
  ticker: string,
  metric: string,
  opts: AttrLegOpts,
): Promise<Array<{ time: string; value: number }>> {
  const res = await loadBasisAlignedAny(ticker, opts.basis, opts.period);
  if (!res) return [];
  return buildRollingPath(res.aligned, 0, opts.win).map((p) => {
    let v: number;
    if (metric === "Attr: Multiple Δ") v = p.mult;
    else if (metric === "Attr: Estimate Δ") v = p.est;
    else if (metric === "Attr: Total Δ (price rate)") v = p.total;
    else {
      const denom = Math.abs(p.mult) + Math.abs(p.est);
      const multShare = denom > 1e-12 ? (Math.abs(p.mult) / denom) * 100 : 50;
      v = metric === "Attr: Multiple share %" ? multShare : 100 - multShare;
    }
    return { time: p.date, value: v };
  });
}
