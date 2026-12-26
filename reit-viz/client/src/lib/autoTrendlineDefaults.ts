// The Fractal Trendline backtest page's own settings, choices and length-list rule (pages/AutoTrendlineBacktest.tsx):
// the page's state reads them, and so does a run started elsewhere (the connector's research_optimize), so a
// default changed here changes both. No imports: the server reads this on its own thread.

/** Horizons are DAILY trading days after the cross bar's close, in every timeframe (lib/autoTrendlineEngine horizonDays). */
export const ATL_HORIZONS = [
  { days: 5, label: "1W" },
  { days: 10, label: "2W" },
  { days: 21, label: "1M" },
  { days: 42, label: "2M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

export const ATL_CROSS_KINDS = [
  "cross_above_upper",
  "cross_above_lower",
  "cross_below_upper",
  "cross_below_lower",
] as const;

export const ATL_FREQS = ["daily", "weekly", "monthly"] as const;

/** The fractal length's limits (the page's input and its list both clamp to them). */
export const ATL_N_MIN = 2;
export const ATL_N_MAX = 50;

export const ATL_DEFAULTS = {
  n: 10,
  sweepMode: false,
  nList: "5,8,10,15,20",
  scopeMode: "universe" as "single" | "pair" | "pairCombo" | "basket" | "universe",
  timeframe: "daily" as (typeof ATL_FREQS)[number],
  minSignals: 5,
  minBars: 252,
  primaryHorizon: "1M",
  sortKey: "hitRate",
  sortDir: "desc" as "asc" | "desc",
};

/** The sweep's lengths from the page's text box: whole numbers inside the limits, each once, in the order typed. */
export function parseNList(raw: string): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  for (const part of raw.split(/[,\s]+/)) {
    const num = Number(part);
    if (!Number.isFinite(num)) continue;
    const clamped = Math.max(2, Math.min(50, Math.round(num)));
    if (!seen.has(clamped)) {
      seen.add(clamped);
      result.push(clamped);
    }
  }
  return result.length > 0 ? result : [10];
}

/** The table's "Live only" switch and its window, as the page opens: a cross within this many bars is live. The
 *  nightly screen reads the window whether the switch is on or not. */
export const ATL_SCREEN_DEFAULTS = { liveOnly: false, liveMaxBars: 20 };

/** The screen's name on a saved alert, after "Fractal TL · ". */
export const atlScreenLabel = (a: { sweepMode: boolean; nValues: number[]; n: number; timeframe: string }) =>
  `${a.sweepMode ? `n ${a.nValues.join(",")}` : `n ${a.n}`} · ${a.timeframe}`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts autoTrendline reads it): the run list, the scan's
 *  settings, the table's column filters where any are set, and the window a cross is live in. */
export function atlScreenSpec(a: {
  tickers: Array<Record<string, any>>; baskets: unknown[];
  settings: { minBars: number; nValues: number[]; minSignals: number; enabledKinds: Iterable<string>; timeframe: string; scopeMode: string; inputSelection: unknown };
  colFilters: unknown | null; primaryHorizon: string; firingBars: number; metric?: unknown;
}) {
  const { minBars, nValues, minSignals, enabledKinds, timeframe, scopeMode, inputSelection } = a.settings;
  return {
    tickers: a.tickers.map((t) => (t.priceOnly ? { ticker: t.ticker, name: t.name } : t)), baskets: a.baskets,
    settings: { minBars, nValues, minSignals, enabledKinds: [...enabledKinds], timeframe, scopeMode, inputSelection },
    colFilters: a.colFilters, primaryHorizon: a.primaryHorizon, firingBars: a.firingBars,
    ...(a.metric ? { metric: a.metric } : {}),
  };
}
/** The line under "Alert me". */
export const atlScreenSummary = (a: { rows: number; pairs: boolean; firingBars: number; filters: number }) =>
  `Every night: rerun the Fractal Trendlines scan on ${a.rows} ${a.pairs ? "pairs" : "names"} and report each new trendline cross (within ${a.firingBars} bars)${a.filters ? ` on rows passing ${a.filters} column filter${a.filters === 1 ? "" : "s"}` : ""}.`;
