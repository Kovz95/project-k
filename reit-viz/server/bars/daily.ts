// A store symbol's daily bars in the Yahoo readers' shape (docs/one-price-source-plan.md step 5), with total-return
// closes from the store's dividends (shared/adjustedCloses.ts, choice D1). Apart from read.ts, which finds a viz
// ticker's store symbol, so that a worker thread can read the copy without the universe code (server/absDirection).
import { adjustedCloses, dividendFactors } from "@shared/adjustedCloses";
import { weekendDrops } from "../weekendGuard";
import type { YahooPriceData } from "../yahooPrices";
import { isoOf } from "./format";
import type { BarStore } from "./store";

/** A name's store prices: YahooPriceData's fields, plus the store symbol they came from. */
export interface StorePriceData extends YahooPriceData {
  /** The store's symbol (FMP's spelling) the bars are. */
  symbol: string;
  source: "store";
  /** Dividends inside the bars' span: how many, and how many the adjustment used (the others' factors were out of
   *  range or had no close before them). */
  dividends: { count: number; applied: number };
}

/** A store symbol's daily bars and adjusted closes, as YahooPriceData (dates ISO, oldest first). Bars whose close
 *  isn't a positive number are left out, as the Yahoo reader leaves them out, and so are weekend bars that can't be
 *  sessions (shared/weekendBars.ts: the alert worker drops them too, since 2026-12-19 every one). */
export function storePricesOfSymbol(store: BarStore, symbol: string, ticker = symbol): StorePriceData | null {
  const d = store.series(symbol, "daily");
  if (!d || !d.days.length) return null;
  const [o, h, l, c, v] = d.cols;
  let keep: number[] = [];
  for (let i = 0; i < d.days.length; i++) if (c[i] > 0) keep.push(i);
  let dates = keep.map((i) => isoOf(d.days[i]));
  const weekend = weekendDrops(symbol, dates);
  if (weekend.length) {
    const gone = new Set(weekend);
    keep = keep.filter((_, k) => !gone.has(k));
    dates = dates.filter((_, k) => !gone.has(k));
  }
  if (!keep.length) return null;
  const days = keep.map((i) => d.days[i]), closes = keep.map((i) => c[i]);
  const div = store.series(symbol, "dividends");
  const exDays: number[] = [], amounts: number[] = [];
  if (div?.days.length) {
    for (let k = 0; k < div.days.length; k++) {
      // FMP's split-adjusted amount; the declared one where it has none.
      const a = Number.isFinite(div.cols[0][k]) ? div.cols[0][k] : div.cols[1][k];
      if (div.days[k] > days[0] && div.days[k] <= days[days.length - 1]) { exDays.push(div.days[k]); amounts.push(a); }
    }
  }
  const adj = adjustedCloses(days, closes, exDays, amounts);
  const applied = dividendFactors(days, closes, exDays, amounts).filter((f) => f !== 1).length;
  const num = (x: number) => (Number.isFinite(x) ? x : 0);
  const last = dates[dates.length - 1];
  return {
    ticker,
    symbol,
    source: "store",
    dates,
    opens: keep.map((i) => (o[i] > 0 ? o[i] : c[i])),
    highs: keep.map((i) => (h[i] > 0 ? h[i] : c[i])),
    lows: keep.map((i) => (l[i] > 0 ? l[i] : c[i])),
    closes,
    adjCloses: Array.from(adj),
    volumes: keep.map((i) => num(v[i])),
    fetchedAt: new Date().toISOString(),
    // The store keeps final bars only (calendar.DailyBarFinal).
    finalThrough: last,
    exchangeDays: true,
    dividends: { count: exDays.length, applied },
  };
}
