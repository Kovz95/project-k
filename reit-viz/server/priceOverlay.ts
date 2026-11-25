// Workbook rows that aren't closing prices, overlaid with Yahoo's bar while the price extension is on.
//
// A workbook saved before the close repeats the previous close with no open/high/low; one saved
// during the session carries that moment's prices. Either way most names disagree with Yahoo on
// that one date, while on every other date almost none do (FactSet data, 2010–2026: five dates at
// 68–97 % of names, no other date above 4 %). So a date is a bad row when at least BAD_SHARE of the
// names with Yahoo bars are off their neighbouring days' workbook ÷ Yahoo ratio by more than
// OVERLAY_DEV.
//
// On a bad row each name gets Yahoo's open/high/low/close × that ratio, and the price-based values
// on the row (P/x multiples, yields, N-month change, % off the 52-week high/low) move with the
// close. Names whose neighbouring days don't agree with Yahoo (a corporate action, a wrong symbol)
// are left alone. The originals are kept in DATA_DIR/price-overlay.json and put back by the strip,
// so an upload or merge still sees the workbook exactly as uploaded.
import type { YahooPriceData } from "./yahooPrices";

export const OVERLAY_DEV = 0.0025;
export const BAD_SHARE = 0.3;
const MIN_NAMES = 10;
const NEIGHBOURS = 10;
const MAX_NEIGHBOUR_SPREAD = 0.015;

export type Dense = (number | null)[];
type Bars = Pick<YahooPriceData, "dates" | "closes"> & Partial<Pick<YahooPriceData, "opens" | "highs" | "lows" | "volumes">>;
export interface NameSeries { close: Dense; yahoo: Bars }
/** One overlaid value: metric, date, the workbook's value and the one written. */
export interface OverlayCell { m: string; d: string; orig: number | null; now: number | null }
export interface OverlayFile { dates: string[]; cells: Record<string, OverlayCell[]> }

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Yahoo's bars by date, without a zero-volume last bar (Yahoo's phantom "today" row). */
function barIndex(y: Bars): Map<string, number> {
  let end = y.dates.length;
  if (end > 0 && y.volumes && y.volumes[end - 1] === 0) end--;
  const m = new Map<string, number>();
  for (let i = 0; i < end; i++) if (y.closes[i] > 0) m.set(y.dates[i], i);
  return m;
}

/** Workbook close ÷ Yahoo close on every day both have. */
function ratios(close: Dense, dates: string[], yIdx: Map<string, number>, y: Bars): { i: number; r: number }[] {
  const out: { i: number; r: number }[] = [];
  for (let i = 0; i < close.length && i < dates.length; i++) {
    const c = close[i], yi = yIdx.get(dates[i]);
    if (c != null && c > 0 && yi != null) out.push({ i, r: c / y.closes[yi] });
  }
  return out;
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

/** Up to NEIGHBOURS ratios on each side of point k, skipping days in `skip`. */
function neighbours(pts: { i: number; r: number }[], k: number, skip?: Set<number>): number[] {
  const out: number[] = [];
  for (let j = k - 1, got = 0; j >= 0 && got < NEIGHBOURS; j--) if (!skip?.has(pts[j].i)) { out.push(pts[j].r); got++; }
  for (let j = k + 1, got = 0; j < pts.length && got < NEIGHBOURS; j++) if (!skip?.has(pts[j].i)) { out.push(pts[j].r); got++; }
  return out;
}

/** Dates where most names' closes disagree with Yahoo. */
export function findBadDates(names: NameSeries[], dates: string[]): { bad: Set<string>; share: Map<string, { off: number; seen: number }> } {
  const share = new Map<string, { off: number; seen: number }>();
  for (const s of names) {
    const yIdx = barIndex(s.yahoo);
    const pts = ratios(s.close, dates, yIdx, s.yahoo);
    for (let k = 0; k < pts.length; k++) {
      const nb = neighbours(pts, k);
      if (nb.length < NEIGHBOURS) continue;
      const d = dates[pts[k].i];
      const e = share.get(d) ?? { off: 0, seen: 0 };
      e.seen++;
      if (Math.abs(pts[k].r / median(nb) - 1) > OVERLAY_DEV) e.off++;
      share.set(d, e);
    }
  }
  const bad = new Set([...share].filter(([, e]) => e.seen >= MIN_NAMES && e.off / e.seen >= BAD_SHARE).map(([d]) => d));
  return { bad, share };
}

/**
 * Overlay one name's bad rows in place. `metrics` are dense arrays on `dates`; `rescale(m, v, f)`
 * gives a price-based value after the close moves by the factor f (undefined = leave it).
 * Returns the cells it changed.
 */
export function overlayName(
  metrics: Record<string, Dense>, dates: string[], y: Bars, bad: Set<string>,
  rescale: (m: string, v: number, f: number) => number | undefined,
): OverlayCell[] {
  const close = metrics.close;
  if (!close || !bad.size) return [];
  const yIdx = barIndex(y);
  const pts = ratios(close, dates, yIdx, y);
  const badIdx = new Set(pts.filter((p) => bad.has(dates[p.i])).map((p) => p.i));
  const cells: OverlayCell[] = [];
  const set = (m: string, i: number, v: number | null) => {
    const a = metrics[m];
    if (!a || a[i] === v) return;
    cells.push({ m, d: dates[i], orig: a[i], now: v });
    a[i] = v;
  };
  for (let k = 0; k < pts.length; k++) {
    const i = pts[k].i;
    if (!badIdx.has(i)) continue;
    const nb = neighbours(pts, k, badIdx);
    if (nb.length < NEIGHBOURS || Math.max(...nb) / Math.min(...nb) - 1 > MAX_NEIGHBOUR_SPREAD) continue;
    const K = median(nb);
    const yi = yIdx.get(dates[i])!;
    const old = close[i]!;
    const now = round6(y.closes[yi] * K);
    const f = now / old;
    set("close", i, now);
    for (const [m, src] of [["open", y.opens], ["high", y.highs], ["low", y.lows]] as const) {
      const v = src?.[yi];
      if (v != null && Number.isFinite(v) && v > 0) set(m, i, round6(v * K));
    }
    if (f === 1) continue;
    for (const [m, a] of Object.entries(metrics)) {
      if (m === "close" || m === "open" || m === "high" || m === "low") continue;
      const v = a[i];
      if (v == null) continue;
      const s = rescale(m, v, f);
      if (s !== undefined && Number.isFinite(s)) set(m, i, round6(s));
    }
  }
  return cells;
}

/** Put the workbook's values back wherever the file still holds the overlaid one. */
export function restoreCells(metrics: Record<string, Dense>, at: Map<string, number>, cells: OverlayCell[]): number {
  let n = 0;
  for (const c of cells) {
    const a = metrics[c.m], i = at.get(c.d);
    if (!a || i == null || a[i] !== c.now) continue;
    a[i] = c.orig;
    n++;
  }
  return n;
}
