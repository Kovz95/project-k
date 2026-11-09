// Trend Template scan helpers (docs/minervini-trend-template-plan.md): load one
// name's daily bars and grade it, then rank RS across the scope. React-free so the
// page and the nightly alert share it. Bars are dropped after grading, so a Global
// run over thousands of names keeps only the small grades in memory.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import {
  gradeTrendTemplate, rsPercentiles, rsScore, toFrameBars, withRs,
  type TrendBar, type TrendFrame, type TrendGrade, type TrendTemplateParams,
} from "@/lib/trendTemplate";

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

export interface TrendRow {
  key: string;
  ticker: string;
  name: string;
  grade: TrendGrade;
  /** Weighted 12-month return behind the RS rating (null without a year of bars). */
  rsScore: number | null;
}

/** One name: frame bars → grade without RS + its RS score. Bars are not kept. */
export function gradeName(key: string, ticker: string, name: string, daily: TrendBar[], frame: TrendFrame, params: TrendTemplateParams): TrendRow {
  const fb = toFrameBars(daily, frame);
  return { key, ticker, name, grade: gradeTrendTemplate(fb, frame, params, null), rsScore: rsScore(fb.map((b) => b.close), frame) };
}

/** RS = percentile of the weighted 12-month return across the rows (the scope). */
export function rankScopeRs(rows: TrendRow[], params: TrendTemplateParams): TrendRow[] {
  const scores = new Map<string, number>();
  for (const r of rows) if (r.rsScore != null) scores.set(r.key, r.rsScore);
  const pct = rsPercentiles(scores);
  return rows.map((r) => ({ ...r, grade: withRs(r.grade, pct.get(r.key) ?? null, params) }));
}
