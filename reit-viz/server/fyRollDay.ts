// The day a name's fiscal-year labels move on when no workbook has been uploaded
// since its Q4 report (docs/live-valuation-plan.md §4.3, P5). What takes over each
// label: shared/fyLabels.ts. Pure; server/priceExtension.ts calls it per name.
//
// Measured on the workbook's own history (prod, 2017–2026): the vendor rolls on the
// day of a before-open report and the next trading day after an after-close one. Replayed
// over ~600 Q4 reports, P/FFO (FY1) five days later is 0.9 % off the vendor's (median)
// with the roll and 5.3 % without.
type Dense = (number | null)[];

/** One report, as server/earningsLast.ts keeps it. */
export interface Print { date: string; time: "bmo" | "amc" | ""; epsActual: number | null; revenueActual: number | null }

/** Estimates whose FY1 takes over the old FY2 at the report, in the vendor's data. */
const FAMILIES: [string, string][] = [
  ["FFO FY1", "FFO FY2"], ["AFFO FY1", "AFFO FY2"], ["EPS FY1", "EPS FY2"], ["Sales FY1", "Sales FY2"], ["EBITDA FY1", "EBITDA FY2"],
  ["EPRA Earnings per share (consensus FY1)", "EPRA Earnings per share (consensus FY2)"],
];
/** A report this close (calendar days) to the name's usual roll date is its Q4 report. */
const SEASON_DAYS = 40;
/** How long before the workbook's last day a Q4 report still counts as this year's. */
const SAME_YEAR_DAYS = 200;

/** The rolls in a name's own history: per year the day most of its estimate families step together. */
export function pastRolls(metric: (name: string) => Dense | undefined, dates: string[], n: number): string[] {
  const votes = new Map<string, Map<number, number>>(), families = new Map<string, number>();
  for (const [m1, m2] of FAMILIES) {
    const a = metric(m1), b = metric(m2);
    if (!a || !b) continue;
    const best = new Map<string, { i: number; s: number }>();
    let p = -1;
    for (let i = 0; i < n; i++) {
      const x = a[i], y = b[i];
      if (x == null || y == null) continue;
      if (p >= 0 && x !== a[p] && x > 0 && a[p]! > 0 && b[p]! > 0) {
        const own = Math.abs(Math.log(x / a[p]!)), cross = Math.abs(Math.log(x / b[p]!));
        const yr = dates[i].slice(0, 4), was = best.get(yr);
        if (own > 0.01 && cross < own * 0.5 && cross < 0.06 && (!was || own - cross > was.s)) best.set(yr, { i, s: own - cross });
      }
      p = i;
    }
    for (const [yr, { i }] of best) {
      if (!votes.has(yr)) votes.set(yr, new Map());
      votes.get(yr)!.set(i, (votes.get(yr)!.get(i) ?? 0) + 1);
      families.set(yr, (families.get(yr) ?? 0) + 1);
    }
  }
  const out: string[] = [];
  for (const [yr, v] of votes) {
    const [i, k] = [...v].sort((x, y) => y[1] - x[1])[0];
    if (k >= 2 || families.get(yr) === 1) out.push(dates[i]);
  }
  return out.sort();
}

const dayOfYear = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.UTC(+d.slice(0, 4), 0, 1)) / 864e5);
const apart = (x: number, y: number) => { const d = Math.abs(x - y) % 365; return Math.min(d, 365 - d); };
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5;

/** The name's usual roll date (day of the year): the past roll closest to all the others, if at
 *  least one other year rolled around then. Null when the history can't tell. */
export function rollSeason(rolls: string[]): number | null {
  const doys = rolls.map(dayOfYear);
  let best = Infinity, season: number | null = null;
  for (const d of doys) { const tot = doys.reduce((s, o) => s + apart(d, o), 0); if (tot < best) { best = tot; season = d; } }
  return season != null && doys.filter((d) => apart(d, season!) <= SEASON_DAYS).length >= 2 ? season : null;
}

/**
 * The first of `newDays` (trading days after the workbook's last, ascending) on which the name's
 * FY1 is a year on; null when it hasn't reported its Q4 since the workbook, or its roll date can't
 * be told. Only a report with its results in counts. One the workbook covers was the vendor's to roll.
 */
export function rollDayFor(rolls: string[], prints: readonly Print[], wbLast: string, newDays: readonly string[]): string | null {
  const season = rollSeason(rolls);
  if (season == null) return null;
  // This year's Q4 report: the first in season with results.
  const q4 = [...prints].sort((a, b) => (a.date < b.date ? -1 : 1)).find((p) => (p.epsActual != null || p.revenueActual != null)
    && daysBetween(p.date, wbLast) < SAME_YEAR_DAYS && apart(dayOfYear(p.date), season) <= SEASON_DAYS);
  if (!q4) return null;
  // Before the open: that day. After the close, or no time given: the next trading day.
  const bmo = q4.time === "bmo";
  if (bmo ? q4.date <= wbLast : q4.date < wbLast) return null;
  // The report's hour can be missing or wrong: a step on the workbook's last days is the vendor's roll.
  if (rolls.some((r) => r <= wbLast && daysBetween(r, q4.date) <= 3)) return null;
  return newDays.find((d) => (bmo ? d >= q4.date : d > q4.date)) ?? null;
}
