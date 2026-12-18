// Trend Template scan helpers (docs/minervini-trend-template-plan.md): load one
// name's daily bars and grade it, then rank RS across the scope. React-free so the
// page and the nightly alert share it. Bars are dropped after grading, so a Global
// run over thousands of names keeps only the small grades in memory.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { loadSignalSeries } from "@/lib/signalSeries";
import { densityGate } from "@shared/metricDensity";
import {
  rsPercentiles, rsScore, toFrameBars, withRs, withoutRs,
  type TrendBar, type TrendFrame, type TrendGrade, type TrendTemplateParams,
} from "@/lib/trendTemplate";
import { gradeTrendTemplate } from "@/lib/engine/charts";

/** Minimum daily bars to load before grading (slow MA + slope + 52 weeks, with slack). */
export const TT_MIN_DAILY_BARS = 300;

/** Adjusted daily bars for a workbook or Yahoo name. High / low only when the
 *  series really has them (close-only workbook series repeat the close). */
export async function loadTrendBars(ticker: string): Promise<{ bars: TrendBar[] } | { skip: string }> {
  const o = await fetchTickerOHLCV(ticker);
  if (!o || !o.dates?.length) return { skip: "no data" };
  const closes = o.adjCloses?.length === o.dates.length ? o.adjCloses : o.closes;
  const hasHL = o.highs?.length === o.dates.length && o.lows?.length === o.dates.length
    && o.highs.some((h, i) => Number.isFinite(h) && Math.abs(h - o.closes[i]) > 1e-9);
  const bars: TrendBar[] = [];
  let mixed = false;
  for (let i = 0; i < o.dates.length; i++) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0) continue;
    if (hasHL) {
      // Scale highs / lows into adjusted space, as Fib / Levels do.
      const raw = o.closes[i], k = raw && raw > 0 ? c / raw : 1;
      const h = o.highs[i] * k, l = o.lows[i] * k;
      if (Number.isFinite(h) && Number.isFinite(l) && h > 0 && l > 0) { bars.push({ time: o.dates[i], close: c, high: Math.max(h, c), low: Math.min(l, c) }); continue; }
      mixed = true;
    }
    bars.push({ time: o.dates[i], close: c });
  }
  if (bars.length < TT_MIN_DAILY_BARS) return { skip: `only ${bars.length} daily bars (need ${TT_MIN_DAILY_BARS})` };
  // A series that mixes bars with and without H/L uses closes throughout.
  if (mixed) for (const b of bars) { delete b.high; delete b.low; }
  return { bars };
}

/** Daily bars of a METRIC (docs/metric-expansion-partial-plan.md P11): the metric carried onto
 *  the price dates (as of its own date, close-only; a page / alert universe run batch-loads it
 *  first with primeSignalMetric). Refused when it updates quarterly or monthly (density gate),
 *  or when it touches zero or below (C1–C7 are % distances). */
export async function loadTrendMetricBars(ticker: string, metric: string): Promise<{ bars: TrendBar[] } | { skip: string }> {
  const ss = await loadSignalSeries(ticker, { kind: "workbook", metric }, { minBars: 1 });
  if (!ss) return { skip: `no ${metric} for this name` };
  const g = densityGate("seasonal", ss.dates.map((time, i) => ({ time, value: ss.signal[i] })));
  if (g.verdict === "block") return { skip: `${metric}: ${g.reason}` };
  if (ss.signal.some((v) => !(v > 0))) return { skip: `${metric} reaches zero or below, so the % distances don't apply` };
  if (ss.dates.length < TT_MIN_DAILY_BARS) return { skip: `only ${ss.dates.length} daily bars of ${metric} (need ${TT_MIN_DAILY_BARS})` };
  return { bars: ss.dates.map((time, i) => ({ time, close: ss.signal[i] })) };
}

export interface TrendRow {
  key: string;
  ticker: string;
  name: string;
  grade: TrendGrade;
  /** Weighted 12-month return behind the RS rating (null without a year of bars). */
  rsScore: number | null;
  /** RS ranked across the whole global universe (nightly), when available. */
  rsGlobal?: number | null;
  /** RS ranked within this run's scope. */
  rsScope?: number | null;
  /** Which RS C8 used: global, or the scope as a fallback for a name the nightly table lacks. */
  rsSource?: "global" | "scope" | null;
}

/** GET /api/rs-ratings for a frame; null when the nightly table isn't there yet. */
export async function fetchGlobalRs(frame: TrendFrame): Promise<{ ratings: Record<string, number>; asOf: string | null; count: number; computedAt: string | null } | null> {
  try {
    const r = await fetch(`/api/rs-ratings?frame=${frame}`);
    if (!r.ok) return null;
    const j = await r.json();
    return j?.ratings ? { ratings: j.ratings, asOf: j.asOf ?? null, count: j.count ?? 0, computedAt: j.computedAt ?? null } : null;
  } catch { return null; }
}

/** One name: frame bars → grade without RS + its RS score. Bars are not kept. */
export function gradeName(key: string, ticker: string, name: string, daily: TrendBar[], frame: TrendFrame, params: TrendTemplateParams): TrendRow {
  const fb = toFrameBars(daily, frame);
  return { key, ticker, name, grade: gradeTrendTemplate(fb, frame, params, null), rsScore: rsScore(fb.map((b) => b.close), frame) };
}

/** One name on a METRIC: C1–C7 on the metric's bars, C8 left ungraded (no RS score). */
export function gradeMetricName(key: string, ticker: string, name: string, daily: TrendBar[], frame: TrendFrame, params: TrendTemplateParams): TrendRow {
  const fb = toFrameBars(daily, frame);
  return { key, ticker, name, grade: withoutRs(gradeTrendTemplate(fb, frame, params, null)), rsScore: null };
}

/** C8 for every row. RS = the global nightly rating when `global` has the name
 *  (keys are uppercase symbols); otherwise the percentile within the rows (the
 *  scope), flagged rsSource "scope". Without `global`, every row uses the scope. */
export function rankScopeRs(rows: TrendRow[], params: TrendTemplateParams, global?: Record<string, number> | null): TrendRow[] {
  const scores = new Map<string, number>();
  for (const r of rows) if (r.rsScore != null) scores.set(r.key, r.rsScore);
  const pct = rsPercentiles(scores);
  return rows.map((r) => {
    const rsScope = pct.get(r.key) ?? null;
    const rsGlobal = global ? global[r.ticker.toUpperCase()] ?? global[r.key.toUpperCase()] ?? null : null;
    const used = rsGlobal ?? rsScope;
    return { ...r, rsGlobal, rsScope, rsSource: rsGlobal != null ? "global" : rsScope != null ? "scope" : null, grade: withRs(r.grade, used, params) };
  });
}
