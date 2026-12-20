// Daily bars from the alert app's price database (PriceService.LoadPriceData over
// gRPC): the price extension's source for a workbook name not rebuilt on the copy of
// the store (docs/live-valuation-plan.md §4.2, P2; its only one since one price
// source step 8 part 3b). The alert scheduler stores each
// market's daily bar by its close + 40 min, before the 22:15 UTC run.
//
// A viz ticker is looked up under every alert spelling Breadth uses
// (alertSymbolCandidates), and the first spelling with bars wins.
import { alertSymbolCandidates } from "./stockAlerts/vizActions/breadth-symbols";
import type { PriceBars } from "./priceSources";

/** LoadPriceData answers at most this many rows (price_service). */
const ROW_CAP = 50_000;
/** Symbols per call: ~120 daily bars each stays well under the row cap. */
const CHUNK = 250;
const TIMEOUT_MS = 60_000;
/** The alert services restart with a deploy, around the time of the boot run: ask again before giving up. */
const TRIES = 3;
const RETRY_MS = 15_000;

export interface AlertBarsResult {
  /** viz ticker → its bars (oldest first) and the alert symbol they came from. */
  bars: Map<string, PriceBars & { symbol: string }>;
  /** Why the database couldn't be read (then `bars` is empty). */
  error?: string;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const weekend = (iso: string) => { const w = new Date(`${iso}T00:00:00Z`).getUTCDay(); return w === 0 || w === 6; };

/** How hard a read tries: calls per chunk before giving up, and each call's wait. */
export interface AlertReadOpts { tries?: number; timeoutMs?: number }

/** Daily bars from `from` (YYYY-MM-DD) for each viz ticker the database holds. */
export async function fetchAlertBars(tickers: string[], from: string, opts: AlertReadOpts = {}): Promise<AlertBarsResult> {
  const bars = new Map<string, PriceBars & { symbol: string }>();
  if (process.env.PRICE_EXTENSION_ALERT_DB === "0") return { bars, error: "turned off (PRICE_EXTENSION_ALERT_DB=0)" };
  const cands = new Map(tickers.map((t) => [t, alertSymbolCandidates(t)] as const));
  let bySymbol: Map<string, PriceBars>;
  try {
    bySymbol = await loadAlertDaily([...new Set([...cands.values()].flat())], from, CHUNK, opts);
  } catch (e: any) {
    return { bars: new Map(), error: e?.message ?? String(e) };
  }
  for (const [t, list] of cands) {
    const sym = list.find((s) => bySymbol.has(s));
    if (sym) bars.set(t, { symbol: sym, ...bySymbol.get(sym)! });
  }
  return { bars };
}

/**
 * Daily bars from `from` (YYYY-MM-DD) for each alert symbol the database holds: one bar per day (the
 * last row for a date wins), oldest first, weekend rows dropped. `chunk` symbols per call: a read
 * back to 2021-03 is ~1,460 rows a name, so about 30 stay under the row cap. Throws when the
 * database can't be read, or a read fills its cap (some bars would be missing).
 */
export async function loadAlertDaily(symbols: string[], from: string, chunk = CHUNK, opts: AlertReadOpts = {}): Promise<Map<string, PriceBars>> {
  const tries = opts.tries ?? TRIES, timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const bySymbol = new Map<string, { d: string; o: number; h: number; l: number; c: number; v: number }[]>();
  const { priceClient } = await import("./stockAlerts/channel");
  const { Timeframe, DayFilter } = await import("./stockAlerts/gen/price/v1/price");
  for (let i = 0; i < symbols.length; i += chunk) {
    const ask = () => priceClient.loadPriceData(
      { timeframe: Timeframe.TIMEFRAME_DAILY, tickers: symbols.slice(i, i + chunk), startDate: new Date(`${from}T00:00:00Z`), maxRows: ROW_CAP, dayFilter: DayFilter.DAY_FILTER_ALL },
      { signal: AbortSignal.timeout(timeoutMs) },
    );
    let res: Awaited<ReturnType<typeof ask>> | undefined;
    for (let attempt = 1; !res; attempt++) {
      try { res = await ask(); } catch (e) {
        if (attempt >= tries) throw e;
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }
    const rows = res.rows ?? [];
    if (rows.length >= ROW_CAP) throw new Error(`a read hit its ${ROW_CAP}-row cap`);
    for (const r of rows) {
      if (!r.time || !(r.close > 0)) continue;
      const d = isoDay(r.time);
      if (weekend(d)) continue; // a stray weekend row (some exchanges' feeds)
      const sym = String(r.ticker).toUpperCase();
      const list = bySymbol.get(sym) ?? [];
      list.push({ d, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume });
      bySymbol.set(sym, list);
    }
  }
  const out = new Map<string, PriceBars>();
  for (const [sym, list] of bySymbol) {
    const day = new Map(list.map((x) => [x.d, x] as const));
    const rows = [...day.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
    out.set(sym, {
      dates: rows.map((x) => x.d), closes: rows.map((x) => x.c), opens: rows.map((x) => x.o),
      highs: rows.map((x) => x.h), lows: rows.map((x) => x.l), volumes: rows.map((x) => x.v),
    });
  }
  return out;
}
