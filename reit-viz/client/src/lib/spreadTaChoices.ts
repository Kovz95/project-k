// Yield Correlation › Spread TA's choices, moved as they stood out of pages/yieldcorr/SpreadTA.tsx: the spreads, the
// moving averages it offers and what it opens on. Nothing here computes (the connector's tool reads them): the
// indicators are lib/spreadTechnicals.ts.

export const SPREADS = [
  { value: "10y2y", label: "10Y – 2Y (2s10s)" },
  { value: "5y2y", label: "5Y – 2Y (2s5s)" },
  { value: "10y5y", label: "10Y – 5Y (5s10s)" },
];
export const LONG_PERIODS = [10, 20, 50, 100, 200];
export const SHORT_PERIODS = [20, 50];
/** Every moving average the tab offers: sma, ema and wma on the long periods, dema and tema on the short ones. */
export const SPREAD_MAS = [
  ...["sma", "ema", "wma"].flatMap((t) => LONG_PERIODS.map((p) => ({ key: `${t}_${p}`, type: t, period: p }))),
  ...["dema", "tema"].flatMap((t) => SHORT_PERIODS.map((p) => ({ key: `${t}_${p}`, type: t, period: p }))),
];
/** What the tab opens on. */
export const SPREAD_TA_DEFAULTS = { spread: "10y2y", mas: ["sma_50"], showMacd: true, showRsi: true, showBb: false };

