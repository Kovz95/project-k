// Which daily bars the price extension adds for a name, and at what scale
// (docs/live-valuation-plan.md §4.2, P2). Pure: scripts/test-price-anchor.ts.
//
// One source a name: the copy of the alert price store for a workbook name rebuilt on it (step 6,
// server/workbookPrices.ts), else the alert app's price database read directly (server/alertPriceBars.ts).
// It is scaled to the workbook by its k (workbook close ÷ source close over the last ~20 shared days,
// which must be steady), so a wrong symbol or a unit gap is refused rather than spliced in. Until one
// price source step 8 part 3b Yahoo came first and the alert database filled its gaps.
import { isWeekendDay } from "@shared/weekendBars";

export interface PriceBars {
  dates: string[];
  closes: number[];
  opens?: number[];
  highs?: number[];
  lows?: number[];
  volumes?: number[];
}
/** A bar at the workbook's scale. */
export interface ScaledBar {
  o: number | null; h: number | null; l: number | null; c: number;
  /** The day's volume as the source has it (shares: no scale), null where it has none. */
  v?: number | null;
}
export type BarSource = "alert-db" | "store";

/** Shared days the scale k is read over (also the extension's fingerprint window). */
export const ANCHOR_DAYS = 20;
const MAX_K_SPREAD = 0.015;
/** A day this far off the window's median ratio is a stray, as long as no more than MAX_STRAY_DAYS are. */
const STRAY_K = 0.003;
const MAX_STRAY_DAYS = 2;
// A ratio that drifts slowly (FRMI ~2 % over a month): accepted when every
// day-to-day step is small (no level shift), the window stays within
// MAX_DRIFT_SPREAD, and the newest DRIFT_DAYS agree within DRIFT_AGREE. A wrong
// symbol or a unit gap moves in jumps and is still refused.
const DRIFT_DAYS = 5;
const DRIFT_AGREE = 0.005;
const MAX_DRIFT_SPREAD = 0.05;

/** True on a row that only repeats the previous close (no open/high/low though the day before has
 *  them): a workbook saved before that day's close. Not a price, so it says nothing about the scale. */
export function isPlaceholderRow(close: (number | null)[], ohl: (number | null)[][], i: number): boolean {
  return i > 0 && close[i] != null && close[i] === close[i - 1]
    && ohl.length > 0 && ohl.every((a) => a[i] == null) && ohl.some((a) => a[i - 1] != null);
}

/** Workbook close ÷ source close over the last shared days; an error when unsteady.
 *  Placeholder rows are left out, and so are up to 2 stray days (a row captured during the
 *  trading day) when every other day agrees. A slow drift anchors on its newest days. */
export function anchorK(
  wbDates: string[], wbClose: (number | null)[], lastIdx: number, y: Pick<PriceBars, "dates" | "closes">,
  ohl: (number | null)[][] = [], label = "the source",
): { k: number; at: number; drift?: true } | { error: string } {
  const yIdx = new Map(y.dates.map((d, i) => [d, i]));
  let ks: { k: number; i: number }[] = [];
  for (let i = lastIdx; i >= 0 && ks.length < ANCHOR_DAYS; i--) {
    const c = wbClose[i];
    const yi = yIdx.get(wbDates[i]);
    if (c == null || yi == null || !(y.closes[yi] > 0) || isPlaceholderRow(wbClose, ohl, i)) continue;
    ks.push({ k: c / y.closes[yi], i });
  }
  if (ks.length < 5) return { error: `too few shared days with ${label}` };
  const med = [...ks].sort((a, b) => a.k - b.k)[ks.length >> 1].k;
  const agree = ks.filter((x) => Math.abs(x.k / med - 1) <= STRAY_K);
  if (ks.length >= 10 && ks.length - agree.length <= MAX_STRAY_DAYS) ks = agree;
  const spread = (a: { k: number }[]) => Math.max(...a.map((x) => x.k)) / Math.min(...a.map((x) => x.k)) - 1;
  if (spread(ks) <= MAX_K_SPREAD) return { k: ks[0].k, at: ks[0].i };
  // ks runs newest first.
  const steps = ks.slice(1).map((x, j) => Math.abs(ks[j].k / x.k - 1));
  if (ks.length >= 10 && spread(ks) <= MAX_DRIFT_SPREAD && Math.max(...steps) <= STRAY_K && spread(ks.slice(0, DRIFT_DAYS)) <= DRIFT_AGREE) {
    return { k: ks[0].k, at: ks[0].i, drift: true };
  }
  const lo = Math.min(...ks.map((x) => x.k)), hi = Math.max(...ks.map((x) => x.k));
  return { error: `workbook vs ${label} price ratio not steady (${lo.toFixed(4)}–${hi.toFixed(4)})` };
}

/**
 * The latest day whose US session is over: today from 16:20 New York time (the close plus
 * a margin), else the day before. A run during the session (a deploy, a restart, a
 * workbook upload) would otherwise store a part-day price as that day's close.
 */
export function lastClosedDay(now = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  if (+p.hour * 60 + +p.minute >= 16 * 60 + 20) return day;
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** A source's bars after `after` up to `today`, by date (closes > 0, weekdays). Every bar counts, the newest too,
 *  whatever its volume: the store and the alert database hold finished sessions only. (A zero-volume newest bar was
 *  left out while Yahoo wrote phantom "today" rows; on the store it held a quiet name back a day.) The workbook's
 *  date axis is one for every name and holds weekdays only, so no weekend bar joins it, not even an Indian weekend
 *  session (shared/weekendBars.ts; the sources leave out the rest already). */
function barsAfter(y: PriceBars, after: string, today: string, k: number): Map<string, ScaledBar> {
  const out = new Map<string, ScaledBar>();
  const end = y.dates.length;
  const at = (a: number[] | undefined, i: number) => { const v = a?.[i]; return v != null && Number.isFinite(v) && v > 0 ? v * k : null; };
  for (let i = 0; i < end; i++) {
    const d = y.dates[i];
    if (d <= after || d > today || !(y.closes[i] > 0) || isWeekendDay(d)) continue;
    const v = y.volumes?.[i];
    out.set(d, { o: at(y.opens, i), h: at(y.highs, i), l: at(y.lows, i), c: y.closes[i] * k, v: v != null && Number.isFinite(v) && v >= 0 ? v : null });
  }
  return out;
}

export interface PickInput {
  wbDates: string[];
  /** The name's workbook closes. */
  close: (number | null)[];
  /** Index of its last workbook close: the anchor ends there and bars after it are taken. */
  lastIdx: number;
  /** Its workbook open / high / low (placeholder rows are told by them). */
  ohl: (number | null)[][];
  /** The copy of the alert price store's bars, for a workbook name rebuilt on them (step 6); else absent. */
  store?: PriceBars | string;
  /** The alert price database's bars (or why there are none), for every other name. */
  alert?: PriceBars | string;
  /** Bars up to this day (lastClosedDay). */
  today: string;
}
export type BarPick = { bars: Map<string, ScaledBar>; source: BarSource; drift: boolean; alertDays: number } | { error: string };

/** The bars to add after the name's last workbook close, at the workbook's scale: the store's for a name rebuilt on it,
 *  else the alert price database's. */
export function pickBars(p: PickInput): BarPick {
  const after = p.wbDates[p.lastIdx];
  const [src, label, source]: [PriceBars | string | undefined, string, BarSource] = p.store !== undefined
    ? [p.store, "the store", "store"] : [p.alert, "the alert price database", "alert-db"];
  if (!src || typeof src === "string") return { error: `${label}: ${src || "no data"}` };
  const a = anchorK(p.wbDates, p.close, p.lastIdx, src, p.ohl, label);
  if ("error" in a) return { error: a.error };
  const bars = barsAfter(src, after, p.today, a.k);
  if (!bars.size) return { error: `${label} has no bars after ${after}` };
  return { bars, source, drift: !!a.drift, alertDays: source === "alert-db" ? bars.size : 0 };
}
