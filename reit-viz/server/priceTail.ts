// The price extension's new-day values, per series (docs/live-valuation-plan.md
// §4.1, P1): pure, so scripts/test-valuation-rules.ts can check them. The kinds
// come from shared/valuationRules.ts; server/priceExtension.ts calls tailFor()
// for every series of every extended name.
import { classifyPriceSeries, movesWithPrice, PRICE_CHG_RE } from "@shared/valuationRules";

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
    case "held-ev":
    case "volume":
      return none();
  }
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
