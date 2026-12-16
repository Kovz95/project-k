// Ported from stockalert/apps/ui/web/app/alerts/add/_components/conditionGroups.ts (the Next UI, deleted in P8 Step 5).
/**
 * Indicator grouping — the single place that decides which group each
 * condition category belongs to and the order the groups appear in.
 *
 * Consumed by:
 *   - `conditionCatalog.ts` → `GROUPED_CATEGORY_OPTIONS` (the "Indicator type"
 *     dropdown in the Add-Alert / Scanner condition builder)
 *   - `lib/indicator-library.ts` (the /indicators reference page)
 *
 * `CATEGORY_GROUP` is typed as `Record<ConditionCategory, …>`, so adding a
 * category to the `ConditionCategory` union without placing it here is a
 * type error — the dropdown and the library can't silently drift.
 */
import type { ConditionCategory } from "@/stock-alerts/app/alerts/add/_components/types";

export const INDICATOR_GROUP_ORDER = [
  "Price",
  "Moving Averages",
  "Momentum & Oscillators",
  "Trend",
  "Volatility & Bands",
  "Volume",
  "Statistical",
  "Tom DeMark",
  "Composite & Transforms",
] as const;

export type IndicatorGroupName = (typeof INDICATOR_GROUP_ORDER)[number];

export const CATEGORY_GROUP: Record<ConditionCategory, IndicatorGroupName> = {
  // Price
  price: "Price",

  // Moving averages
  moving_average: "Moving Averages",
  ma_slope_curve: "Moving Averages",
  ma_zscore: "Moving Averages",
  kalman: "Moving Averages",
  vwap: "Moving Averages",

  // Momentum & oscillators
  rsi: "Momentum & Oscillators",
  macd: "Momentum & Oscillators",
  stochastic: "Momentum & Oscillators",
  slow_stoch: "Momentum & Oscillators",
  kalman_roc_stoch: "Momentum & Oscillators",
  cmo: "Momentum & Oscillators",
  roc: "Momentum & Oscillators",
  willr: "Momentum & Oscillators",
  cci: "Momentum & Oscillators",
  trix: "Momentum & Oscillators",
  ppo: "Momentum & Oscillators",
  ult_osc: "Momentum & Oscillators",
  fisher: "Momentum & Oscillators",
  connors_rsi: "Momentum & Oscillators",
  momentum: "Momentum & Oscillators",
  aroon: "Momentum & Oscillators",
  ewo: "Momentum & Oscillators",
  harsi: "Momentum & Oscillators",
  harsi_charts: "Momentum & Oscillators",
  coppock: "Momentum & Oscillators",
  elder_ray: "Momentum & Oscillators",

  // Trend
  adx: "Trend",
  ichimoku: "Trend",
  supertrend: "Trend",
  sar: "Trend",
  trend_magic: "Trend",
  pivot_sr: "Trend",
  auto_trendline: "Trend",
  macd_sr: "Trend",
  vortex: "Trend",
  eff_ratio: "Trend",
  vhf: "Trend",

  // Volatility & bands
  bollinger: "Volatility & Bands",
  keltner: "Volatility & Bands",
  donchian: "Volatility & Bands",
  atr: "Volatility & Bands",
  choppiness: "Volatility & Bands",
  hist_vol: "Volatility & Bands",
  bb_pctb: "Volatility & Bands",
  bb_width: "Volatility & Bands",
  drawdown: "Volatility & Bands",
  squeeze: "Volatility & Bands",

  // Volume
  volume: "Volume",
  obv_macd: "Volume",
  cmf: "Volume",
  chaikin_osc: "Volume",
  mfi: "Volume",
  klinger: "Volume",

  // Statistical
  zscore: "Statistical",
  robust_zscore: "Statistical",
  winsor_zscore: "Statistical",
  percent_rank: "Statistical",
  percentile: "Statistical",
  minmax: "Statistical",
  iqr_pos: "Statistical",
  rank_roc: "Statistical",
  pctl_disp: "Statistical",
  persistence: "Statistical",
  reg_slope: "Trend",
  reg_resid: "Statistical",
  hurst: "Statistical",
  half_life: "Statistical",
  autocorr: "Statistical",
  trend_template: "Trend",
  frac_diff: "Statistical",
  rolling_median: "Statistical",
  mad: "Statistical",
  skew: "Statistical",
  kurtosis: "Statistical",
  entropy: "Statistical",

  // Tom DeMark
  td_sequential: "Tom DeMark",
  td_combo: "Tom DeMark",
  td_tdst: "Tom DeMark",
  td_demarker: "Tom DeMark",
  td_rei: "Tom DeMark",

  // Composite & transforms (operate on other indicators / expressions)
  indicator_cross: "Composite & Transforms",
  converging: "Composite & Transforms",
  rolling_extreme: "Composite & Transforms",
  indicator_trend: "Composite & Transforms",
  arithmetic: "Composite & Transforms",
  event_timing: "Composite & Transforms",
  indicator_response: "Composite & Transforms",
  // Built by CrossTimeframeBuilder / PullbackPresetBuilder, not the category
  // dropdown, but they are ConditionCategories so they must be placed.
  cross_timeframe: "Composite & Transforms",
  mtf_pullback: "Composite & Transforms",
  expression: "Composite & Transforms",
};

/** Sort key for a group name (unknown names sort last). */
export function groupRank(group: string): number {
  const i = (INDICATOR_GROUP_ORDER as readonly string[]).indexOf(group);
  return i === -1 ? INDICATOR_GROUP_ORDER.length : i;
}
