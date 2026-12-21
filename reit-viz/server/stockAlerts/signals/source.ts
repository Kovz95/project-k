// The scored fires behind Signal Performance, fetched once and shared by every
// table made from them. price_service keeps its own copy of the report for longer;
// this one only stops a page's four calls from each moving several MB.
import { priceClient } from "../channel";
import type { GetSignalFiresResponse } from "../gen/price/v1/price";
import type { SignalRead } from "@shared/signalStats";
import { unpack, type SignalBookData } from "./compute";
import { isRead, SignalReadStore } from "./reads";
import { trendReader, type DailyCloses, type TrendOf } from "./trend";
import { readCachedPrices } from "../../yahooPrices";
import { toChartSymbol } from "@shared/alertSymbols";
import { engineOnNode } from "../../engine";

const FRESH_MS = 60_000;

const store = new SignalReadStore();

interface Held { at: number; rep: Promise<GetSignalFiresResponse>; book: SignalBookData | null }
const held: Record<"active" | "retired", Held | null> = { active: null, retired: null };

/** Every signal's fires; `retired` adds the ones no alert watches for any more. */
export async function loadSignals(retired: boolean): Promise<SignalBookData> {
  const slot = retired ? "retired" : "active";
  let h = held[slot];
  if (!h || Date.now() - h.at > FRESH_MS) {
    const rep = priceClient.getSignalFires({ includeRetired: retired });
    const mine: Held = { at: Date.now(), rep, book: null };
    held[slot] = h = mine;
    rep.catch(() => { if (held[slot] === mine) held[slot] = null; });
  }
  const rep = await h.rep;
  return (h.book ??= unpack(rep, store.all()));
}

/** Yahoo's daily closes as this server last read them; Direction Ranks refreshes the names with alerts every evening. */
const TREND_MS = 15 * 60_000, TREND_PRICE_AGE = 45 * 86_400_000;
/** More stocks than this (a retired signal can cover thousands) and a signal isn't split. */
const TREND_NAMES = 300;
let trend: { at: number; closes: Map<string, DailyCloses | null>; of: TrendOf } | null = null;

/**
 * The direction reader for one signal's fires; null when it fired on too many stocks.
 * Each price file is read and parsed on the server's only thread, so it stops for
 * breath between a few of them.
 */
export async function trendAtFire(book: SignalBookData, id: string): Promise<TrendOf | null> {
  const at = book.signals.findIndex((s) => s.id === id);
  const names = new Set([...book.live, ...book.replay].flatMap((f) => (f.signal === at ? f.symbol.split("/") : [])));
  if (names.size > TREND_NAMES) return null;
  // The direction is Pair Rank's scoring, on the indicator engine (lib/engine/charts): on in this thread first.
  if (!(await engineOnNode())) return null;
  if (!trend || Date.now() - trend.at > TREND_MS) {
    const closes = new Map<string, DailyCloses | null>();
    trend = { at: Date.now(), closes, of: trendReader((t) => closes.get(t) ?? null) };
  }
  const mine = trend;
  let read = 0;
  for (const t of names) {
    if (mine.closes.has(t)) continue;
    const c = toChartSymbol(t), p = c.kind === "symbol" ? readCachedPrices(c.symbol, TREND_PRICE_AGE) : null;
    mine.closes.set(t, p && { dates: p.dates, closes: p.closes });
    if (++read % 5 === 0) await new Promise((r) => setImmediate(r));
  }
  return mine.of;
}

export async function saveRead(id: string, read: SignalRead | null): Promise<void> {
  if (typeof id !== "string" || !/^(hourly|daily|weekly|monthly)\|.+/.test(id) || id.length > 2000) throw new Error("Unknown signal");
  if (read !== null && !isRead(read)) throw new Error("A signal is read up, down or watch");
  store.set(id, read);
  for (const h of [held.active, held.retired]) if (h) h.book = null;
}
