// What the alert engine said about a list of viz tickers, name by name. Pure.
// Not listed in ./index.ts: the bridge exposes every function an action module
// exports, and this one isn't for the browser.
import type { RunScanResponse } from "../gen/price/v1/price";

export type ScanTimeframe = "1h" | "1d" | "1wk" | "1mo";

export type AlertScanRequest = {
  /** viz tickers, at most MAX_TICKERS a call. */
  tickers: string[];
  timeframe: ScanTimeframe;
  conditions: string[];
  logic: "AND" | "OR";
  /** 0 = the latest bar only; n = any of the last n bars. */
  lookbackBars: number;
};

export type AlertScanMatch = {
  ticker: string;
  /** The newest bar the conditions were true on (YYYY-MM-DD, RFC 3339 for hourly). */
  date: string;
  /** "RSI(14)=28.4, SMA(50)=101": what they read on that bar. */
  values: string;
};

export type AlertScanAnswer = {
  matches: AlertScanMatch[];
  /** Names the engine answered for, matched or not. */
  checked: number;
  unchecked: { ticker: string; reason: string }[];
  /** How many of those the engine looked at and couldn't read (the rest aren't
   *  in its database, or stopped trading). */
  unreadable: number;
  /** The newest bar among the names checked; "" when none was. */
  latestBar: string;
};

/** A name whose newest bar is older than this many days has stopped trading or
 *  updating. Wide enough for a ten-day market holiday and a month's last bar. */
const STALE_DAYS: Record<ScanTimeframe, number> = { "1h": 12, "1d": 12, "1wk": 19, "1mo": 45 };

/** The engine's answer about symbols, as an answer about viz tickers. */
export function readScan(
  asked: { ticker: string; symbol: string }[],
  unmatched: { ticker: string; tried: string }[],
  res: Pick<RunScanResponse, "matches" | "checked" | "unchecked" | "latestBar">,
  timeframe: ScanTimeframe,
  now: Date = new Date(),
): AlertScanAnswer {
  // Two viz tickers can be one listing: both get its answer.
  const bySymbol = new Map<string, string[]>();
  for (const a of asked) bySymbol.set(a.symbol, [...(bySymbol.get(a.symbol) ?? []), a.ticker]);
  const answered = res.checked + res.unchecked.length;
  if (answered !== bySymbol.size) {
    throw new Error(`the alert engine answered for ${answered} of the ${bySymbol.size} names it was asked about`);
  }

  const unchecked = unmatched.map((u) => ({ ticker: u.ticker, reason: u.tried === u.ticker ? "not in the alert price database" : `not in the alert price database (looked up as ${u.tried})` }));
  for (const u of res.unchecked) for (const ticker of bySymbol.get(u.ticker) ?? []) unchecked.push({ ticker, reason: u.reason });

  const newest = new Map<string, (typeof res.matches)[number]>();
  for (const m of res.matches) {
    const had = newest.get(m.ticker);
    if (!had || m.matchDate > had.matchDate) newest.set(m.ticker, m);
  }
  const oldest = new Date(now.getTime() - STALE_DAYS[timeframe] * 86_400_000).toISOString().slice(0, 10);
  const matches: AlertScanMatch[] = [];
  for (const [symbol, m] of newest) {
    const stale = m.lastBar.slice(0, 10) < oldest;
    for (const ticker of bySymbol.get(symbol) ?? []) {
      if (stale) unchecked.push({ ticker, reason: `its last alert-database price is from ${m.lastBar.slice(0, 10)}` });
      else matches.push({ ticker, date: m.matchDate, values: m.conditionValues });
    }
  }
  return { matches, checked: asked.length + unmatched.length - unchecked.length, unchecked, unreadable: res.unchecked.length, latestBar: res.latestBar };
}
