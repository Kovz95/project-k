// The price extension's new-day values, per series (docs/live-valuation-plan.md
// §4.1, P1): pure, so scripts/test-valuation-rules.ts can check them. The kinds
// come from shared/valuationRules.ts; server/priceExtension.ts calls tailFor()
// for every series of every extended name.
import { nextYearSeries } from "@shared/fyLabels";
import { classifyPriceSeries, DAILY_VOLUME, movesWithPrice, PRICE_CHG_RE, priceEarningsEstimate } from "@shared/valuationRules";

type Dense = (number | null)[];

/** A carried series must be daily near the end: at least this many of the last 20 workbook bars set. */
export const CARRY_MIN_DENSITY = 15;
/** A series whose last value is older than this (bars before the name's last close) is not extended. */
export const MAX_METRIC_LAG = 10;

export interface TailInput {
  /** Workbook axis length (the new days are indexes n … n + ext − 1). */
  n: number;
  /** Number of new days. */
  ext: number;
  /** The name's workbook closes (length n). */
  closeWb: Dense;
  /** Its closes on the new days, already at the workbook's scale (length ext). */
  closeExt: Dense;
  /** open / high / low on the new days at the workbook's scale (length ext). */
  bars: Record<"open" | "high" | "low", Dense>;
  /** Index of the name's last workbook close. */
  lastIdx: number;
  /** The daily volume on the new days, for a workbook name rebuilt on the store's bars (its workbook days carry the
   *  store's too); absent for any other name, whose new days have none. */
  volume?: Dense;
  /** A price statistic at axis index i (makePriceStat). */
  priceStat: (m: string, i: number) => number | null;
}

/** Index of the last set value, or −1. */
function lastSet(a: Dense, n: number): number {
  let i = n - 1;
  while (i >= 0 && a[i] == null) i--;
  return i;
}

/** The new-day values of series `m` (dense workbook values `dense`, length n), as
 *  stored: computed values rounded (roundTail), carried ones exactly the workbook's. */
export function tailFor(m: string, dense: Dense, t: TailInput): Dense {
  const none = () => Array.from({ length: t.ext }, () => null);
  const kind = classifyPriceSeries(m);
  switch (kind) {
    case "ohlc":
      return (m === "close" ? t.closeExt : t.bars[m as "open" | "high" | "low"]).map(roundTail);
    case "price-stat": {
      if (lastSet(dense, t.n) < t.lastIdx - MAX_METRIC_LAG) return none();
      return Array.from({ length: t.ext }, (_, k) => roundTail(t.priceStat(m, t.n + k)));
    }
    case "price-earnings":
    case "price-other":
    case "yield": {
      // Held estimate: v₀ at the series' last workbook day, scaled by the close since then.
      const mi = lastSet(dense, t.n);
      const v0 = mi >= 0 ? dense[mi] : null, c0 = mi >= 0 ? t.closeWb[mi] : null;
      if (v0 == null || c0 == null || !(c0 > 0) || mi < t.lastIdx - MAX_METRIC_LAG) return none();
      const up = movesWithPrice(kind);
      return t.closeExt.map((c) => (c == null || !(c > 0) ? null : roundTail(up ? v0 * (c / c0) : v0 * (c0 / c))));
    }
    case "carry": {
      const mi = lastSet(dense, t.n);
      let set = 0;
      for (let i = Math.max(0, t.n - 20); i < t.n; i++) if (dense[i] != null) set++;
      const v0 = mi >= 0 ? dense[mi] : null;
      return v0 != null && Number.isFinite(v0) && mi >= t.lastIdx - MAX_METRIC_LAG && set >= CARRY_MIN_DENSITY ? Array.from({ length: t.ext }, () => v0) : none();
    }
    case "volume":
      return t.volume && DAILY_VOLUME.has(m) ? t.volume.slice() : none();
    case "held-ev":
      return none();
  }
}

/**
 * The new-day values of series `m` for a name whose fiscal year moved on at new day `from`
 * (server/fyRollDay.ts): from there an FY1 row is the series that was FY2 (shared/fyLabels.ts).
 * A next-year multiple that is empty while its estimate isn't had earnings turn negative, so
 * the row is empty too; with no estimate for the next year at all the row keeps its own.
 */
export function tailAcrossRoll(m: string, get: (name: string) => Dense | undefined, t: TailInput, from: number): Dense {
  const own = tailFor(m, get(m)!, t);
  const src = from >= 0 ? nextYearSeries(m, (x) => !!get(x)) : null;
  if (!src) return own;
  const next = tailFor(src, get(src)!, t);
  const est = priceEarningsEstimate(src)?.estimateMetric, e = est ? get(est) : undefined;
  const known = next.some((v) => v != null) || (!!e && tailFor(est!, e, t).some((v) => v != null));
  return known ? own.map((v, k) => (k >= from ? next[k] : v)) : own;
}

/** A computed new-day value as stored: 10 significant figures (6 decimals lost
 *  precision on small yields and per-share estimates, P0). */
export function roundTail(v: number | null | undefined): number | null {
  return v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(10));
}

/** Price statistics over the whole axis (workbook + new days), with the
 *  workbook's own conventions (checked against it: exact): N-month change =
 *  close vs the last close on/before the same calendar day N months back, in
 *  percent; 52-week high / low = max high / min low over a calendar year;
 *  % off = close ÷ that − 1 (a fraction). */
export function makePriceStat(allDates: string[], closeAll: Dense, highAll: Dense, lowAll: Dense): (m: string, i: number) => number | null {
  // 52-week window by calendar (the axis carries some non-US holiday rows,
  // so 252 bars is a little short of a year).
  const windowExtreme = (a: Dense, i: number, max: boolean) => {
    const d = new Date(`${allDates[i]}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    const from = d.toISOString().slice(0, 10);
    let best: number | null = null;
    for (let j = i; j >= 0 && allDates[j] > from; j--) { const v = a[j]; if (v != null && (best == null || (max ? v > best : v < best))) best = v; }
    return best;
  };
  return (m, i) => {
    const c = closeAll[i];
    if (c == null) return null;
    const chg = PRICE_CHG_RE.exec(m);
    if (chg) {
      const d = new Date(`${allDates[i]}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - (chg[2] === "Y" ? 12 : 1) * +chg[1]);
      const target = d.toISOString().slice(0, 10);
      let j = i;
      while (j > 0 && allDates[j] > target) j--;
      while (j > 0 && closeAll[j] == null) j--;
      const c0 = closeAll[j];
      return c0 && c0 > 0 ? (c / c0 - 1) * 100 : null;
    }
    if (m === "52wk High") return windowExtreme(highAll, i, true);
    if (m === "52wk Low") return windowExtreme(lowAll, i, false);
    const ref = windowExtreme(m === "% off 52wk High" ? highAll : lowAll, i, m === "% off 52wk High");
    return ref && ref > 0 ? c / ref - 1 : null;
  };
}

/** One filled value inside the workbook range (an overlay cell, put back by the strip). */
export interface FillCell { m: string; d: string; orig: null; now: number }

/** A multiple that stops at most this many trading days before the closes is filled (the shared
 *  freshness window); one stopped longer ago is the vendor's choice, not a lag. */
export const LAG_FILL_MAX = 63;
/** An estimate missing on a day is carried at most this many trading days. */
const EST_CARRY = 5;

/**
 * P/E, P/FFO and P/AFFO series the vendor stopped printing while the name's closes and the
 * matching estimate went on (AHR's P/FFO froze 4 days before its closes in July 2026): fill the
 * days up to the last close with close ÷ estimate, which is what the workbook's own values are.
 * A non-positive or missing estimate ends the fill: vendors stop a multiple when earnings turn
 * negative. `metrics` are dense on `wbDates` and filled in place. Returns the cells written.
 */
export function fillStoppedMultiples(metrics: Record<string, Dense>, wbDates: string[], lastIdx: number): FillCell[] {
  const close = metrics.close, cells: FillCell[] = [];
  if (!close) return cells;
  for (const [m, a] of Object.entries(metrics)) {
    const e = priceEarningsEstimate(m), est = e && metrics[e.estimateMetric];
    if (!est) continue;
    const from = lastSet(a, wbDates.length);
    if (from < 0 || from >= lastIdx || from < lastIdx - LAG_FILL_MAX) continue;
    // The formula must hold on the last day the vendor printed.
    const v0 = a[from]!, c0 = close[from], e0 = est[from];
    if (c0 == null || e0 == null || !(e0 > 0) || !(Math.abs(c0 / e0 / v0 - 1) <= 0.005)) continue;
    let ev = e0, at = from;
    for (let i = from + 1; i <= lastIdx; i++) {
      if (est[i] != null) { ev = est[i]!; at = i; }
      if (!(ev > 0) || i - at > EST_CARRY) break;
      const c = close[i], v = c != null && c > 0 ? roundTail(c / ev) : null;
      if (v == null) continue;
      a[i] = v;
      cells.push({ m, d: wbDates[i], orig: null, now: v });
    }
  }
  return cells;
}

/**
 * A name whose workbook closes stop before the axis ends (a failed sheet refresh)
 * while a price source still trades it: fill its empty days inside the workbook
 * range with the same rules as the new days, from its last close
 * (docs/live-valuation-plan.md §4.2.3). `metrics` are the name's dense series on
 * `wbDates` and are filled in place; only empty cells are written. `bar(d)` gives
 * the source's bar for a day at the workbook's scale. Returns the cells written.
 */
export function fillStoppedDays(
  metrics: Record<string, Dense>, wbDates: string[], lastIdx: number,
  bar: (d: string) => { o: number | null; h: number | null; l: number | null; c: number } | undefined,
): FillCell[] {
  const close = metrics.close;
  const n = wbDates.length;
  if (!close || lastIdx < 0 || lastIdx >= n - 1) return [];
  const days = wbDates.slice(lastIdx + 1);
  const got = days.map(bar);
  if (!got.some(Boolean)) return [];
  const closeExt = got.map((b) => b?.c ?? null);
  const bars = { open: got.map((b) => b?.o ?? null), high: got.map((b) => b?.h ?? null), low: got.map((b) => b?.l ?? null) };
  const head = (a: Dense | undefined) => (a ?? close).slice(0, lastIdx + 1);
  const priceStat = makePriceStat(wbDates, [...head(close), ...closeExt], [...head(metrics.high), ...bars.high], [...head(metrics.low), ...bars.low]);
  const input: TailInput = { n: lastIdx + 1, ext: days.length, closeWb: head(close), closeExt, bars, lastIdx, priceStat };
  const cells: FillCell[] = [];
  for (const [m, a] of Object.entries(metrics)) {
    const tail = tailFor(m, a.slice(0, lastIdx + 1), input);
    for (let j = 0; j < tail.length; j++) {
      const i = lastIdx + 1 + j, v = tail[j];
      if (v == null || a[i] != null) continue;
      a[i] = v;
      cells.push({ m, d: wbDates[i], orig: null, now: v });
    }
  }
  return cells;
}
