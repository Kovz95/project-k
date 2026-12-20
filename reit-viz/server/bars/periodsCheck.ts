// The one period rule on prod (docs/one-price-source-plan.md step 7 part 1): the rule (shared/periodBars.ts, a
// copy of stockalert/calendar/period_bars.go) run on a ticker's daily bars in the copy, against the weekly and
// monthly bars the store holds for it. Pure: the job and its route are in index.ts.
//
// Until 2026-12-19 the store's weeks and months were written by three copies of the rule that differed on a 0 low
// (FMP writes 0 for a low it lacks): the worker's let a 0 give way to the next day's low, whatever it was (so the
// days before a 0 were lost, and a 0 that came last stayed), the others took the plain minimum, as did migrations
// 014, 024 and 029. The one rule takes the lowest low above 0. A stored low the rule doesn't give is counted by
// which old rule it matches (the plain minimum first, where both give it). Since the same day the rule opens a period
// at its first open above 0; a stored open that is its first day's missing one is counted too (`openOld`).
//
// The dailies are read as the store's writers read them: a NULL (NaN in the copy) is 0. The worker's period rebuild
// (stockalert/apps/scheduler/internal/price/period_rebuild.go) writes the rule's bars wherever the store's differ, are
// missing, or have no daily bar inside the dailies' span; it leaves bars stored before the first daily
// (`storeBefore`) and the period still forming (`forming`).
import { fridayOfDay, periodOfDay, periodRangesOfDays, periodValues, type PeriodFreq } from "../../shared/periodBars";
import { dayOf, isoOf, type BarSeries } from "./format";

const FIELDS = ["open", "high", "low", "close", "volume"] as const;
type Field = (typeof FIELDS)[number];
/** 2021-03-01: before it the store held no bars until the backfill of 2026-12-17. */
const BACKFILL_DAY = dayOf("2021-03-01");
/** A stored bar this close to the newest is recent. */
const RECENT_DAYS = 62;

export interface PeriodCounts {
  /** Stored bars with a rule bar in their period. */
  compared: number;
  equal: number;
  /** Compared bars with any field off. */
  differ: number;
  fields: Record<Field, number>;
  /** Stored lows the rule doesn't give: which old rule gives them (the plain minimum, or the worker's: a 0 low
   *  gave way to the next day's), or neither (the dailies changed since, or something else). */
  lowOld: { plainMin: number; workerRule: number; neither: number };
  /** Stored opens the rule doesn't give: the first day's open, missing (the old rule), or neither. */
  openOld: { firstDay: number; neither: number };
  /** Differing bars stamped since 2021-03-01, and within 62 days of the newest stored bar. */
  differSince2021: number;
  differRecent: number;
  /** A compared bar stamped another day than the rule's (a week's Friday, a month's last daily bar). */
  stampDiffer: number;
  /** A stored bar whose period has no daily bar: before the first daily bar's period, or after it. */
  storeBefore: number;
  storeOnly: number;
  /** Rule periods with no stored bar: inside the stored span (a gap), or after the newest stored bar (the period
   *  still forming, `today`'s, apart). */
  ruleOnlyInside: number;
  ruleOnlyAfter: number;
  forming: number;
  /** Tickers with more than one finished rule period after the newest stored bar. */
  behind: number;
  /** Bars by the year of their stamp (a rule period's last day for one not stored). */
  byYear: { differ: Record<string, number>; storeOnly: Record<string, number>; ruleOnlyInside: Record<string, number> };
  /** Differing bars by which fields are off ("open+volume"). */
  fieldSets: Record<string, number>;
}

/** A store symbol's exchange suffix ("US" for none): what the periods check counts by. */
export const exchangeOf = (symbol: string): string => /\.([A-Z]+)$/.exec(symbol)?.[1] ?? "US";

export function emptyPeriodCounts(): PeriodCounts {
  return {
    compared: 0, equal: 0, differ: 0,
    fields: { open: 0, high: 0, low: 0, close: 0, volume: 0 },
    lowOld: { plainMin: 0, workerRule: 0, neither: 0 },
    openOld: { firstDay: 0, neither: 0 },
    differSince2021: 0, differRecent: 0, stampDiffer: 0, storeBefore: 0, storeOnly: 0, ruleOnlyInside: 0, ruleOnlyAfter: 0,
    forming: 0, behind: 0,
    byYear: { differ: {}, storeOnly: {}, ruleOnlyInside: {} }, fieldSets: {},
  };
}

const bump = (m: Record<string, number>, k: string, n = 1) => { m[k] = (m[k] ?? 0) + n; };
const yearOf = (day: number) => isoOf(day).slice(0, 4);

export function addPeriodCounts(into: PeriodCounts, c: PeriodCounts): PeriodCounts {
  for (const k of ["compared", "equal", "differ", "differSince2021", "differRecent", "stampDiffer", "storeBefore", "storeOnly", "ruleOnlyInside", "ruleOnlyAfter", "forming", "behind"] as const) into[k] += c[k];
  for (const f of FIELDS) into.fields[f] += c.fields[f];
  for (const k of ["plainMin", "workerRule", "neither"] as const) into.lowOld[k] += c.lowOld[k];
  for (const k of ["firstDay", "neither"] as const) into.openOld[k] += c.openOld[k];
  for (const k of ["differ", "storeOnly", "ruleOnlyInside"] as const) for (const [y, n] of Object.entries(c.byYear[k])) bump(into.byYear[k], y, n);
  for (const [s, n] of Object.entries(c.fieldSets)) bump(into.fieldSets, s, n);
  return into;
}

const same = (a: number, b: number): boolean => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** A NULL read as the store's writers read it. */
const asWritten = (a: Float64Array): Float64Array => a.map((x) => (Number.isNaN(x) ? 0 : x));

/** One ticker: the rule on `daily` against `stored` (its weekly or monthly series; null when it has none). `today`
 *  (a day number) names the period still forming. */
export function comparePeriods(daily: BarSeries, stored: BarSeries | null, freq: PeriodFreq, today?: number): PeriodCounts {
  const out = emptyPeriodCounts();
  const o = asWritten(daily.cols[0]), h = asWritten(daily.cols[1]), l = asWritten(daily.cols[2]), c = daily.cols[3];
  const v = asWritten(daily.cols[4]);
  const cols = { opens: o, highs: h, lows: l, closes: c, volumes: v };
  const { start, end } = periodRangesOfDays(daily.days, freq);
  const firstPeriod = daily.days.length ? periodOfDay(daily.days[0], freq) : Infinity;
  const formingPeriod = today === undefined ? NaN : periodOfDay(today, freq);
  // The rule's periods, by period number.
  const rule = new Map<number, number>();
  for (let k = 0; k < start.length; k++) rule.set(periodOfDay(daily.days[start[k]], freq), k);
  const seen = new Set<number>();
  const n = stored?.days.length ?? 0;
  const newest = n ? stored!.days[n - 1] : -Infinity;
  for (let i = 0; i < n; i++) {
    const day = stored!.days[i];
    const p = periodOfDay(day, freq);
    const k = rule.get(p);
    if (k === undefined) {
      if (p < firstPeriod) out.storeBefore++;
      else { out.storeOnly++; bump(out.byYear.storeOnly, yearOf(day)); }
      continue;
    }
    seen.add(p);
    out.compared++;
    const s = start[k], e = end[k];
    const want = periodValues(cols, s, e);
    const stamp = freq === "weekly" ? fridayOfDay(daily.days[e]) : daily.days[e];
    if (stamp !== day) out.stampDiffer++;
    const got = stored!.cols;
    let off = false;
    const offFields: string[] = [];
    for (let f = 0; f < FIELDS.length; f++) {
      const g = got[f][i];
      const w = f === 4 ? want.volume : [want.open, want.high, want.low, want.close][f];
      if (f === 4 && (w === undefined || !Number.isFinite(g))) continue; // a volume either side lacks
      if (same(g, w as number)) continue;
      off = true;
      offFields.push(FIELDS[f]);
      out.fields[FIELDS[f]]++;
      if (f === 0) {
        if (same(g, o[s])) out.openOld.firstDay++;
        else out.openOld.neither++;
      }
      if (f === 2) {
        let plain = l[s], worker = l[s];
        for (let j = s + 1; j <= e; j++) {
          if (l[j] < plain) plain = l[j];
          if (l[j] < worker || worker === 0) worker = l[j];
        }
        if (same(g, plain)) out.lowOld.plainMin++;
        else if (same(g, worker)) out.lowOld.workerRule++;
        else out.lowOld.neither++;
      }
    }
    if (off) {
      out.differ++;
      bump(out.byYear.differ, yearOf(day));
      bump(out.fieldSets, offFields.join("+"));
      if (day >= BACKFILL_DAY) out.differSince2021++;
      if (day >= newest - RECENT_DAYS) out.differRecent++;
    } else out.equal++;
  }
  let after = 0;
  for (let k = 0; k < start.length; k++) {
    const p = periodOfDay(daily.days[start[k]], freq);
    if (seen.has(p)) continue;
    if (p === formingPeriod) out.forming++;
    else if (daily.days[end[k]] > newest) after++;
    else { out.ruleOnlyInside++; bump(out.byYear.ruleOnlyInside, yearOf(daily.days[end[k]])); }
  }
  out.ruleOnlyAfter = after;
  if (after > 1) out.behind = 1;
  return out;
}
