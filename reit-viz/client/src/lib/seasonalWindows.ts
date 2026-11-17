// Seasonality "Upcoming Windows" — window relevance (live / starts within the
// lookahead / ended in the last week) and the panel's window pool, moved
// verbatim out of pages/eventlab/PerfFamily.tsx so the panel and its nightly
// alert (server/alerts/adapters.ts) run the same code.

import type { SeasonalCourse } from "@shared/seasonalScan";
import { applyColumnFilterState, type ColumnFilterState, type FilterColumn } from "@/lib/columnFilters";
import { swFilterLabel, type SwCtx } from "@/lib/seasonalWindowColumns";

export interface SeasonalWindow {
  startMMDD: string;
  endMMDD: string;
  startLabel: string;
  endLabel: string;
  avgReturn: number;
  winRate: number;
  years: number;
  tStat: number;
  calendarDays?: number;
  medianReturn?: number;
  /** Open on the last data date: this occurrence's return so far (shared/seasonalScan). */
  current?: { start: string; end: string; asOf: string; ret: number | null; daysIn: number };
  /** Live windows: past years in the same spot and how they finished (shared/seasonalScan courseStats). */
  course?: SeasonalCourse;
}

export interface SeasonalPatternRow {
  ticker: string;
  name: string;
  yearsOfData: number;
  bullish: SeasonalWindow[];
  bearish: SeasonalWindow[];
}

// ─── Visible windows (page tables, Upcoming panel, CSV, nightly alert) ────────
//
// The server returns a deep pool per side (ranked by t-stat). What the page
// shows = that pool → per-side column filters (Win %, Avg, N, …) → ranked by
// `rankBy` → first `showN`. One function so every consumer agrees.

/** A window that is live now, judged on its return so far against its direction:
 *  "with" = moving the pattern's way, "against" = the opposite way, "live" = live but
 *  no close after the start yet; null = not live. */
export type LiveTrack = "with" | "against" | "live" | null;
export function liveTrack(w: Pick<SeasonalWindow, "current">, bullish: boolean): LiveTrack {
  const c = w.current;
  if (!c) return null;
  if (c.ret == null || c.ret === 0) return "live";
  return (bullish ? c.ret > 0 : c.ret < 0) ? "with" : "against";
}
/** Row tint for a live window: green-ish with the pattern, yellow against it.
 *  The hover state keeps the SAME hue (just a touch stronger) — a tinted row
 *  must never fall back to the generic gray hover, or its color reads as lost.
 *  Callers apply their gray hover / open background ONLY to untinted rows
 *  (see rowHoverClass). */
export const LIVE_ROW_CLASS: Record<Exclude<LiveTrack, null>, string> = {
  with: "bg-emerald-500/[0.08] hover:bg-emerald-500/[0.14]",
  against: "bg-yellow-400/[0.16] hover:bg-yellow-400/[0.24]",
  live: "bg-amber-500/[0.06] hover:bg-amber-500/[0.12]",
};
/** Row background for a seasonal window row: the live tint (hover keeps its
 *  color) when the window is live, else the caller's neutral hover/open/base. */
export function rowHoverClass(track: LiveTrack, neutral: { hover: string; open: string; base?: string }, isOpen: boolean): string {
  if (track) return LIVE_ROW_CLASS[track];
  return `${neutral.hover} ${isOpen ? neutral.open : neutral.base ?? ""}`;
}
export const LIVE_TITLE: Record<Exclude<LiveTrack, null>, string> = {
  with: "Live now and moving the pattern's way so far",
  against: "Live now but moving AGAINST the pattern so far",
  live: "Live now (no close after the start yet)",
};

export type SeasonalRankBy = "t" | "avg" | "med" | "win";
export type SeasonalSide = "bull" | "bear";

export interface SeasonalView {
  showN: number;
  rankBy: SeasonalRankBy;
  /** Hide windows with |t-stat| below this (0 / undefined = off; alerts saved
   *  before it existed carry none, so they keep their behaviour). */
  minAbsT?: number;
  bullFilters?: ColumnFilterState | null;
  bearFilters?: ColumnFilterState | null;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Window-level filter columns, one set per side (keys are side-free). Labels come from
 *  the seasonal-window column catalog (lib/seasonalWindowColumns) so they match the headers. */
/** Window filter columns with labels in a run's unit (ctx = swCtxOf(metricView); omit / {} =
 *  price, exactly SEASONAL_WINDOW_COLUMNS). Keys and getters never change with ctx, so saved
 *  filter state applies the same on price and metric runs. */
export function seasonalWindowColumns(ctx: SwCtx = {}): FilterColumn<SeasonalWindow>[] {
  return [
    { key: "window", type: "text", label: swFilterLabel("window", ctx), get: (w) => `${w.startLabel} → ${w.endLabel}` },
    { key: "month", type: "cat", label: "Start month", get: (w) => MONTH_ABBR[parseInt(w.startMMDD.slice(0, 2)) - 1] },
    { key: "days", type: "num", label: swFilterLabel("days", ctx), get: (w) => w.calendarDays },
    { key: "avg", type: "num", label: swFilterLabel("avg", ctx), get: (w) => w.avgReturn },
    { key: "med", type: "num", label: swFilterLabel("med", ctx), get: (w) => w.medianReturn },
    { key: "win", type: "num", label: swFilterLabel("win", ctx), get: (w) => w.winRate },
    { key: "n", type: "num", label: swFilterLabel("n", ctx), get: (w) => w.years },
    { key: "t", type: "num", label: swFilterLabel("t", ctx), get: (w) => w.tStat },
    { key: "course", type: "num", label: swFilterLabel("course", ctx), get: (w) => courseSharePct(w) },
    { key: "rest", type: "num", label: swFilterLabel("rest", ctx), get: (w) => w.course?.restMean ?? null },
  ];
}
export const SEASONAL_WINDOW_COLUMNS: FilterColumn<SeasonalWindow>[] = seasonalWindowColumns();

/** Live windows: % of comparable past years (against or on track by the same day, like this
 *  year) that finished the pattern's way; null when not live / no comparable years. */
export function courseSharePct(w: Pick<SeasonalWindow, "course">): number | null {
  const c = w.course;
  if (!c) return null;
  const n = c.against ? c.nAgainst : c.nOnTrack;
  return n ? ((c.against ? c.recovered : c.held) / n) * 100 : null;
}

/** Raw value of a window column (sorting). */
export function seasonalStat(w: SeasonalWindow, key: string): number | string | null {
  switch (key) {
    case "avg": return w.avgReturn;
    case "med": return w.medianReturn ?? w.avgReturn;
    case "win": return w.winRate;
    case "n": return w.years;
    case "t": return w.tStat;
    case "days": return w.calendarDays ?? null;
    case "window": return w.startMMDD;
    case "course": return courseSharePct(w);
    case "rest": return w.course?.restMean ?? null;
    default: return null;
  }
}

/** Higher = stronger signal for that side. Bearish strength is the most
 *  NEGATIVE avg / median / t; Win % is already side-aware (years down). */
export function seasonalStrength(w: SeasonalWindow, side: SeasonalSide, rankBy: SeasonalRankBy): number {
  const v = seasonalStat(w, rankBy) as number;
  return side === "bull" || rankBy === "win" ? v : -v;
}

export function visibleWindows(pool: SeasonalWindow[] | undefined, side: SeasonalSide, view: SeasonalView): SeasonalWindow[] {
  const minT = view.minAbsT && view.minAbsT > 0 ? view.minAbsT : 0;
  const strong = minT ? (pool ?? []).filter((w) => Math.abs(w.tStat) >= minT) : pool ?? [];
  const filtered = applyColumnFilterState(strong, SEASONAL_WINDOW_COLUMNS, side === "bull" ? view.bullFilters : view.bearFilters);
  return filtered
    .slice()
    .sort((a, b) => seasonalStrength(b, side, view.rankBy) - seasonalStrength(a, side, view.rankBy) || seasonalStrength(b, side, "t") - seasonalStrength(a, side, "t"))
    .slice(0, Math.max(1, view.showN));
}

/** Rows with each side cut down to its visible windows. */
export function visibleSeasonalRows<R extends SeasonalPatternRow>(rows: R[], view: SeasonalView): R[] {
  return rows.map((r) => ({ ...r, bullish: visibleWindows(r.bullish, "bull", view), bearish: visibleWindows(r.bearish, "bear", view) }));
}

// ─── Parse MM/DD from string ──────────────────────────────────────────────────

export function parseMMDD(mmdd: string, ref: Date): Date {
  const [month, day] = mmdd.split("-").map(Number);
  const year = ref.getFullYear();
  return new Date(year, month - 1, day);
}

export function daysDiff(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export interface WindowCheckResult {
  daysUntilStart: number;
  daysUntilEnd: number;
  isActive: boolean;
}

export function checkWindowRelevance(
  window: SeasonalWindow,
  today: Date,
  lookaheadDays: number
): WindowCheckResult | null {
  const year = today.getFullYear();
  let start = parseMMDD(window.startMMDD, today);
  let end = parseMMDD(window.endMMDD, today);

  if (end <= start) {
    // Wraps year boundary
    const nextYearEnd = new Date(year + 1, end.getMonth(), end.getDate());
    const daysUntilEndNextYear = daysDiff(today, nextYearEnd);
    const daysUntilStart = daysDiff(today, start);
    const prevYearStart = new Date(year - 1, start.getMonth(), start.getDate());
    const daysUntilStartPrev = daysDiff(today, prevYearStart);
    const daysUntilEndCurr = daysDiff(today, end);

    if (daysUntilEndCurr >= -7 && daysUntilStartPrev <= lookaheadDays) {
      const isActive = daysUntilStartPrev <= 0 && daysUntilEndCurr >= 0;
      if (daysUntilEndCurr < -7 || (!isActive && daysUntilStartPrev > lookaheadDays)) return null;
      return { daysUntilStart: daysUntilStartPrev, daysUntilEnd: daysUntilEndCurr, isActive };
    }
    const isActiveCurr = daysUntilStart <= 0 && daysUntilEndNextYear >= 0;
    if (daysUntilEndNextYear < -7 || (!isActiveCurr && daysUntilStart > lookaheadDays)) return null;
    return { daysUntilStart, daysUntilEnd: daysUntilEndNextYear, isActive: isActiveCurr };
  }

  const daysUntilStart = daysDiff(today, start);
  const daysUntilEnd = daysDiff(today, end);
  const isActive = daysUntilStart <= 0 && daysUntilEnd >= 0;
  if (daysUntilEnd < -7 || (!isActive && daysUntilStart > lookaheadDays)) return null;
  return { daysUntilStart, daysUntilEnd, isActive };
}

/** The panel's pool before its search box / column filters: every window of
 *  every row that is relevant today, optionally one direction only. */
export function seasonalWindowPool(data: SeasonalPatternRow[], today: Date, lookaheadDays: number, dirFilter: "all" | "bullish" | "bearish"): any[] {
  const results: any[] = [];
  for (const row of data) {
    for (const w of row.bullish) {
      const check = checkWindowRelevance(w, today, lookaheadDays);
      if (check) results.push({ ticker: row.ticker, name: row.name, isBasket: (row as any).isBasket, isPair: (row as any).isPair, window: w, direction: "bullish", ...check });
    }
    for (const w of row.bearish) {
      const check = checkWindowRelevance(w, today, lookaheadDays);
      if (check) results.push({ ticker: row.ticker, name: row.name, isBasket: (row as any).isBasket, isPair: (row as any).isPair, window: w, direction: "bearish", ...check });
    }
  }
  return dirFilter !== "all" ? results.filter((r) => r.direction === dirFilter) : results;
}
