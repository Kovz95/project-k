// The Pair Screener's (components/screener/PairsCointegrationScreener.tsx) opening settings, its fields' limits and its
// "Alert me", moved out of the page as they stood: the page's state starts from these and its fields take these
// limits, and its "Alert me" calls the builder, as the connector's nightly screen does (server/mcp/pageScreens.ts).
// Pure: the connector reads it on the server's own thread.
import { pairCountOf } from "@/lib/boundedRun";

export const PAIR_SCREENER_DEFAULTS = {
  model: "ols" as "ols" | "ratio", olsResidWindow: 52, betaLookback: 52, verifyDays: 1500,
  pMax: 0.1, hlMin: 5, hlMax: 60, absZMin: 1.5, stableOnly: false, minWinRate: 0.55,
  btResidMode: "rolling" as "rolling" | "insample", btRollingWindow: 252, bars: "daily" as "daily" | "weekly",
};
export type PairScreenerSettings = typeof PAIR_SCREENER_DEFAULTS;
/** Each number field's [min, max], as the page's fields clamp them (the win rate in %, stored ÷ 100). */
export const PAIR_SCREENER_BOUNDS = {
  olsResidWindow: [20, 520], betaLookback: [20, 520], verifyDays: [252, 4000], pMax: [0.01, 0.5], hlMin: [1, 500], hlMax: [1, 500],
  absZMin: [0, 5], minWinRatePct: [0, 100], btRollingWindow: [60, 1500],
} as const satisfies Record<string, readonly [number, number]>;

/** The page's "Alert me": its name for the nightly screen. */
export const pairScreenerScreenName = (model: string, names: number): string => `Pair Screener · ${model.toUpperCase()} · ${names} names`;

/** The page's "Alert me": every pair of the names in scope tested each night on these settings, the pairs that newly
 *  pass the screen reported. */
export function pairScreenerScreenSpec(tickerList: string[], asOf: string, s: PairScreenerSettings): { error: string } | {
  spec: { tickers: string[]; settings: Record<string, unknown>; filters: Record<string, unknown> }; summary: string;
} {
  const { betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, bars, pMax, hlMin, hlMax, stableOnly, minWinRate } = s;
  const totalPairs = pairCountOf(tickerList.length);
  if (tickerList.length < 2) return { error: "Need at least 2 names in scope." };
  if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
  return {
    spec: {
      tickers: tickerList,
      settings: { betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, ...(bars === "weekly" ? { bars } : {}) },
      filters: { pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate },
    },
    summary: `Every night: test the ${totalPairs} pairs and report pairs that newly pass the screen (p ≤ ${pMax}, half-life ${hlMin}–${hlMax}, |z| ≥ ${absZMin}). A large group stops on its time budget, says how far it got, and carries on the next night.`,
  };
}
