// Metric features for Similar Setups / Setups Screener (docs/metric-expansion-partial-plan.md P13).
// Up to two workbook-metric features join the price feature vector, z-normalised like the
// others; matching and outcomes are unchanged (forward returns stay on price).
//
// A metric feature is a plain key in the page's enabled-feature set, so it persists with the
// rest: "m:<kind>:<metric>", e.g. "m:z252:P/FFO FY2" (the metric's 252-bar z-score) or
// "m:chg63:FFO FY2" (its 63-bar change: % for multiples / estimates, bp for yields, level for
// series that can reach zero — the shared change rules), e.g. estimate-revision momentum.
import { carryForwardOntoDates, changeBy } from "@shared/metricChange";
import { densityGate } from "@shared/metricDensity";
import { maxStaleLag } from "@shared/derivedMetrics";
import { clientSeriesChangeSpec } from "@/lib/metricChangeClient";

export type MetricFeatureKind = "z252" | "chg63";
export const METRIC_FEATURE_KINDS: Record<MetricFeatureKind, { label: string; short: string }> = {
  z252: { label: "z-score (252 bars)", short: "z(252)" },
  chg63: { label: "63-bar change", short: "Δ63" },
};
/** At most this many metric features at once. */
export const MAX_METRIC_FEATURES = 2;
const PREFIX = "m:";

export const metricFeatureKey = (kind: MetricFeatureKind, metric: string): string => `${PREFIX}${kind}:${metric}`;
export const isMetricFeatureKey = (key: string): boolean => key.startsWith(PREFIX);

export function parseMetricFeatureKey(key: string): { kind: MetricFeatureKind; metric: string } | null {
  if (!key.startsWith(PREFIX)) return null;
  const rest = key.slice(PREFIX.length);
  const i = rest.indexOf(":");
  if (i < 0) return null;
  const kind = rest.slice(0, i) as MetricFeatureKind;
  const metric = rest.slice(i + 1);
  return METRIC_FEATURE_KINDS[kind] && metric ? { kind, metric } : null;
}

export function metricFeatureLabel(key: string): string {
  const p = parseMetricFeatureKey(key);
  if (!p) return key;
  if (p.kind === "chg63") {
    const u = clientSeriesChangeSpec(p.metric).unit;
    return `${p.metric} Δ63${u ? ` (${u})` : ""}`;
  }
  return `${p.metric} ${METRIC_FEATURE_KINDS[p.kind].short}`;
}

/** The metric features in an enabled set, in a stable order (max MAX_METRIC_FEATURES). */
export function metricFeatureKeys(enabled: Iterable<string>): string[] {
  return [...enabled].filter((k) => parseMetricFeatureKey(k)).sort().slice(0, MAX_METRIC_FEATURES);
}
/** The distinct metrics those features read. */
export const metricsOfFeatures = (keys: string[]): string[] =>
  [...new Set(keys.map((k) => parseMetricFeatureKey(k)?.metric).filter((m): m is string => !!m))];

export type MetricCols = Record<string, (number | null)[]>;

/** Carry each metric onto the price dates (as of its own date, stale after maxStaleLag). A
 *  metric that's quarterly / monthly (density gate) or missing is left out, with why. */
export function metricColsFromPoints(
  times: string[],
  series: Record<string, { time: string; value: number }[] | null | undefined>,
): { cols: MetricCols; skipped: Record<string, string> } {
  const cols: MetricCols = {};
  const skipped: Record<string, string> = {};
  for (const [m, pts] of Object.entries(series)) {
    if (!pts || pts.length === 0) { skipped[m] = `no ${m}`; continue; }
    const g = densityGate("seasonal", pts);
    if (g.verdict === "block") { skipped[m] = `${m}: ${g.reason}`; continue; }
    const v = carryForwardOntoDates(pts, times, maxStaleLag(m));
    if (!v.some((x) => x !== null)) { skipped[m] = `no ${m} on these dates`; continue; }
    cols[m] = v;
  }
  return { cols, skipped };
}

/** Load the metrics for one name and carry them onto its price dates. */
export async function loadMetricCols(ticker: string, times: string[], metrics: string[]): Promise<{ cols: MetricCols; skipped: Record<string, string> }> {
  if (metrics.length === 0) return { cols: {}, skipped: {} };
  const { getMetricSeries } = await import("@/lib/dataService");
  const entries = await Promise.all(metrics.map(async (m) => [m, await getMetricSeries(ticker, m, { slim: true }).catch(() => null)] as const));
  return metricColsFromPoints(times, Object.fromEntries(entries));
}

/** The raw feature series (aligned to the price dates; NaN where it can't be read). Causal:
 *  bar i reads the metric at bars ≤ i only. Null when the metric isn't loaded. */
export function computeMetricFeature(key: string, cols: MetricCols | null | undefined): number[] | null {
  const p = parseMetricFeatureKey(key);
  const v = p ? cols?.[p.metric] : null;
  if (!p || !v) return null;
  const n = v.length;
  const out = new Array<number>(n).fill(NaN);
  if (p.kind === "chg63") {
    const spec = clientSeriesChangeSpec(p.metric);
    for (let i = 63; i < n; i++) {
      const c = changeBy(v[i - 63], v[i], spec);
      if (c !== null && Number.isFinite(c)) out[i] = c;
    }
    return out;
  }
  // z252: (x − mean) / sd over the trailing 252 bars, all of them present.
  const W = 252;
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i];
    if (x !== null && Number.isFinite(x)) { sum += x; sum2 += x * x; cnt++; }
    if (i >= W) {
      const y = v[i - W];
      if (y !== null && Number.isFinite(y)) { sum -= y; sum2 -= y * y; cnt--; }
    }
    if (i >= W - 1 && cnt === W && x !== null) {
      const mean = sum / W;
      const sd = Math.sqrt(Math.max(0, sum2 / W - mean * mean));
      if (sd > 1e-12) out[i] = (x - mean) / sd;
    }
  }
  return out;
}
