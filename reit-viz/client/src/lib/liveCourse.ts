// Live-window "course" per ticker (docs/live-window-course-plan.md): each name's strongest
// live Seasonal Patterns window per side, with its course reading (past years in the same
// spot and how many finished the window's way — shared/seasonalScan courseStats). Used by
// tables that rank names without a period of their own (Seasonal Rank forecast, Pair Rank),
// showing the window on the side the table favours.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchSeasonalPatterns } from "@/lib/fetchSeasonalPatterns";
import type { SeasonalScanOpts, SeasonalCourse } from "@shared/seasonalScan";
import type { SeasonalPatternRow, SeasonalWindow } from "@/lib/seasonalWindows";

/** Seasonal Patterns' default scan (its settings defaults + its 30-window pool) — same key order
 *  as the page's query, so the two share one cached scan. */
export const DEFAULT_COURSE_SCAN: SeasonalScanOpts = { minYears: 5, minDays: 30, maxDays: 180, steps: 3, grid: "semimonth", top: 30, distinct: true };

export interface LiveCourse { c: SeasonalCourse; label: string; t: number; bull: boolean }
export type LiveCourseIndex = Map<string, { bull?: LiveCourse; bear?: LiveCourse }>;

export function liveCourseIndex(rows: readonly SeasonalPatternRow[] | undefined | null): LiveCourseIndex {
  const m: LiveCourseIndex = new Map();
  for (const r of rows ?? []) {
    const e: { bull?: LiveCourse; bear?: LiveCourse } = {};
    for (const [side, list] of [["bull", r.bullish ?? []], ["bear", r.bearish ?? []]] as const) {
      for (const w of list as SeasonalWindow[]) {
        if (!w.course) continue;
        if (!e[side] || Math.abs(w.tStat) > Math.abs(e[side]!.t)) e[side] = { c: w.course, label: `${w.startLabel} → ${w.endLabel}`, t: w.tStat, bull: side === "bull" };
      }
    }
    if (e.bull || e.bear) m.set(String(r.ticker).toUpperCase(), e);
  }
  return m;
}

/** The strongest live window with a course reading on `bull`'s side, or null. */
export const liveCourseFor = (idx: LiveCourseIndex, ticker: string, bull: boolean): LiveCourse | null =>
  idx.get(ticker.toUpperCase())?.[bull ? "bull" : "bear"] ?? null;

/** Loads the default seasonal scan (shared cache with Seasonal Patterns) and indexes it. */
export function useLiveCourses(enabled = true): { index: LiveCourseIndex; loading: boolean } {
  const key = JSON.stringify(DEFAULT_COURSE_SCAN);
  const q = useQuery({
    queryKey: ["/seasonal-patterns", key],
    enabled,
    staleTime: 15 * 60 * 1000,
    queryFn: () => fetchSeasonalPatterns(DEFAULT_COURSE_SCAN.minYears, DEFAULT_COURSE_SCAN.minDays, DEFAULT_COURSE_SCAN.maxDays, {
      steps: DEFAULT_COURSE_SCAN.steps, grid: DEFAULT_COURSE_SCAN.grid, top: DEFAULT_COURSE_SCAN.top, distinct: DEFAULT_COURSE_SCAN.distinct,
    }),
  });
  const index = useMemo(() => liveCourseIndex(q.data as SeasonalPatternRow[] | undefined), [q.data]);
  return { index, loading: q.isLoading };
}
