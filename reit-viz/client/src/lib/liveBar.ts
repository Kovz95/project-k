// Today's bar so far (docs/one-price-source-plan.md step 7 part 2, F1). viz's daily bars are finished sessions only:
// the date axis holds a day once it is final. While a market is open, Charts draws the session still forming apart,
// from the live quote (POST /api/quotes/live: FMP's for names the store holds, else Yahoo's), and folds it into the
// week or month still forming. It is never fed to an indicator, as an alert never reads a bar that isn't final.
//
// One poller for the whole page: each symbol a chart shows is asked for once a minute while its market trades (every
// ten minutes otherwise, to notice the open), in one request, and not while the tab is hidden. The server answers a
// symbol asked for again within 30 s from its last quote.
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";

export interface LiveBar {
  /** The session's calendar day in its exchange's zone. */
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  /** The quote's market state: REGULAR (trading) or POST (after the close, the day not final yet). */
  state: string;
}

/** The fields of a live quote this reads (server/bars/quotes.ts LiveQuote). */
export interface QuoteLike {
  last: number | null;
  marketState: string | null;
  day?: string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
}

const LIVE_STATES = new Set(["REGULAR", "POST"]);
const pos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The session's bar so far from a quote, or null: the market not trading (or just closed), no session day, no open,
 *  or a weekend day (the date axis has no weekend days: crypto's Saturday would never become a final bar on Charts). */
export function liveBarFrom(q: QuoteLike | null | undefined): LiveBar | null {
  if (!q || !LIVE_STATES.has(String(q.marketState)) || !pos(q.last) || !pos(q.open)) return null;
  const day = String(q.day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return null;
  // A quote's day high and low can lag its last price by a moment: the bar holds its open and last.
  const high = Math.max(pos(q.high) ? q.high : q.last, q.open, q.last);
  const low = Math.min(pos(q.low) ? q.low : q.last, q.open, q.last);
  return { time: day, open: q.open, high, low, close: q.last, state: String(q.marketState), ...(typeof q.volume === "number" && q.volume >= 0 ? { volume: q.volume } : {}) };
}

const FAST_MS = 60_000;
const SLOW_MS = 10 * 60_000;
type Listener = (bar: LiveBar | null) => void;
const listeners = new Map<string, Set<Listener>>();
const latest = new Map<string, { bar: LiveBar | null; trading: boolean }>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;

async function poll(): Promise<void> {
  timer = null;
  const symbols = [...listeners.keys()];
  if (!symbols.length) return;
  if (typeof document !== "undefined" && document.hidden) return schedule(FAST_MS);
  inFlight = true;
  try {
    const resp = await apiRequest("POST", "/api/quotes/live", { symbols });
    const j: { quotes?: (QuoteLike | null)[] } = await resp.json();
    symbols.forEach((s, i) => {
      const q = j.quotes?.[i] ?? null;
      const bar = liveBarFrom(q);
      latest.set(s, { bar, trading: !!q && (LIVE_STATES.has(String(q.marketState)) || q.marketState === "PRE") });
      for (const l of listeners.get(s) ?? []) l(bar);
    });
  } catch { /* the next poll asks again */ }
  inFlight = false;
  schedule(symbols.some((s) => latest.get(s)?.trading) ? FAST_MS : SLOW_MS);
}

function schedule(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = listeners.size ? setTimeout(poll, ms) : null;
}

/** Today's bar so far for `symbol` (a Charts ticker), or null; `null` symbol asks nothing. */
export function useLiveBar(symbol: string | null | undefined): LiveBar | null {
  const sym = symbol ? String(symbol) : "";
  const [bar, setBar] = useState<LiveBar | null>(() => (sym ? latest.get(sym)?.bar ?? null : null));
  useEffect(() => {
    if (!sym) { setBar(null); return; }
    setBar(latest.get(sym)?.bar ?? null);
    let set = listeners.get(sym);
    const fresh = !set;
    if (!set) listeners.set(sym, (set = new Set()));
    set.add(setBar);
    // A symbol new to the page is asked for soon, with any other chart's new one (panes mount together).
    if (fresh && !inFlight) schedule(400);
    const onVisible = () => { if (!document.hidden && !inFlight) schedule(400); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      set!.delete(setBar);
      if (!set!.size) { listeners.delete(sym); latest.delete(sym); }
      if (!listeners.size) schedule(0);
    };
  }, [sym]);
  return bar;
}
