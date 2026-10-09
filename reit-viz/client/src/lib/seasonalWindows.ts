// Seasonality "Upcoming Windows" — window relevance (live / starts within the
// lookahead / ended in the last week) and the panel's window pool, moved
// verbatim out of pages/eventlab/PerfFamily.tsx so the panel and its nightly
// alert (server/alerts/adapters.ts) run the same code.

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
}

export interface SeasonalPatternRow {
  ticker: string;
  name: string;
  yearsOfData: number;
  bullish: SeasonalWindow[];
  bearish: SeasonalWindow[];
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
      if (check) results.push({ ticker: row.ticker, name: row.name, window: w, direction: "bullish", ...check });
    }
    for (const w of row.bearish) {
      const check = checkWindowRelevance(w, today, lookaheadDays);
      if (check) results.push({ ticker: row.ticker, name: row.name, window: w, direction: "bearish", ...check });
    }
  }
  return dirFilter !== "all" ? results.filter((r) => r.direction === dirFilter) : results;
}
