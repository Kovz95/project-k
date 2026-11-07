// Whether a Scanner or Pairs bucket beat an ordinary day. No app imports, so the
// pair engine, its worker and the tests can all load it.

/** How often a bucket's trade worked: the share of its 20-day moves that went
 *  the way its average went. Not `hit_20d`, which counts reversals by bucket
 *  side, and with opposite signs for singles and pairs. */
export function tradeHitOf(b: { avg_20d?: number | null; up_20d?: number | null } | null | undefined): number | null {
  if (!b || b.avg_20d == null || b.up_20d == null) return null;
  return b.avg_20d >= 0 ? b.up_20d : 100 - b.up_20d;
}

/** Share of all `days`-bar moves in a series that went up, in percent. */
export function upShare(values: number[], days = 20): number | null {
  let up = 0, all = 0;
  for (let i = 0; i + days < values.length; i++) {
    if (!(values[i] > 0)) continue;
    all++;
    if (values[i + days] > values[i]) up++;
  }
  return all ? (up / all) * 100 : null;
}

/** What "actionable" takes. Most stocks rise over most 20-day periods, so the
 *  bucket has to beat the name's own rate, not 50%. 20-day windows overlap, so n
 *  overstates the evidence; the bar on it matches the Scanner pair alert. */
export const EDGE_RULE = { minBeatPts: 5, minN: 100, minMovePct: 0.3 };

export interface TradeEdge {
  worked: number | null;
  /** How often any 20-day period went the same way. */
  normal: number | null;
  label: string;
}

export function tradeEdge(
  b: { n: number; avg_20d?: number | null; up_20d?: number | null },
  normalUp: number | null,
): TradeEdge {
  const worked = tradeHitOf(b);
  if (worked == null || normalUp == null) return { worked, normal: null, label: "NO edge (not enough history to judge)" };
  const normal = b.avg_20d! >= 0 ? normalUp : 100 - normalUp;
  const beat = worked - normal;
  const label =
    Math.abs(b.avg_20d!) <= EDGE_RULE.minMovePct ? "NO edge (the average move is too small to trade)" :
    beat < 0 ? "NO edge (worse than an ordinary day — do not trade)" :
    beat >= EDGE_RULE.minBeatPts && b.n >= EDGE_RULE.minN ? "actionable edge" :
    "marginal edge";
  return { worked, normal, label };
}

/** The sentence's evidence, e.g. "went that way 66% of the time vs 49% normally". */
export function edgeEvidence(e: TradeEdge): string {
  if (e.worked == null || e.normal == null) return "too little history to compare";
  return `went that way ${e.worked.toFixed(0)}% of the time vs ${e.normal.toFixed(0)}% normally`;
}
