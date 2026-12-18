// Reading viz's copy of the alert price store by viz ticker (docs/one-price-source-plan.md step 5): a name's
// daily bars in the shape the Yahoo readers take (YahooPriceData), with total-return closes from the store's
// dividends (shared/adjustedCloses.ts, choice D1). Nothing switches here: step 5's later parts point the readers
// at it.
//
// Which store symbol a viz ticker is:
//   1. the Global Universe row's own join (server/universeSync.ts, `alertSymbol`), when the active mode's joined
//      universe lists the name;
//   2. else the chain Breadth and the Price sources report use (alertSymbolFor: the universe's alias, a retired
//      ticker's successor, the FactSet → FMP rule, Yahoo's spellings in the alert app's form), the first the
//      copy holds.
// A name the copy doesn't hold has no store prices (null): the caller decides what that means.
import { adjustedCloses, dividendFactors } from "@shared/adjustedCloses";
import { getActiveMode } from "../dataMode";
import { alertSymbolFor } from "../stockAlerts/vizActions/breadth-symbols";
import { liveGlobalUniverseSync } from "../universeSync";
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

/** The Global Universe's join for the active mode, ticker → store symbol: rebuilt when the joined universe is. */
let guJoin: { of: unknown; map: Map<string, string> } | null = null;
function guSymbol(ticker: string): string | undefined {
  const live = liveGlobalUniverseSync(getActiveMode());
  if (!live) return undefined;
  if (guJoin?.of !== live) {
    const map = new Map<string, string>();
    for (const r of live.records) {
      const t = String(r.ticker ?? "").toUpperCase();
      if (t && r.alertSymbol && r.listed !== false) map.set(t, String(r.alertSymbol).toUpperCase());
    }
    guJoin = { of: live, map };
  }
  return guJoin.map.get(ticker);
}

/** The symbols the copy holds, as a set: made again when the manifest is, or a minute on (a sync adds to it in place). */
let heldSet: { of: object; at: number; set: Set<string> } | null = null;
function heldSymbols(tickers: Record<string, unknown>): Set<string> {
  if (!heldSet || heldSet.of !== tickers || Date.now() - heldSet.at > 60_000) heldSet = { of: tickers, at: Date.now(), set: new Set(Object.keys(tickers)) };
  return heldSet.set;
}

/** The store symbol for a viz ticker that the copy holds, or null. */
export function storeSymbolOf(store: BarStore, vizTicker: string): string | null {
  const t = vizTicker.trim().toUpperCase();
  if (!t) return null;
  const held = store.read().tickers;
  const gu = guSymbol(t);
  if (gu && held[gu]) return gu;
  return alertSymbolFor(t, heldSymbols(held)).symbol;
}

/** A store symbol's daily bars and adjusted closes, as YahooPriceData (dates ISO, oldest first). Bars whose close
 *  isn't a positive number are left out, as the Yahoo reader leaves them out. */
export function storePricesOfSymbol(store: BarStore, symbol: string, ticker = symbol): StorePriceData | null {
  const d = store.series(symbol, "daily");
  if (!d || !d.days.length) return null;
  const [o, h, l, c, v] = d.cols;
  const keep: number[] = [];
  for (let i = 0; i < d.days.length; i++) if (c[i] > 0) keep.push(i);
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
  const last = isoOf(days[days.length - 1]);
  return {
    ticker,
    symbol,
    source: "store",
    dates: days.map(isoOf),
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

/** A viz ticker's store prices, or null when the copy doesn't hold the name. */
export function storePrices(store: BarStore, vizTicker: string): StorePriceData | null {
  const symbol = storeSymbolOf(store, vizTicker);
  return symbol ? storePricesOfSymbol(store, symbol, vizTicker.trim().toUpperCase()) : null;
}
