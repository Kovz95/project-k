/**
 * Pattern resolution for uploaded-fundamentals metrics.
 *
 * Uploaded metric names are user-defined ("Fund: FFO/sh (Q)", "Fund: Same-
 * Store NOI YoY% (Q)", …), so signals and study conditions can't reference
 * them statically. They instead reference a PATTERN — "Fund:* Accel",
 * "Fund:* Surprise%" — which resolves per ticker to the best concrete metric:
 * report-date-stamped only (never the " PE)" twins), preferring quarterly
 * over half-year over annual cadence, and FFO-family names over the rest
 * (the canonical REIT flow metric) so multi-metric uploads pick the series
 * a REIT analyst would expect.
 */
import { getTickers, getTickersCacheSync, getMetricSeries, GUIDANCE_ISSUE_METRIC_NAMES } from "./dataService";

export const FUND_PATTERN_PREFIX = "Fund:* ";

/** Derived-series kinds a pattern can target ("" = the raw actuals series). */
export type FundKind = "" | "YoY%" | "Accel" | "TTM" | "P/TTM" | "Surprise%";

export function isFundPattern(metric: string): boolean {
  return metric.startsWith(FUND_PATTERN_PREFIX);
}

export function fundPattern(kind: FundKind): string {
  return `${FUND_PATTERN_PREFIX}${kind}`.trimEnd();
}

const CADENCE_RANK: Record<string, number> = { Q: 0, H: 1, FY: 2 };

function familyRank(name: string): number {
  const s = name.toLowerCase();
  if (/ffo/.test(s) && !/affo/.test(s)) return 0;
  if (/affo/.test(s)) return 1;
  if (/\beps\b|earnings per/.test(s)) return 2;
  return 3;
}

/**
 * Resolve a derived-series kind against a ticker's metric-name list.
 * Returns the concrete metric key (e.g. "Fund: FFO/sh Accel (Q)") or null.
 */
export function resolveFundMetric(tickerMetrics: string[], kind: FundKind): string | null {
  // "Fund: <base name>[ <kind>] (<cadence>)" — base name must not itself end
  // with another derived suffix, which the kinds' own words guarantee.
  const suffix = kind === "" ? "" : ` ${kind}`;
  const re = new RegExp(
    `^Fund: (.+)${suffix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} \\((Q|H|FY)\\)$`,
  );
  let best: { name: string; rank: number } | null = null;
  for (const m of tickerMetrics) {
    const match = re.exec(m);
    if (!match) continue;
    // The raw-series pattern ("" kind) must not swallow derived keys.
    if (kind === "" && / (YoY%|Accel|TTM|P\/TTM|Surprise%|2Y Stack%|3Y Stack%) \((Q|H|FY)\)$/.test(m)) continue;
    const rank = CADENCE_RANK[match[2]] * 10 + familyRank(match[1]);
    if (!best || rank < best.rank) best = { name: m, rank };
  }
  return best?.name ?? null;
}

/** Resolve a "Fund:* <kind>" pattern for a ticker (loads ticker meta once). */
export async function resolveFundPattern(ticker: string, pattern: string): Promise<string | null> {
  if (!isFundPattern(pattern)) return pattern;
  const kind = pattern.slice(FUND_PATTERN_PREFIX.length) as FundKind;
  let metas = getTickersCacheSync();
  if (!metas || metas.length === 0) {
    try { metas = await getTickers(); } catch { return null; }
  }
  const meta = (metas || []).find((t: any) => t.ticker === ticker.toUpperCase());
  if (!meta || !Array.isArray(meta.metrics)) return null;
  return resolveFundMetric(meta.metrics, kind);
}

// ── Attribution "ACT" basis support ──────────────────────────────────────────
// The attribution page's basis families are explicit (FFO/AFFO/EPS/EPRA), so
// the actuals series must match the REQUESTED family — unlike the global
// "best flow metric" preference above.
const FAMILY_TOKEN: Record<string, (s: string) => boolean> = {
  FFO: (s) => /ffo/.test(s) && !/affo/.test(s),
  AFFO: (s) => /affo/.test(s),
  EPS: (s) => /\beps\b|earnings per/.test(s),
  EPRA: (s) => /epra/.test(s),
};

/**
 * Resolve a ticker's uploaded-actuals series for an attribution basis family:
 * TTM first (Q preferred over H — a trailing flow comparable to LTM
 * estimates), falling back to raw FY actuals for annual-only uploads.
 * Families outside the token table ("Default") take any family, using the
 * global FFO-first preference. Returns the concrete metric key or null.
 */
export function resolveFundActualsMetric(tickerMetrics: string[], family: string): string | null {
  // Unknown families ("Default") have no token filter → any family matches.
  const explicitFamily = Object.prototype.hasOwnProperty.call(FAMILY_TOKEN, family);
  const tokenTest = explicitFamily ? FAMILY_TOKEN[family] : null;
  const isDerived = (m: string) => / (YoY%|Accel|TTM|P\/TTM|Surprise%|2Y Stack%|3Y Stack%) \((Q|H|FY)\)$/.test(m);
  const pick = (re: RegExp, cadRank: Record<string, number>, allowDerived: boolean): string | null => {
    let best: { name: string; rank: number } | null = null;
    for (const m of tickerMetrics) {
      const match = re.exec(m);
      if (!match) continue;
      if (!allowDerived && isDerived(m)) continue;
      const base = match[1].toLowerCase();
      if (tokenTest && !tokenTest(base)) continue;
      const rank = (cadRank[match[2]] ?? 9) * 10 + (explicitFamily ? 0 : familyRank(match[1]));
      if (!best || rank < best.rank) best = { name: m, rank };
    }
    return best?.name ?? null;
  };
  return (
    pick(/^Fund: (.+) TTM \((Q|H)\)$/, { Q: 0, H: 1 }, true) ??
    // Raw FY actuals (annual-only uploads) — never a derived key.
    pick(/^Fund: (.+) \((FY)\)$/, { FY: 0 }, false)
  );
}

/** Per-ticker wrapper over resolveFundActualsMetric (loads ticker meta once). */
export async function resolveFundActualsKey(ticker: string, family: string): Promise<string | null> {
  let metas = getTickersCacheSync();
  if (!metas || metas.length === 0) {
    try { metas = await getTickers(); } catch { return null; }
  }
  const meta = (metas || []).find((t: any) => t.ticker === ticker.toUpperCase());
  if (!meta || !Array.isArray(meta.metrics)) return null;
  return resolveFundActualsMetric(meta.metrics, family);
}

// ── Guidance-at-issuance slot ────────────────────────────────────────────────
// The 5 computed "<fam> Guidance @Issue vs Cons%" metrics are fixed names, but
// which family a ticker actually guides on varies — signals/conditions use one
// SLOT resolved per ticker to the first family with data (dataService's
// GUIDANCE_ISSUE_METRIC_NAMES order: FFO → AFFO → EBITDA → EPS → Sales).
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
 * or a value change) — the report-date bars of a report-stamped series.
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
