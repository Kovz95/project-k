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
import { LIVE_STATES, liveBarFrom, type LiveBar, type QuoteLike } from "@/lib/liveBarFrom";

export { liveBarFrom, type LiveBar, type QuoteLike } from "@/lib/liveBarFrom";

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
