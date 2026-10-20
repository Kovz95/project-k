/**
 * Guidance-at-issuance helpers shared by the Universal screener, Event Lab
 * and the sweep's bundle builder.
 *
 * The 5 computed "<fam> Guidance @Issue vs Cons%" metrics are fixed names, but
 * which family a ticker actually guides on varies — signals/conditions use one
 * SLOT resolved per ticker to the first family with data (dataService's
 * GUIDANCE_ISSUE_METRIC_NAMES order: FFO → AFFO → EBITDA → EPS → Sales).
 */
import { getMetricSeries, GUIDANCE_ISSUE_METRIC_NAMES } from "./dataService";

export const GUIDANCE_SLOT = "Guidance:* @Issue vs Cons%";

/** First guidance-at-issuance series with data for a ticker (sparse prints). */
export async function fetchGuidanceIssuePts(
  ticker: string,
): Promise<{ time: string; value: number }[] | null> {
  for (const name of GUIDANCE_ISSUE_METRIC_NAMES) {
    try {
      const pts = await getMetricSeries(ticker, name, { slim: true });
      if (pts && pts.length > 0) return pts;
    } catch { /* try the next family */ }
  }
  return null;
}

/** Forward-fill a sparse {time,value}[] series onto a bar-date axis. */
export function forwardFillOnDates(
  pts: { time: string; value: number }[],
  dates: string[],
): (number | null)[] {
  const out: (number | null)[] = new Array(dates.length).fill(null);
  if (pts.length === 0) return out;
  const sorted = [...pts].sort((a, b) => (a.time < b.time ? -1 : 1));
  let p = 0;
  let last: number | null = null;
  for (let i = 0; i < dates.length; i++) {
    while (p < sorted.length && sorted[p].time <= dates[i]) {
      if (Number.isFinite(sorted[p].value)) last = sorted[p].value;
      p++;
    }
    out[i] = last;
  }
  return out;
}

/**
 * Indices where a forward-filled series prints a NEW value (first non-null,
 * or a value change) — the issuance/revision bars of a sparse series.
 */
export function printIndices(series: (number | null)[]): number[] {
  const out: number[] = [];
  let prev: number | null = null;
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v == null) continue;
    if (prev === null || v !== prev) out.push(i);
    prev = v;
  }
  return out;
}
