// Ported from stockalert/apps/ui/web/app/alerts/add/_components/types.ts (the Next UI, deleted in P8 Step 5).
/**
 * Form state and condition types for the Add Alert flow.
 * Maps to CreateAlertRequest and backend conditions format.
 */

import { MA_INPUT_SOURCES, MA_SOURCE_OVER_TYPES } from "@/stock-alerts/lib/indicator-library";
import { mtfPullbackExpression } from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import type { SetupRule } from "@/stock-alerts/app/alerts/add/_components/setupRules";

export type ConditionCategory =
  | "price"
  | "moving_average"
  | "rsi"
  | "macd"
  | "bollinger"
  | "volume"
  | "ma_slope_curve"
  | "donchian"
  | "pivot_sr"
  | "ichimoku"
  | "trend_magic"
  | "supertrend"
  | "sar"
  | "obv_macd"
  | "harsi"
  | "harsi_charts"
  | "ma_zscore"
  | "ewo"
  | "roc"
  | "willr"
  | "cci"
  | "atr"
  | "kalman_roc_stoch"
  | "slow_stoch"
  | "auto_trendline"
  | "macd_sr"
  | "kalman"
  | "vwap"
  | "keltner"
  | "trix"
  | "ppo"
  | "ult_osc"
  | "cmf"
  | "chaikin_osc"
  | "vortex"
  | "choppiness"
  | "fisher"
  | "connors_rsi"
  | "adx"
  | "stochastic"
  | "mfi"
  | "cmo"
  | "momentum"
  | "aroon"
  | "zscore"
  | "percent_rank"
  | "percentile"
  | "rolling_median"
  | "mad"
  | "robust_zscore"
  | "skew"
  | "kurtosis"
  | "winsor_zscore"
  | "entropy"
  | "coppock"
  | "elder_ray"
  | "klinger"
  | "hist_vol"
  // Ported from Charts (indicator-set-parity-plan.md step 8)
  | "bb_pctb"
  | "bb_width"
  | "drawdown"
  | "eff_ratio"
  | "vhf"
  | "minmax"
  | "iqr_pos"
  | "rank_roc"
  | "pctl_disp"
  | "persistence"
  | "reg_slope"
  | "reg_resid"
  | "hurst"
  | "half_life"
  | "autocorr"
  | "trend_template"
  | "frac_diff"
  // Charts' Heikin-Ashi and Fibonacci Levels, read as numbers (indicator-gaps-plan.md step 4)
  | "heikin_ashi"
  | "fibonacci"
  // Charts' Change Points (CUSUM), its alarms (indicator-gaps-plan.md step 5)
  | "cusum"
  // Charts' Bases, read as known on each bar (indicator-gaps-plan.md step 5)
  | "bases"
  // Charts' HARSI MTF Deciles, own history (indicator-gaps-plan.md step 5)
  | "harsi_mtf"
  // Charts' Major Levels on each bar (indicator-gaps-plan.md step 5)
  | "major_levels"
  // Charts' Kalman Trend, its noise known at each bar (indicator-gaps-plan.md step 6)
  | "kalman_trend"
  // Charts' Trendlines v2 on each bar (indicator-gaps-plan.md step 6)
  | "trendlines_v2"
  | "squeeze"
  | "indicator_cross"
  | "converging"
  | "rolling_extreme"
  | "indicator_trend"
  | "arithmetic"
  | "event_timing"
  | "indicator_response"
  | "td_demarker"
  | "td_rei"
  | "td_sequential"
  | "td_tdst"
  | "td_combo"
  | "cross_timeframe"
  | "mtf_pullback"
  // A workbook name's valuation series (docs/valuation-alerts-and-lists-plan.md V3): valuation(key='…')
  | "valuation"
  // Carried over from viz (stock-alerts/viz/condition-bridge.ts): params.expression as it is.
  | "expression";

export type PriceConditionType =
  | "price_above"
  | "price_below"
  | "price_equals"
  // Converging (approaching a price level)
  | "approaching_from_below"
  | "approaching_from_above";
export type MAConditionType =
  | "price_above_ma"
  | "price_below_ma"
  | "price_cross_above_ma"
  | "price_cross_below_ma"
  | "price_near_ma"
  | "price_pct_from_ma"
  | "ma_crossover"
  // Converging (price approaching the MA)
  | "converging_up"
  | "converging_down"
  | "converging_any";
export type RSIConditionType = "rsi_oversold" | "rsi_overbought" | "rsi_level";
export type MACDConditionType =
  | "macd_bullish_crossover"
  | "macd_bearish_crossover"
  | "macd_histogram_positive"
  // Converging (line approaching the signal line)
  | "converging_up"
  | "converging_down";
export type BBConditionType =
  | "price_above_upper_band"
  | "price_below_lower_band";
export type VolumeConditionType =
  | "volume_above_average"
  | "volume_spike";

export type MASlopeCurveConditionType =
  | "slope_positive"
  | "slope_negative"
  | "slope_level"
  | "slope_turn_up"
  | "slope_turn_down"
  | "curve_positive"
  | "curve_negative"
  | "bend_up"
  | "bend_down";

export type DonchianConditionType =
  // Channel Lines
  | "donchian_upper_value"
  | "donchian_lower_value"
  | "donchian_basis_value"
  | "donchian_price_vs_upper"
  | "donchian_price_vs_lower"
  | "donchian_price_vs_basis"
  // Channel Breakout
  | "donchian_breakout_upper"
  | "donchian_breakout_lower"
  | "donchian_basis_cross_up"
  | "donchian_basis_cross_down"
  // Channel Position
  | "donchian_position_value"
  | "donchian_position_above"
  | "donchian_position_below"
  | "donchian_position_near_middle"
  // Channel Width
  | "donchian_width_value"
  | "donchian_width_expanding"
  | "donchian_width_contracting";
export type PivotSRConditionType =
  | "pivot_sr_any_signal"
  | "pivot_sr_near_support"
  | "pivot_sr_near_resistance"
  | "pivot_sr_near_any"
  | "pivot_sr_crossover_bullish"
  | "pivot_sr_crossover_bearish"
  | "pivot_sr_any_crossover"
  | "pivot_sr_broke_strong_support"
  | "pivot_sr_broke_strong_resistance";
export type IchimokuConditionType =
  // Price vs Cloud
  | "ichimoku_price_above_cloud"
  | "ichimoku_price_below_cloud"
  | "ichimoku_price_in_cloud"
  | "ichimoku_price_entered_cloud_above"
  | "ichimoku_price_entered_cloud_below"
  | "ichimoku_price_entered_cloud_any"
  | "ichimoku_price_crossed_above_cloud"
  | "ichimoku_price_crossed_below_cloud"
  // Line Crossovers
  | "ichimoku_tk_cross_bull"
  | "ichimoku_tk_cross_bear"
  | "ichimoku_price_cross_above_conversion"
  | "ichimoku_price_cross_below_conversion"
  | "ichimoku_price_cross_above_base"
  | "ichimoku_price_cross_below_base"
  // Cloud Color
  | "ichimoku_cloud_bullish"
  | "ichimoku_cloud_bearish"
  | "ichimoku_cloud_turned_bullish"
  | "ichimoku_cloud_turned_bearish"
  // Individual Lines
  | "ichimoku_price_above_conversion"
  | "ichimoku_price_below_conversion"
  | "ichimoku_price_above_base"
  | "ichimoku_price_below_base"
  | "ichimoku_conversion_above_base"
  | "ichimoku_conversion_below_base"
  // Lagging Span
  | "ichimoku_lagging_above_price"
  | "ichimoku_lagging_below_price"
  | "ichimoku_lagging_crossed_above"
  | "ichimoku_lagging_crossed_below"
  // Converging (Tier B)
  | "tk_cross_up_expected"
  | "tk_cross_down_expected"
  | "approaching_kijun_from_below"
  | "approaching_kijun_from_above";
export type TrendMagicConditionType =
  // Trend Direction
  | "tm_bullish"
  | "tm_bearish"
  // Price vs Trend Magic
  | "tm_price_above"
  | "tm_price_below"
  | "tm_price_crossed"
  // Trend Crossover
  | "tm_buy_signal"
  | "tm_sell_signal"
  | "tm_any_cross";
export type SupertrendConditionType =
  // Trend Direction
  | "st_uptrend"
  | "st_downtrend"
  // Price vs SuperTrend
  | "st_price_above"
  | "st_price_below"
  // Trend Change
  | "st_changed_uptrend"
  | "st_changed_downtrend"
  | "st_any_change"
  // Converging (Tier B): price approaching the active line
  | "flip_up_expected"
  | "flip_down_expected";
export type SARConditionType =
  | "sar_value"
  | "sar_price_above"
  | "sar_price_below"
  | "sar_cross_above"
  | "sar_cross_below"
  // Converging (Tier B): price approaching the SAR
  | "flip_up_expected"
  | "flip_down_expected";
export type OBVMACDConditionType =
  // Value
  | "obv_macd_value"
  | "obv_macd_positive"
  | "obv_macd_negative"
  // Signal Direction
  | "obv_macd_signal_bullish"
  | "obv_macd_signal_bearish";
export type HARSIConditionType =
  // HARSI Value (the HA-RSI candle close)
  | "harsi_value"
  | "harsi_bullish"
  | "harsi_bearish"
  // HARSI Flip
  | "harsi_flip_buy"
  | "harsi_flip_sell"
  | "harsi_flip_any"
  // MA of HARSI (signal line over the HA-RSI candles)
  | "harsi_ma_compare"
  | "harsi_above_ma"
  | "harsi_below_ma"
  // Built-in RSI line (centered at zero: +20 ≈ RSI 70, -20 ≈ RSI 30)
  | "harsi_rsi_level";
export type MAZScoreConditionType =
  | "ma_zscore_compare"
  | "ma_zscore_value";
export type EWOConditionType =
  // Levels
  | "ewo_above_zero"
  | "ewo_below_zero"
  | "ewo_cross_above_zero"
  | "ewo_cross_below_zero"
  // Value
  | "ewo_compare"
  | "ewo_value";
export type ROCConditionType =
  // Levels
  | "roc_above_zero"
  | "roc_below_zero"
  | "roc_cross_above_zero"
  | "roc_cross_below_zero"
  // Value
  | "roc_compare"
  | "roc_value";
export type WillRConditionType = "willr_oversold" | "willr_overbought";
export type CCIConditionType =
  | "cci_compare"
  | "cci_value";
export type ATRConditionType =
  | "atr_compare"
  | "atr_value";
export type SlowStochConditionType =
  // K line levels
  | "slow_stoch_k_oversold"
  | "slow_stoch_k_overbought"
  // D line levels
  | "slow_stoch_d_oversold"
  | "slow_stoch_d_overbought"
  // K/D crossovers
  | "slow_stoch_k_cross_above_d"
  | "slow_stoch_k_cross_below_d"
  // K line level crosses
  | "slow_stoch_k_cross_above_oversold"
  | "slow_stoch_k_cross_below_oversold"
  | "slow_stoch_k_cross_above_overbought"
  | "slow_stoch_k_cross_below_overbought"
  // D line level crosses
  | "slow_stoch_d_cross_above_oversold"
  | "slow_stoch_d_cross_below_oversold"
  | "slow_stoch_d_cross_above_overbought"
  | "slow_stoch_d_cross_below_overbought"
  // Custom comparisons
  | "slow_stoch_k_compare"
  | "slow_stoch_d_compare";

export type KalmanROCConditionType =
  // Direction
  | "krs_uptrend"
  | "krs_downtrend"
  // Crossovers
  | "krs_cross_bullish"
  | "krs_cross_bearish"
  | "krs_cross_any"
  // Levels
  | "krs_above_60"
  | "krs_below_10"
  | "krs_above_50"
  | "krs_below_50"
  | "krs_between_10_60"
  // Value
  | "krs_value";

export type AutoTrendlineConditionType =
  // Breaks (directional cross of a trendline)
  | "break_resistance"
  | "break_support"
  // Crosses (either direction)
  | "cross_resistance"
  | "cross_support"
  | "cross_any"
  // Price vs line
  | "above_resistance"
  | "below_support"
  // Line redraw pulses
  | "resistance_changed"
  | "support_changed"
  | "new_trendline";

export type MacdSrConditionType =
  // Level breaks (the script deletes the level on these bars)
  | "break_support"
  | "break_resistance"
  // Level creation (MACD line / signal cross)
  | "new_support"
  | "new_resistance"
  | "new_level"
  // Proximity to the nearest live level
  | "near_support"
  | "near_resistance"
  // Level book depth
  | "has_support"
  | "has_resistance"
  // Converging (docs/CONVERGING_SIGNALS_PLAN.md)
  | "flip_to_blue_expected"
  | "flip_to_orange_expected"
  | "approaching_support"
  | "approaching_resistance";

/** Generic "Converging" category: any A approaching any B. */
export type ConvergingConditionType =
  | "converging_up"
  | "converging_down"
  | "converging_any"
  | "approaching_up"
  | "approaching_down"
  | "approaching_any";

export type KalmanConditionType =
  | "price_above_kalman"
  | "price_below_kalman"
  | "price_cross_above_kalman"
  | "price_cross_below_kalman";

export type VwapConditionType =
  | "price_above_vwap"
  | "price_below_vwap"
  | "price_cross_above_vwap"
  | "price_cross_below_vwap";

export type KeltnerConditionType =
  | "price_above_upper"
  | "price_below_lower"
  | "breakout_upper"
  | "breakout_lower"
  | "inside_channel";

export type TrixConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "trix_level";

export type PpoConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "ppo_level";

export type UltOscConditionType =
  | "overbought"
  | "oversold"
  | "ult_level";

export type CmfConditionType =
  | "positive_flow"
  | "negative_flow"
  | "cross_above_zero"
  | "cross_below_zero"
  | "cmf_level";

export type ChaikinOscConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero";

export type VortexConditionType =
  | "bullish_cross"
  | "bearish_cross"
  | "plus_above_minus"
  | "minus_above_plus";

export type ChoppinessConditionType =
  | "trending"
  | "choppy"
  | "chop_level";

export type FisherConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "cross_above_trigger"
  | "cross_below_trigger"
  | "fisher_level"
  // Converging (Tier B)
  | "cross_above_trigger_expected"
  | "cross_below_trigger_expected";

export type ConnorsRsiConditionType =
  | "overbought"
  | "oversold"
  | "connors_level";

export type ADXConditionType =
  | "strong_trend"
  | "weak_trend"
  | "adx_level"
  | "di_bullish_cross"
  | "di_bearish_cross"
  | "plus_above_minus";

export type StochasticConditionType =
  | "overbought"
  | "oversold"
  | "k_cross_above_d"
  | "k_cross_below_d"
  | "k_level";

export type MFIConditionType =
  | "overbought"
  | "oversold"
  | "mfi_level"
  | "cross_above_level"
  | "cross_below_level";

export type CMOConditionType =
  | "overbought"
  | "oversold"
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "cmo_level";

export type MomentumConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "mom_level";

export type AroonConditionType =
  | "above_zero"
  | "below_zero"
  | "cross_above_zero"
  | "cross_below_zero"
  | "strong_up"
  | "strong_down"
  | "aroon_level";

export type PercentRankConditionType =
  | "pr_overbought"
  | "pr_oversold"
  | "pr_level"
  | "pr_cross_above_level"
  | "pr_cross_below_level"
  | "pr_value";

export type PercentileConditionType =
  | "pctl_price_above_upper"
  | "pctl_price_below_lower"
  | "pctl_price_cross_above_upper"
  | "pctl_price_cross_below_lower"
  | "pctl_value";

export type ConditionParams = {
  // Cross-timeframe comparison (Feature A): left/right operands each on their
  // own timeframe, e.g. Close[-1] > sma(50)_weekly[-1].
  ctfLeftIndicator?: string; // "Close" | "RSI" | "SMA" | ...
  ctfLeftPeriod?: number;
  ctfLeftTimeframe?: string; // "primary" | "daily" | "weekly" | "monthly" | "hourly"
  ctfRightIndicator?: string;
  ctfRightPeriod?: number;
  ctfRightTimeframe?: string;
  ctfOperator?: string;
  // Price
  priceValue?: number;
  priceValue2?: number; // upper bound for price_between
  // MA (moving_average: SMA etc.; ma_slope_curve: HMA, EMA, SMA, WMA, RMA)
  maType?: string;
  maPeriod?: number;
  maTolerancePct?: number; // ± tolerance band for price_near_ma
  // price_pct_from_ma: signed % from the MA (below is negative)
  maPctOperator?: string;
  maPctLevel?: number;
  maPctLevel2?: number;
  fastPeriod?: number;
  slowPeriod?: number;
  // RSI
  rsiPeriod?: number;
  rsiLevel?: number;
  rsiLevel2?: number; // upper bound when rsiLevelOperator is "between"
  rsiLevelOperator?: string; // ">", "<", ">=", "<=", "between" for rsi_level
  oversoldLevel?: number;
  overboughtLevel?: number;
  // MACD
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  // Bollinger
  bbPeriod?: number;
  bbStd?: number;
  // Volume
  volumeMultiplier?: number;
  volumeFraction?: number;
  // MA Slope + Curvature
  maSlopeMaType?: string; // SMA, EMA, WMA, HMA, DEMA, TEMA, RMA
  maSlopePeriod?: number;
  maSlopeLookback?: number;
  maSlopeMeasure?: string; // diff, regress, kalman
  maSlopeNormalization?: string; // ma, atr
  maSlopeThresholdMode?: string; // mad, tstat
  maSlopeThresholdK?: number;
  maSlopeTCrit?: number; // shown only when thresholdMode === 'tstat'
  maSlopeConfirmBars?: number;
  maSlopeMinBarsBetween?: number;
  maSlopeDetectCurvature?: boolean;
  maSlopeTrendFilter?: string; // off, counter, with
  maSlopeLevel?: number; // slope_level compare / lower bound
  maSlopeLevel2?: number; // slope_level upper bound (between)
  maSlopeOperator?: string; // ">", "<", ">=", "<=", "between" for slope_level
  // Trend Magic
  tmCciPeriod?: number;
  tmAtrMult?: number;
  tmAtrPeriod?: number;
  // Donchian
  donchianLength?: number;
  donchianOffset?: number;
  // Ichimoku
  ichConversion?: number;
  ichBase?: number;
  ichSpanB?: number;
  ichDisplacement?: number;
  // Pivot S/R
  pivotLeftBars?: number;
  pivotRightBars?: number;
  pivotProximity?: number;
  pivotBuffer?: number;
  // Supertrend
  supertrendPeriod?: number;
  supertrendMultiplier?: number;
  supertrendUseHl2?: boolean;
  supertrendUseAtr?: boolean;
  // OBV MACD
  obvWindowLen?: number;
  obvVLen?: number;
  obvLen?: number;
  obvMaType?: string;
  obvMaLen?: number;
  obvSlowLen?: number;
  obvSlopeLen?: number;
  obvP?: number;
  // SAR
  sarAcceleration?: number;
  sarMaxAcceleration?: number;
  // HARSI
  harsiPeriod?: number;
  harsiSmoothing?: number;
  // MA of HARSI
  harsiMaType?: string;
  harsiMaPeriod?: number;
  harsiMaOperator?: string; // ">", "<", ">=", "<=", "between" for harsi_ma_compare
  harsiMaValue?: number;
  harsiMaValue2?: number; // upper bound when harsiMaOperator is "between"
  // HARSI built-in RSI line (centered at zero)
  harsiRsiOperator?: string; // ">", "<", ">=", "<=", "between" for harsi_rsi_level
  harsiRsiLevel?: number;
  harsiRsiLevel2?: number; // upper bound when harsiRsiOperator is "between"
  // HARSI (Charts version): the RSI of the Heikin-Ashi close, on Charts' ±80 scale
  harsiChartsPeriod?: number;
  harsiChartsSmoothing?: number; // candle smoothing, 1 = off
  harsiChartsOperator?: string; // ">", "<", ">=", "<=", "between"
  harsiChartsLevel?: number;
  harsiChartsLevel2?: number;
  // "expression" category: a condition carried over from viz, and its name there
  expression?: string;
  expressionLabel?: string;
  // MA Z-Score
  maZScoreThreshold?: number;
  maZScoreThreshold2?: number; // upper bound when maZScoreOperator is "between"
  maZScoreMaLength?: number;
  maZScoreMaType?: string;
  maZScoreMeanWindow?: number;
  maZScoreStdWindow?: number;
  maZScorePriceCol?: string;
  maZScoreUsePercent?: boolean;
  maZScoreOperator?: string;
  // EWO
  ewoSma1Length?: number;
  ewoSma2Length?: number;
  ewoSource?: string;
  ewoUsePercent?: boolean;
  ewoOperator?: string;
  ewoValue?: number;
  ewoValue2?: number; // upper bound when ewoOperator is "between"
  // ROC / Williams %R / CCI / ATR
  rocPeriod?: number;
  rocLevel?: number;
  rocLevel2?: number; // upper bound when rocOperator is "between"
  rocOperator?: string;
  willrPeriod?: number;
  cciPeriod?: number;
  cciOperator?: string;
  cciLevel?: number;
  cciLevel2?: number; // upper bound when cciOperator is "between"
  atrPeriod?: number;
  atrValue?: number;
  atrValue2?: number; // upper bound when atrOperator is "between"
  atrOperator?: string;
  // Slow Stochastic
  slowStochSmoothK?: number;
  slowStochSmoothD?: number;
  slowStochOperator?: string;
  slowStochLevel?: number;
  slowStochOversoldLevel?: number;
  slowStochOverboughtLevel?: number;
  // Kalman ROC Stoch
  krsMaType?: string;
  krsSmoothLen?: number;
  krsLsmaOff?: number;
  krsKalSrc?: string;
  krsSharp?: number;
  krsKPeriod?: number;
  krsRocLen?: number;
  krsStochLen?: number;
  krsSmoothK?: number;
  krsSmoothD?: number;
  // Z-Score transformation (Task 5)
  useZScore?: boolean;
  zScoreLookback?: number;
  // Wrap mode: "standard" = zscore (mean/σ), "robust" = robust_zscore (median/MAD).
  zScoreMode?: "standard" | "robust";
  // Standalone Z-Score indicator category (picks an inner source via
  // maInputSource + zScoreLookback, then compares the z-score to a level).
  zsOperator?: string;
  zsLevel?: number;
  zsLevel2?: number; // upper bound when zsOperator is "between"
  // MA input source (Task 7). See MA_INPUT_SOURCES in lib/indicator-library.ts
  // for the full list of valid values and their parameter sub-fields.
  maInputSource?: string;
  maInputRsiPeriod?: number;
  maInputEwoSma1?: number;
  maInputEwoSma2?: number;
  maInputMacdFast?: number;
  maInputMacdSlow?: number;
  maInputMacdSignal?: number;
  maInputCciPeriod?: number;
  maInputWillrPeriod?: number;
  maInputRocPeriod?: number;
  maInputAtrPeriod?: number;
  maInputStochK?: number;
  // FRAMA params (Task 8)
  framaFc?: number;
  framaSc?: number;
  // KAMA params (Task 8)
  kamaFastEnd?: number;
  kamaSlowEnd?: number;
  // Auto Trendline
  autoTrendlineLength?: number;
  // MACD Support & Resistance
  macdSrFast?: number;
  macdSrSlow?: number;
  macdSrSignal?: number;
  macdSrLookback?: number;
  macdSrMaType?: string; // "EMA" | "SMA" — oscillator MA
  macdSrSignalMaType?: string; // "EMA" | "SMA" — signal-line MA
  macdSrDistPct?: number; // near_* : max % distance from close to the level
  macdSrMinLevels?: number; // has_* : minimum live levels
  // Kalman MA
  kalmanSharp?: number;
  kalmanKPeriod?: number;
  // VWAP
  vwapPeriod?: number;
  // Keltner Channel
  keltnerPeriod?: number;
  keltnerMult?: number;
  keltnerAtrPeriod?: number;
  // TRIX
  trixPeriod?: number;
  trixOperator?: string;
  trixLevel?: number;
  trixLevel2?: number; // upper bound when trixOperator is "between"
  // PPO
  ppoFast?: number;
  ppoSlow?: number;
  ppoOperator?: string;
  ppoLevel?: number;
  ppoLevel2?: number; // upper bound when ppoOperator is "between"
  // Ultimate Oscillator
  ultP1?: number;
  ultP2?: number;
  ultP3?: number;
  ultOperator?: string;
  ultLevel?: number;
  ultLevel2?: number; // upper bound when ultOperator is "between"
  // Chaikin Money Flow
  cmfPeriod?: number;
  cmfOperator?: string;
  cmfLevel?: number;
  cmfLevel2?: number; // upper bound when cmfOperator is "between"
  // Chaikin Oscillator
  chaikinFast?: number;
  chaikinSlow?: number;
  // Vortex
  vortexPeriod?: number;
  // Choppiness Index
  choppinessPeriod?: number;
  chopOperator?: string;
  chopLevel?: number;
  chopLevel2?: number; // upper bound when chopOperator is "between"
  // Fisher Transform
  fisherPeriod?: number;
  fisherOperator?: string;
  fisherLevel?: number;
  fisherLevel2?: number; // upper bound when fisherOperator is "between"
  // Connors RSI
  connorsRsiP?: number;
  connorsStreakP?: number;
  connorsRankP?: number;
  connorsOperator?: string;
  connorsLevel?: number;
  connorsLevel2?: number; // upper bound when connorsOperator is "between"
  // ADX / Directional Movement
  adxPeriod?: number;
  adxLevel?: number;
  adxLevel2?: number; // upper bound when adxOperator is "between"
  adxOperator?: string;
  // Stochastic (%K / %D)
  stochFastK?: number;
  stochSlowK?: number;
  stochSlowD?: number;
  stochLevel?: number;
  stochLevel2?: number; // upper bound when stochOperator is "between"
  stochOperator?: string;
  // Money Flow Index
  mfiPeriod?: number;
  mfiLevel?: number;
  mfiLevel2?: number; // upper bound when mfiOperator is "between"
  mfiOperator?: string;
  // Chande Momentum Oscillator
  cmoPeriod?: number;
  cmoLevel?: number;
  cmoLevel2?: number; // upper bound when cmoOperator is "between"
  cmoOperator?: string;
  // Momentum
  momPeriod?: number;
  momLevel?: number;
  momLevel2?: number; // upper bound when momOperator is "between"
  momOperator?: string;
  // Aroon Oscillator
  aroonPeriod?: number;
  aroonLevel?: number;
  aroonLevel2?: number; // upper bound when aroonOperator is "between"
  aroonOperator?: string;
  // Percent Rank (percent_rank). Rank source is chosen via maInputSource.
  prLookback?: number;
  prLevel?: number;
  prLevel2?: number; // upper bound when prOperator is "between"
  prOperator?: string;
  // Percentile Bands (percentile). Compare source is chosen via maInputSource.
  pctlLookback?: number;
  pctlPercentile?: number; // target percentile 0..100
  pctlMethod?: string; // "linear" | "nearest"
  // Robust location/dispersion + distribution shape (rolling_stats.go).
  // Source is chosen via maInputSource for all of these.
  rmedLookback?: number; // rolling_median window
  madLookback?: number; // MAD window
  madOperator?: string;
  madLevel?: number;
  madLevel2?: number; // upper bound when madOperator is "between"
  rzLookback?: number; // robust_zscore lookback
  rzOperator?: string;
  rzLevel?: number;
  rzLevel2?: number; // upper bound when rzOperator is "between"
  skewLookback?: number;
  skewOperator?: string;
  skewLevel?: number;
  skewLevel2?: number; // upper bound when skewOperator is "between"
  kurtLookback?: number;
  kurtOperator?: string;
  kurtLevel?: number; // excess kurtosis threshold (0 = normal)
  kurtLevel2?: number; // upper bound when kurtOperator is "between"
  wzLookback?: number; // winsor_zscore lookback
  wzLimit?: number; // winsor clip fraction per tail, default 0.05
  wzOperator?: string;
  wzLevel?: number;
  wzLevel2?: number; // upper bound when wzOperator is "between"
  entLookback?: number; // entropy window
  entBins?: number; // entropy histogram bins, default 8
  entOperator?: string;
  entLevel?: number; // normalized entropy 0..1
  entLevel2?: number; // upper bound when entOperator is "between"
  // Coppock Curve
  coppockWma?: number;
  coppockRoc1?: number;
  coppockRoc2?: number;
  // Elder Ray
  elderPeriod?: number;
  // Klinger Volume Oscillator
  klingerFast?: number;
  klingerSlow?: number;
  klingerSignal?: number;
  // Tom DeMark — DeMarker
  demarkerPeriod?: number;
  demarkerOverbought?: number;
  demarkerOversold?: number;
  // Tom DeMark — REI
  reiPeriod?: number;
  reiOverbought?: number;
  reiOversold?: number;
  reiFilter?: string; // "demark" (td_rei's default) | "off" (every bar counts, as Charts' TD REI by default)
  // Tom DeMark — Sequential
  seqSetupCount?: number;
  seqCountdownCount?: number;
  seqDeferral?: string; // the standard countdown's 13th: "bar8" (DeMark, td_countdown's default) | "off"
  // TDST levels from the setup bars': "bar" (own high / low, the default) | "true_range" (prior close counts)
  tdstHL?: string;
  // Tom DeMark — Combo
  comboCount?: number;
  // Historical Volatility
  hvPeriod?: number;
  hvAnnual?: number;
  hvOperator?: string;
  hvLevel?: number;
  hvLevel2?: number; // upper bound when hvOperator is "between"
  // Bollinger %B and bandwidth (Charts' sample-σ bands)
  pctbPeriod?: number;
  pctbStd?: number;
  pctbOperator?: string;
  pctbLevel?: number;
  pctbLevel2?: number;
  bbwPeriod?: number;
  bbwStd?: number;
  bbwOperator?: string;
  bbwLevel?: number;
  bbwLevel2?: number;
  // Drawdown from the window's high
  ddWindow?: number;
  ddOperator?: string;
  ddLevel?: number;
  ddLevel2?: number;
  // Efficiency ratio
  erPeriod?: number;
  erOperator?: string;
  erLevel?: number;
  erLevel2?: number;
  // Vertical Horizontal Filter
  vhfPeriod?: number;
  vhfOperator?: string;
  vhfLevel?: number;
  vhfLevel2?: number;
  // Min-max normalize
  mmWindow?: number;
  mmOperator?: string;
  mmLevel?: number;
  mmLevel2?: number;
  // IQR position
  iqrWindow?: number;
  iqrOperator?: string;
  iqrLevel?: number;
  iqrLevel2?: number;
  // Rank rate of change
  rrWindow?: number;
  rrLookback?: number;
  rrOperator?: string;
  rrLevel?: number;
  rrLevel2?: number;
  // Percentile dispersion
  pdWindow?: number;
  pdUpper?: number;
  pdLower?: number;
  pdOperator?: string;
  pdLevel?: number;
  pdLevel2?: number;
  // Band persistence
  psWindow?: number;
  psPct?: number;
  psOperator?: string;
  psLevel?: number;
  psLevel2?: number;
  // Regression slope (+ R²)
  rslWindow?: number;
  rslOperator?: string;
  rslLevel?: number;
  rslLevel2?: number;
  // Regression residual
  resWindow?: number;
  resOperator?: string;
  resLevel?: number;
  resLevel2?: number;
  // Hurst exponent
  hurstWindow?: number;
  hurstOperator?: string;
  hurstLevel?: number;
  hurstLevel2?: number;
  // AR(1) half-life
  hlfWindow?: number;
  hlfOperator?: string;
  hlfLevel?: number;
  hlfLevel2?: number;
  // Autocorrelation
  acSource?: string;
  acLag?: number;
  acWindow?: number;
  acRsiPeriod?: number;
  acOperator?: string;
  acLevel?: number;
  acLevel2?: number;
  // Trend Template (its 7 price criteria)
  ttFrame?: string;
  ttAboveLow?: number;
  ttWithinHigh?: number;
  ttSlopeMonths?: number;
  ttOperator?: string;
  ttLevel?: number;
  ttLevel2?: number;
  // Fractional difference
  fdD?: number;
  fdBars?: number;
  fdOperator?: string;
  fdLevel?: number;
  fdLevel2?: number;
  // Heikin-Ashi (Charts' candles, from the close alone)
  haSmooth?: string; // "none" (the default) | "sma" | "ema" | "wma": Charts' Smooth
  haPeriod?: number; // its Period (10)
  haStreak?: number; // candles of one colour in a row
  // Fibonacci swing (the highest high and lowest low of the lookback)
  fibLookback?: number;
  fibOperator?: string;
  fibLevel?: number;
  fibLevel2?: number;
  fibRatio?: string; // the level nearest the close: "0", "0.236", … "2.618" (FIB_RATIOS)
  // CUSUM change points (Charts' Drift k, Threshold h, Baseline HL)
  cusumK?: number;
  cusumH?: number;
  cusumBase?: number;
  // Bases (Charts' shortest base for the alert's bar size, Max height % of normal range, Max height % of price)
  baseMinBars?: number;
  baseTightness?: number;
  baseMaxHeight?: number;
  baseLength?: number; // bars a base has run, at least
  basePct?: number; // the close within this % of an edge
  // HARSI MTF's own-history decile (1 to 10): its RSI length, Min history, the daily or last completed week's RSI
  harsiDecPeriod?: number;
  harsiDecMinHistory?: number;
  harsiDecFrame?: string; // "daily" | "weekly"
  harsiDecLevel?: number;
  // Major Levels: a level's turns at least, years of turns, a turn's size in ATRs (0 = the bar size's usual)
  majorMinTurns?: number;
  majorYears?: number;
  majorSwingAtr?: number;
  majorPct?: number; // the close within this % of the level
  majorRatio?: number; // room up at least this many times room down
  // Charts' Kalman Trend: its window, its bands' σ multiple, and how far from the trend (%)
  ktWindow?: number;
  ktBand?: number;
  ktPct?: number;
  // Charts' Trendlines v2: its pivot period, pivots per side, and how near the line (%)
  tl2Period?: number;
  tl2Pivots?: number;
  tl2Pct?: number;
  // Valuation (valuation-alerts-and-lists-plan.md V3): the series' engine key (shared/valuationKeys.ts), the value it is
  // compared with, its own average's bars, its own history (in years, and in the timeframe's bars), the z-score and
  // percentile levels, and the % change's bars and level.
  valKey?: string;
  valLabel?: string; // viz's name for the series ("P/FFO (FY1)"), for the alert's name only
  valValue?: number;
  valAvgBars?: number;
  valYears?: number;
  valLookback?: number;
  valZ?: number;
  valPctile?: number;
  valChangeBars?: number;
  valChangePct?: number;
  // TTM Squeeze
  sqBbLength?: number;
  sqBbMult?: number;
  sqKcLength?: number;
  sqKcMult?: number;
  // Indicator Crossover (generic)
  crossLeftInd?: string;
  crossLeftPeriod?: number;
  crossRightMode?: string; // "indicator" | "value"
  crossRightInd?: string;
  crossRightPeriod?: number;
  crossRightValue?: number;
  // Converging (generic A vs B)
  convLeftInd?: string;
  convLeftPeriod?: number;
  convRightMode?: string; // "indicator" | "value"
  convRightInd?: string;
  convRightPeriod?: number;
  convRightValue?: number;
  // Converging — shared by every family's converging_* / approaching_* signals
  convWindow?: number; // bars the closure rate is measured over; on distance signals, bars since the last cross (default 3)
  convWithinBars?: number; // projected bars-to-cross must be <= this (default 5)
  convMaxGapPct?: number; // optional: |gap_pct| must also be <= this (price-scale pairs)
  convMaxRelGap?: number; // distance signals: gap as a multiple of the pair's usual gap must be <= this (default 0.2)
  // Rolling High / Low
  reInd?: string;
  rePeriod?: number;
  reLookback?: number;
  // Indicator Trend (rising/falling/slope/change)
  itInd?: string;
  itPeriod?: number;
  itLength?: number;
  itOperator?: string;
  itLevel?: number;
  itLevel2?: number; // upper bound when itOperator is "between"
  // Indicator Arithmetic (spread / ratio)
  arithLeftInd?: string;
  arithLeftPeriod?: number;
  arithOp?: string; // "+" | "-" | "*" | "/"
  arithRightMode?: string; // "indicator" | "value"
  arithRightInd?: string;
  arithRightPeriod?: number;
  arithRightValue?: number;
  arithCmpOperator?: string;
  arithLevel?: number;
  arithLevel2?: number; // upper bound when arithCmpOperator is "between"
  // Indicator Response (price response vs the stock's own history)
  irInd?: string;
  irPeriod?: number;
  irHistory?: number; // bars of history to search for analog legs
  irReversal?: number; // zigzag reversal in indicator units; 0 = auto (1 std dev)
  irOperator?: string;
  irLevel?: number;
  irLevel2?: number; // upper bound when irOperator is "between"
  // Event Timing (bars since / streak)
  etLeftInd?: string;
  etLeftPeriod?: number;
  etRightMode?: string; // "indicator" | "value"
  etRightInd?: string;
  etRightPeriod?: number;
  etRightValue?: number;
  etTrendLength?: number; // consecutive-bar length for streak_*
  etOperator?: string;
  etCount?: number;
  etCount2?: number; // upper bound when etOperator is "between"
  // Pullback in trend preset (pullbackPreset.ts): one leg per entry
  mtfHigherTimeframe?: "weekly" | "daily"; // suffix of the trend legs
  mtfDirection?: "long" | "short";
  mtfLevel?: number; // pullback threshold (RSI / %K level, % off the extreme)
  mtfRule?: SetupRule; // a user-defined row (type "custom_rule", setupRules.ts)
  mtfRole?: "trend" | "trigger"; // which list a custom row came from
};

export interface ConditionEntry {
  id: string;
  category: ConditionCategory;
  type: string;
  params: ConditionParams;
}

/**
 * Serialize a condition entry to the backend condition string format
 * (e.g. "price_above: 150", "rsi(14)[-1] < 30").
 */
/**
 * Build the inner expression for MA input source (Task 7).
 * Returns empty string for standard price columns (Close, Open, etc.).
 */
/**
 * The source reference expression (column name or indicator call) an MA is
 * computed over, e.g. "High" or "rsi(14)". Used both as the MA's `input=`
 * argument and as the comparison operand ("source vs its own MA").
 */
function maSourceRef(source: string, params: ConditionParams): string {
  const src = MA_INPUT_SOURCES.find((s) => s.value === source);
  return src ? src.ref(params as unknown as Record<string, number | undefined>) : source;
}

/** Set form of MA_SOURCE_OVER_TYPES for O(1) membership checks in the serializer. */
const MA_SOURCE_OVER_TYPE_SET = new Set<string>(MA_SOURCE_OVER_TYPES);

/**
 * The `, input=<source>` argument fragment to append to an outer indicator's
 * call when a non-Close source is selected (empty for Close). Used by the RSI /
 * ROC "outer wrapper" categories, e.g. rsi(14) → rsi(14, input=obv()).
 */
function sourceInputArg(params: ConditionParams): string {
  const src = params.maInputSource ?? "Close";
  return src !== "Close" ? `, input=${maSourceRef(src, params)}` : "";
}

/** Indicators selectable per side of a cross-timeframe comparison. */
export const CROSS_TF_INDICATORS = [
  "Close", "Open", "High", "Low", "Volume", "RSI", "SMA", "EMA", "WMA", "HMA", "ROC", "ATR",
] as const;

/** Timeframe choices for a cross-timeframe operand ("primary" = no suffix). */
export const CROSS_TF_TIMEFRAMES = [
  { value: "primary", label: "Primary (alert timeframe)" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "hourly", label: "Hourly" },
] as const;

/** Which cross-timeframe indicators take a period parameter. */
export function crossTfNeedsPeriod(indicator: string): boolean {
  return ["RSI", "SMA", "EMA", "WMA", "HMA", "ROC", "ATR"].includes(indicator);
}

/**
 * A cross-timeframe operand: an indicator/column call with an optional `_<tf>`
 * suffix ("primary" adds no suffix). e.g. ("SMA", 50, "weekly") → sma(50)_weekly.
 */
function buildTfOperand(
  indicator: string,
  period: number | undefined,
  timeframe?: string
): string {
  let base: string;
  switch (indicator) {
    case "RSI": base = `rsi(${period ?? 14})`; break;
    case "SMA": base = `sma(${period ?? 50})`; break;
    case "EMA": base = `ema(${period ?? 50})`; break;
    case "WMA": base = `wma(${period ?? 50})`; break;
    case "HMA": base = `hma(${period ?? 50})`; break;
    case "ROC": base = `roc(${period ?? 10})`; break;
    case "ATR": base = `atr(${period ?? 14})`; break;
    default: base = indicator; // Close / Open / High / Low / Volume
  }
  const suffix = timeframe && timeframe !== "primary" ? `_${timeframe}` : "";
  return base + suffix;
}

/**
 * Indicators/columns selectable as an operand in the generic transform
 * categories (crossover, rolling high/low, indicator trend, arithmetic, event
 * timing). Kept to single-period indicators + price columns + OBV/VWAP so the
 * operand builder never needs multi-arg params.
 */
export const TRANSFORM_INDICATORS = [
  "Close", "Open", "High", "Low", "Volume",
  "RSI", "SMA", "EMA", "WMA", "HMA", "ROC", "ATR", "OBV", "CCI", "VWAP", "MFI", "ADX",
  "HARSI RSI", "HARSI", "Stoch %K", "Williams %R", "CMO",
] as const;

/** Whether a transform operand takes a period parameter (columns / OBV do not). */
export function transformNeedsPeriod(indicator: string): boolean {
  return !["Close", "Open", "High", "Low", "Volume", "OBV"].includes(indicator);
}

/**
 * Build a bare operand expression (no `[-k]` specifier) for a transform operand,
 * e.g. ("RSI", 14) → "rsi(14)", ("Close") → "Close", ("OBV") → "obv()". The
 * transforms (crossover/highest/…) take these as nested indicator arguments.
 */
// ── Converging family ───────────────────────────────────────────────────────

/** A pair (A approaching B) plus which side A must be on. */
export interface ConvergePair {
  a: string;
  b: string;
  /** "below": gap < 0 (A under B, bullish cross coming); "above": gap > 0; "any": no side clause. */
  side: "below" | "above" | "any";
  /** Both operands are on the price scale, so a % max-gap clause makes sense. */
  pct: boolean;
  /**
   * Measure distance (relative_gap) instead of projecting the cross
   * (bars_to_cross). Holdout backtest: distance wins everywhere except standard
   * MACD and Tenkan/Kijun (docs/CONVERGING_SIGNALS_PLAN.md §8e).
   */
  relative?: boolean;
}

const PRICE_SCALE_OPERANDS = new Set(["Close", "Open", "High", "Low", "SMA", "EMA", "WMA", "HMA", "VWAP"]);

/** Registry name for an MA type (mirror of expr/catalog.go maIndicator; KAMA/FRAMA need special forms → EMA). */
function maRegistryName(maType: string): string {
  const t = (maType || "SMA").toUpperCase();
  if (t === "SMMA") return "rma";
  if (t === "KAMA" || t === "FRAMA") return "ema";
  return t.toLowerCase();
}

/**
 * The (A, B) pair a converging signal measures, or null when the entry is not
 * a converging signal. One row per family that has a preset; the generic
 * "converging" category builds its pair from the operand pickers.
 */
export function convergePair(category: ConditionCategory, type: string, params: ConditionParams): ConvergePair | null {
  switch (category) {
    case "converging": {
      const [mode, dir] = type.split("_");
      if ((mode !== "converging" && mode !== "approaching") || !["up", "down", "any"].includes(dir)) return null;
      const leftInd = params.convLeftInd ?? "Close";
      const a = buildTransformOperand(leftInd, params.convLeftPeriod);
      const valueMode = (params.convRightMode ?? "indicator") === "value";
      const rightInd = params.convRightInd ?? "SMA";
      const b = valueMode ? `${params.convRightValue ?? 0}` : buildTransformOperand(rightInd, params.convRightPeriod);
      const pct = PRICE_SCALE_OPERANDS.has(leftInd) && (valueMode || PRICE_SCALE_OPERANDS.has(rightInd));
      return { a, b, side: dir === "up" ? "below" : dir === "down" ? "above" : "any", pct, relative: mode === "approaching" };
    }
    case "moving_average": {
      if (type !== "converging_up" && type !== "converging_down" && type !== "converging_any") return null;
      const b = `${maRegistryName(params.maType ?? "SMA")}(${params.maPeriod ?? 200})`;
      return { a: "Close", b, side: type === "converging_up" ? "below" : type === "converging_down" ? "above" : "any", pct: true, relative: true };
    }
    case "macd": {
      if (type !== "converging_up" && type !== "converging_down") return null;
      return { a: "macd_line(12, 26, 9)", b: "macd_signal(12, 26, 9)", side: type === "converging_up" ? "below" : "above", pct: false };
    }
    case "macd_sr": {
      const fast = params.macdSrFast ?? 12;
      const slow = params.macdSrSlow ?? 26;
      const signal = params.macdSrSignal ?? 9;
      const lookback = params.macdSrLookback ?? 6;
      const maType = (params.macdSrMaType ?? "EMA").toUpperCase();
      const sigMaType = (params.macdSrSignalMaType ?? "EMA").toUpperCase();
      const args =
        `fast=${fast}, slow=${slow}, signal=${signal}, lookback=${lookback}` +
        (maType === "SMA" ? ", ma_type='SMA'" : "") +
        (sigMaType === "SMA" ? ", signal_ma_type='SMA'" : "");
      switch (type) {
        case "flip_to_blue_expected":
          return { a: `macd_sr_line(${args})`, b: `macd_sr_signal(${args})`, side: "below", pct: false };
        case "flip_to_orange_expected":
          return { a: `macd_sr_line(${args})`, b: `macd_sr_signal(${args})`, side: "above", pct: false };
        case "approaching_support":
          return { a: "Close", b: `macd_sr_support(${args})`, side: "above", pct: true, relative: true };
        case "approaching_resistance":
          return { a: "Close", b: `macd_sr_resistance(${args})`, side: "below", pct: true, relative: true };
        default:
          return null;
      }
    }
    case "ichimoku": {
      const conv = `ichimoku_conversion(periods=${params.ichConversion ?? 9})`;
      const base = `ichimoku_base(periods=${params.ichBase ?? 26})`;
      switch (type) {
        case "tk_cross_up_expected":
          return { a: conv, b: base, side: "below", pct: true };
        case "tk_cross_down_expected":
          return { a: conv, b: base, side: "above", pct: true };
        case "approaching_kijun_from_below":
          return { a: "Close", b: base, side: "below", pct: true, relative: true };
        case "approaching_kijun_from_above":
          return { a: "Close", b: base, side: "above", pct: true, relative: true };
        default:
          return null;
      }
    }
    case "supertrend": {
      if (type !== "flip_up_expected" && type !== "flip_down_expected") return null;
      const period = params.supertrendPeriod ?? 10;
      const mult = params.supertrendMultiplier ?? 3;
      const useHl2 = params.supertrendUseHl2 ?? true;
      const useAtr = params.supertrendUseAtr ?? true;
      const line = `supertrend_line(period=${period}, multiplier=${mult}, use_hl2=${useHl2 ? "True" : "False"}, use_builtin_atr=${useAtr ? "True" : "False"})`;
      // Downtrend: price sits under the resistance band → cross up = flip to uptrend.
      return { a: "Close", b: line, side: type === "flip_up_expected" ? "below" : "above", pct: true, relative: true };
    }
    case "sar": {
      if (type !== "flip_up_expected" && type !== "flip_down_expected") return null;
      const sarFn = `sar(${params.sarAcceleration ?? 0.02}, ${params.sarMaxAcceleration ?? 0.2})`;
      return { a: "Close", b: sarFn, side: type === "flip_up_expected" ? "below" : "above", pct: true, relative: true };
    }
    case "fisher": {
      if (type !== "cross_above_trigger_expected" && type !== "cross_below_trigger_expected") return null;
      const p = params.fisherPeriod ?? 9;
      return { a: `fisher(${p})`, b: `fisher(${p}, type='trigger')`, side: type === "cross_above_trigger_expected" ? "below" : "above", pct: false, relative: true };
    }
    case "price": {
      if (type !== "approaching_from_below" && type !== "approaching_from_above") return null;
      return { a: "Close", b: `${params.priceValue ?? 0}`, side: type === "approaching_from_below" ? "below" : "above", pct: true };
    }
    default:
      return null;
  }
}

/** Whether (category, type) is a converging signal (drives the shared builder fields). */
export function isConvergingSignal(category: ConditionCategory, type: string): boolean {
  return convergePair(category, type, {}) !== null;
}

/**
 * Distance pairs: relative_gap(a, b, W)[-1] <= T, where 0.2 means a fifth of the
 * pair's usual distance and W is the bars since the last cross.
 * Forecast pairs: bars_to_cross(a, b, W)[-1] <= N; read N as "at least this many
 * bars", the projection extrapolates the recent closure rate.
 * Both then add [and gap(a, b)[-1] <|> 0] [and |gap_pct| <= X].
 * Backtests: docs/CONVERGING_SIGNALS_PLAN.md §8, §8d, §8e.
 */
export function serializeConverging(pair: ConvergePair, params: ConditionParams): string {
  const w = params.convWindow ?? 3;
  const n = params.convWithinBars ?? 5;
  const t = params.convMaxRelGap ?? 0.2;
  const parts = [
    pair.relative
      ? `relative_gap(${pair.a}, ${pair.b}, ${w})[-1] <= ${t}`
      : `bars_to_cross(${pair.a}, ${pair.b}, ${w})[-1] <= ${n}`,
  ];
  if (pair.side === "below") parts.push(`gap(${pair.a}, ${pair.b})[-1] < 0`);
  if (pair.side === "above") parts.push(`gap(${pair.a}, ${pair.b})[-1] > 0`);
  if (pair.pct && params.convMaxGapPct != null && params.convMaxGapPct > 0) {
    const x = params.convMaxGapPct;
    parts.push(`gap_pct(${pair.a}, ${pair.b})[-1] >= ${-x}`, `gap_pct(${pair.a}, ${pair.b})[-1] <= ${x}`);
  }
  return parts.join(" and ");
}

export function buildTransformOperand(indicator: string, period?: number): string {
  switch (indicator) {
    case "Close": case "Open": case "High": case "Low": case "Volume":
      return indicator;
    case "OBV": return "obv()";
    case "RSI": return `rsi(${period ?? 14})`;
    case "SMA": return `sma(${period ?? 20})`;
    case "EMA": return `ema(${period ?? 20})`;
    case "WMA": return `wma(${period ?? 20})`;
    case "HMA": return `hma(${period ?? 20})`;
    case "ROC": return `roc(${period ?? 10})`;
    case "ATR": return `atr(${period ?? 14})`;
    case "CCI": return `cci(${period ?? 20})`;
    case "VWAP": return `vwap(${period ?? 20})`;
    case "MFI": return `mfi(${period ?? 14})`;
    case "ADX": return `adx(${period ?? 14})`;
    case "HARSI RSI": return `harsi_rsi(${period ?? 14})`;
    case "HARSI": return `harsi_close(${period ?? 14})`;
    case "Stoch %K": return `stoch_k(${period ?? 14})`;
    case "Williams %R": return `willr(${period ?? 14})`;
    case "CMO": return `cmo(${period ?? 14})`;
    default: return indicator;
  }
}

/**
 * Wrap every indicator/column operand in an expression with
 * `zscore(operand, lookback=L)`, preserving its `[-k]` bar specifier. Numeric
 * literals (thresholds) have no specifier and are left as-is — a comparison like
 * `rsi(14)[-1] > 30` becomes `zscore(rsi(14), lookback=20)[-1] > 30` (30 read as
 * a z-threshold). Operands already wrapped in `zscore(...)` are not re-wrapped.
 *
 * Because it operates per-operand with balanced-paren scanning, it handles
 * compound and crossover expressions too — e.g.
 * `(rsi(14)[-1] > 30) and (rsi(14)[-2] <= 30)` z-scores both `rsi(14)` operands.
 * Catalog-shortcut strings without a `[-k]` specifier (e.g. `price_above_ma: 20
 * (SMA)`, `macd_bullish_crossover`) contain no operands and pass through
 * unchanged.
 */
function wrapOperandsWithZScore(
  expr: string,
  lookback: number,
  mode: "standard" | "robust" = "standard",
): string {
  const fnName = mode === "robust" ? "robust_zscore" : "zscore";
  const isIdentChar = (c: string) => /[A-Za-z0-9_]/.test(c);
  const specifier = /\[-?\d+\]/g;
  const spans: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = specifier.exec(expr)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  // Right-to-left so earlier indices remain valid as we splice.
  for (let k = spans.length - 1; k >= 0; k--) {
    const specStart = spans[k].start;
    let i = specStart - 1;
    if (i < 0) continue;
    let opStart: number;
    if (expr[i] === ")") {
      // Walk back to the matching "(" respecting nesting (handles input=rsi(14)).
      let depth = 0;
      for (; i >= 0; i--) {
        if (expr[i] === ")") depth++;
        else if (expr[i] === "(") {
          depth--;
          if (depth === 0) break;
        }
      }
      if (i < 0) continue; // unbalanced — skip defensively
      i--; // step before "(" onto the function name
      while (i >= 0 && isIdentChar(expr[i])) i--;
      opStart = i + 1;
    } else if (isIdentChar(expr[i])) {
      while (i >= 0 && isIdentChar(expr[i])) i--;
      opStart = i + 1;
    } else {
      continue; // no wrappable operand precedes this specifier
    }
    const operand = expr.slice(opStart, specStart);
    if (!operand || /^-?\d/.test(operand)) continue; // numeric literal
    if (operand.startsWith("zscore(") || operand.startsWith("robust_zscore(")) continue; // already wrapped
    const spec = expr.slice(specStart, spans[k].end);
    expr =
      expr.slice(0, opStart) +
      `${fnName}(${operand}, lookback=${lookback})${spec}` +
      expr.slice(spans[k].end);
  }
  return expr;
}

/**
 * Apply the rolling z-score transform to an expression if the z-score flag is
 * set. Works on simple, compound, and crossover expressions alike.
 */
function maybeWrapZScore(expr: string, params: ConditionParams): string {
  if (!params.useZScore || !expr) return expr;
  const lookback = params.zScoreLookback ?? 20;
  return wrapOperandsWithZScore(expr, lookback, params.zScoreMode ?? "standard");
}

/**
 * Operator value representing an inclusive "between A and B" range.
 * Selectable wherever an indicator value comparison is offered. When chosen,
 * the serializer emits a compound `(left >= lo) and (left <= hi)` expression,
 * which the Go evaluator handles as a single condition (see expr.tryEvalCompound).
 */
export const BETWEEN_OPERATOR = "between";

/** The engine's Fibonacci levels (stockalert/indicator/fib.go): the retracements, then the extensions. */
export const FIB_RATIOS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618];

/**
 * Build an inclusive range expression for a "between" operator selection.
 * `left` is the full left operand including its bracket index, e.g. "rsi(14)[-1]".
 * Bounds are sorted so the lower value is always on the `>=` side.
 */
function buildBetweenExpr(left: string, lo: number, hi: number): string {
  const a = Math.min(lo, hi);
  const b = Math.max(lo, hi);
  return `(${left} >= ${a}) and (${left} <= ${b})`;
}

/** `ind[-1] <op> level`, or between level and level2 (level2 defaults to level). */
function levelCompare(ind: string, op: string, level: number, level2: number | undefined): string {
  if (op === BETWEEN_OPERATOR) return buildBetweenExpr(`${ind}[-1]`, level, level2 ?? level);
  return `${ind}[-1] ${op} ${level}`;
}

export function conditionEntryToExpression(entry: ConditionEntry): string {
  const raw = conditionEntryToExpressionRaw(entry);
  return maybeWrapZScore(raw, entry.params);
}

function conditionEntryToExpressionRaw(entry: ConditionEntry): string {
  const { category, type, params } = entry;
  // Convergence signals share one serializer across families; the pair comes
  // from the family's own params (docs/CONVERGING_SIGNALS_PLAN.md §5).
  const conv = convergePair(category, type, params);
  if (conv) return serializeConverging(conv, params);
  switch (category) {
    case "price":
      if (type === "price_above" && params.priceValue != null)
        return `price_above: ${params.priceValue}`;
      if (type === "price_below" && params.priceValue != null)
        return `price_below: ${params.priceValue}`;
      if (type === "price_equals" && params.priceValue != null)
        return `price_equals: ${params.priceValue}`;
      if (
        type === "price_between" &&
        params.priceValue != null &&
        params.priceValue2 != null
      )
        return buildBetweenExpr("Close[-1]", params.priceValue, params.priceValue2);
      break;
    case "moving_average": {
      const maType = params.maType ?? "SMA";
      const period = params.maPeriod ?? 20;
      const inputSrc = params.maInputSource ?? "Close";

      // Source-over-MA (Task 7): when the MA is computed over a source OTHER
      // than plain Close — a price column (Open/High/Low/Volume) or an indicator
      // (RSI/EWO/MACD/CCI/Williams %R/ROC/ATR/Stoch %K) — the signal is
      // "source vs its OWN moving average", e.g.
      // rsi(14)[-1] > sma(period=20, input=rsi(14))[-1]. The plain-Close case
      // keeps the original catalog / FRAMA / KAMA behaviour further below.
      if (
        inputSrc !== "Close" &&
        params.maPeriod != null &&
        (type === "price_above_ma" ||
          type === "price_below_ma" ||
          type === "price_cross_above_ma" ||
          type === "price_cross_below_ma")
      ) {
        const ref = maSourceRef(inputSrc, params);
        // FRAMA/KAMA (and other non-resolveInput MA types) can't be computed
        // over a custom source; fall back to EMA for those.
        const maName = MA_SOURCE_OVER_TYPE_SET.has(maType) ? maType.toLowerCase() : "ema";
        const maFn = `${maName}(period=${period}, input=${ref})`;
        switch (type) {
          case "price_above_ma":
            return `${ref}[-1] > ${maFn}[-1]`;
          case "price_below_ma":
            return `${ref}[-1] < ${maFn}[-1]`;
          case "price_cross_above_ma":
            return `(${ref}[-1] > ${maFn}[-1]) and (${ref}[-2] <= ${maFn}[-2])`;
          case "price_cross_below_ma":
            return `(${ref}[-1] < ${maFn}[-1]) and (${ref}[-2] >= ${maFn}[-2])`;
        }
      }

      if (type === "price_above_ma" && params.maPeriod != null) {
        // FRAMA/KAMA special params (Task 8)
        if (maType === "FRAMA") {
          const fc = params.framaFc ?? 1;
          const sc = params.framaSc ?? 198;
          return `FRAMA(df, length=${period}, FC=${fc}, SC=${sc})[-1] < Close[-1]`;
        }
        if (maType === "KAMA") {
          const fe = params.kamaFastEnd ?? 0.666;
          const se = params.kamaSlowEnd ?? 0.0645;
          return `KAMA(df, length=${period}, fast_end=${fe}, slow_end=${se})[-1] < Close[-1]`;
        }
        return `price_above_ma: ${period} (${maType})`;
      }
      if (type === "price_below_ma" && params.maPeriod != null) {
        if (maType === "FRAMA") {
          const fc = params.framaFc ?? 1;
          const sc = params.framaSc ?? 198;
          return `FRAMA(df, length=${period}, FC=${fc}, SC=${sc})[-1] > Close[-1]`;
        }
        if (maType === "KAMA") {
          const fe = params.kamaFastEnd ?? 0.666;
          const se = params.kamaSlowEnd ?? 0.0645;
          return `KAMA(df, length=${period}, fast_end=${fe}, slow_end=${se})[-1] > Close[-1]`;
        }
        return `price_below_ma: ${period} (${maType})`;
      }
      if (type === "price_cross_above_ma" && params.maPeriod != null) {
        if (maType === "FRAMA") {
          const fc = params.framaFc ?? 1;
          const sc = params.framaSc ?? 198;
          const maFn = `FRAMA(df, length=${period}, FC=${fc}, SC=${sc})`;
          return `(${maFn}[-1] < Close[-1]) and (${maFn}[-2] >= Close[-2])`;
        }
        if (maType === "KAMA") {
          const fe = params.kamaFastEnd ?? 0.666;
          const se = params.kamaSlowEnd ?? 0.0645;
          const maFn = `KAMA(df, length=${period}, fast_end=${fe}, slow_end=${se})`;
          return `(${maFn}[-1] < Close[-1]) and (${maFn}[-2] >= Close[-2])`;
        }
        return `price_cross_above_ma: ${period} (${maType})`;
      }
      if (type === "price_cross_below_ma" && params.maPeriod != null) {
        if (maType === "FRAMA") {
          const fc = params.framaFc ?? 1;
          const sc = params.framaSc ?? 198;
          const maFn = `FRAMA(df, length=${period}, FC=${fc}, SC=${sc})`;
          return `(${maFn}[-1] > Close[-1]) and (${maFn}[-2] <= Close[-2])`;
        }
        if (maType === "KAMA") {
          const fe = params.kamaFastEnd ?? 0.666;
          const se = params.kamaSlowEnd ?? 0.0645;
          const maFn = `KAMA(df, length=${period}, fast_end=${fe}, slow_end=${se})`;
          return `(${maFn}[-1] > Close[-1]) and (${maFn}[-2] <= Close[-2])`;
        }
        return `price_cross_below_ma: ${period} (${maType})`;
      }
      if (type === "price_near_ma" && params.maPeriod != null) {
        // Within ±tol% of the MA: the line the named MA draws (any type offered;
        // the engine's maForDistance).
        const tol = params.maTolerancePct ?? 2;
        return `price_near_ma: ${period} within ${tol} (${maType})`;
      }
      if (type === "price_pct_from_ma" && params.maPeriod != null) {
        // Signed % from the line the named MA draws (below is negative), as Charts' % from MA draws it by default.
        const d = `ma_distance_pct(${period}, ma_type='${maType}', sign='signed')[-1]`;
        const op = params.maPctOperator ?? ">";
        const level = params.maPctLevel ?? 5;
        if (op === BETWEEN_OPERATOR) return buildBetweenExpr(d, level, params.maPctLevel2 ?? level);
        return `${d} ${op} ${level}`;
      }
      if (
        type === "ma_crossover" &&
        params.fastPeriod != null &&
        params.slowPeriod != null
      )
        return `ma_crossover: ${params.fastPeriod} > ${params.slowPeriod}`;
      break;
    }
    case "rsi": {
      // RSI can be computed over a warmup-free source (Volume/OBV/price column):
      // rsi(14, input=obv())[-1] < 30. Default (Close) is the plain rsi(period).
      const inner = `rsi(${params.rsiPeriod ?? 14}${sourceInputArg(params)})`;
      if (type === "rsi_oversold" && params.rsiPeriod != null)
        return `${inner}[-1] < ${params.oversoldLevel ?? 30}`;
      if (type === "rsi_overbought" && params.rsiPeriod != null)
        return `${inner}[-1] > ${params.overboughtLevel ?? 70}`;
      if (type === "rsi_level" && params.rsiPeriod != null && params.rsiLevel != null) {
        const left = `${inner}[-1]`;
        const op = params.rsiLevelOperator ?? ">";
        if (op === BETWEEN_OPERATOR)
          return buildBetweenExpr(left, params.rsiLevel, params.rsiLevel2 ?? params.rsiLevel);
        return `${left} ${op} ${params.rsiLevel}`;
      }
      break;
    }
    case "macd":
      if (type === "macd_bullish_crossover")
        return "macd_bullish_crossover";
      if (type === "macd_bearish_crossover")
        return "macd_bearish_crossover";
      if (type === "macd_histogram_positive")
        return "macd_histogram_positive";
      break;
    case "bollinger": {
      const bbPeriod = params.bbPeriod ?? 20;
      const bbStd = params.bbStd ?? 2.0;
      const bbSrc = params.maInputSource ?? "Close";
      // Bollinger over a non-price source (e.g. Bollinger-on-RSI): compare the
      // source against its OWN bands — rsi(14)[-1] > bbands(20, 2.0,
      // input=rsi(14), type='upper')[-1]. Bands are computed NaN-aware in Go.
      if (bbSrc !== "Close") {
        const ref = maSourceRef(bbSrc, params);
        if (type === "price_above_upper_band")
          return `${ref}[-1] > bbands(${bbPeriod}, ${bbStd}, input=${ref}, type='upper')[-1]`;
        if (type === "price_below_lower_band")
          return `${ref}[-1] < bbands(${bbPeriod}, ${bbStd}, input=${ref}, type='lower')[-1]`;
        break;
      }
      if (type === "price_above_upper_band" && params.bbPeriod != null && params.bbStd != null)
        return `close[-1] > bbands(${bbPeriod}, ${bbStd}, type='upper')[-1]`;
      if (type === "price_below_lower_band" && params.bbPeriod != null && params.bbStd != null)
        return `close[-1] < bbands(${bbPeriod}, ${bbStd}, type='lower')[-1]`;
      break;
    }
    case "volume":
      if (type === "volume_above_average" && params.volumeMultiplier != null)
        return `volume_above_average: ${params.volumeMultiplier}x`;
      if (type === "volume_spike" && params.volumeMultiplier != null)
        return `volume_spike: ${params.volumeMultiplier}x`;
      break;
    case "cross_timeframe": {
      // Compare two operands, each on its own timeframe, e.g.
      // Close[-1] > sma(50)_weekly[-1]. A "primary" timeframe adds no suffix.
      const left = buildTfOperand(
        params.ctfLeftIndicator ?? "Close",
        params.ctfLeftPeriod,
        params.ctfLeftTimeframe
      );
      const right = buildTfOperand(
        params.ctfRightIndicator ?? "SMA",
        params.ctfRightPeriod,
        params.ctfRightTimeframe
      );
      const op = params.ctfOperator ?? ">";
      return `${left}[-1] ${op} ${right}[-1]`;
    }
    case "mtf_pullback":
      // Built by PullbackPresetBuilder; one trend or pullback leg per entry.
      return mtfPullbackExpression(type, params);
    case "zscore": {
      // Standalone rolling z-score of an inner source (RSI by default), compared
      // to a level in standard-deviation units, e.g.
      // zscore(rsi(14), lookback=20)[-1] > 2.
      const inner = maSourceRef(params.maInputSource ?? "RSI", params);
      const lookback = params.zScoreLookback ?? 20;
      const z = `zscore(${inner}, lookback=${lookback})`;
      const level = params.zsLevel ?? 2;
      switch (type) {
        case "zscore_cross_above":
          return `(${z}[-1] > ${level}) and (${z}[-2] <= ${level})`;
        case "zscore_cross_below":
          return `(${z}[-1] < ${level}) and (${z}[-2] >= ${level})`;
        case "zscore_compare": {
          const op = params.zsOperator ?? ">";
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${z}[-1]`, level, params.zsLevel2 ?? level);
          return `${z}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "ma_slope_curve": {
      const maType = params.maSlopeMaType ?? "EMA";
      const period = params.maSlopePeriod ?? 50;
      const slopeLookback = params.maSlopeLookback ?? 3;
      const measure = params.maSlopeMeasure ?? "diff";
      const normalization = params.maSlopeNormalization ?? "ma";
      const thresholdMode = params.maSlopeThresholdMode ?? "mad";
      const thresholdK = params.maSlopeThresholdK ?? 0.3;
      const tCrit = params.maSlopeTCrit ?? 2;
      const confirmBars = params.maSlopeConfirmBars ?? 1;
      const minBarsBetween = params.maSlopeMinBarsBetween ?? 5;
      const detectCurvature = params.maSlopeDetectCurvature ?? true;
      const trendFilter = params.maSlopeTrendFilter ?? "off";
      const p = `ma_type='${maType}', period=${period}, slope_lookback=${slopeLookback}, measure='${measure}', normalization='${normalization}', threshold_mode='${thresholdMode}', threshold_k=${thresholdK}, t_crit=${tCrit}, confirm_bars=${confirmBars}, min_bars_between=${minBarsBetween}, detect_curvature=${detectCurvature ? "True" : "False"}, trend_filter='${trendFilter}'`;
      switch (type) {
        case "slope_positive":
          return `ma_slope_curve_slope(${p})[-1] > 0`;
        case "slope_negative":
          return `ma_slope_curve_slope(${p})[-1] < 0`;
        case "slope_level": {
          const left = `ma_slope_curve_slope(${p})[-1]`;
          const op = params.maSlopeOperator ?? ">";
          const level = params.maSlopeLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(left, level, params.maSlopeLevel2 ?? level);
          return `${left} ${op} ${level}`;
        }
        case "slope_turn_up":
          return `ma_slope_curve_turn_up(${p})[-1] == 1`;
        case "slope_turn_down":
          return `ma_slope_curve_turn_dn(${p})[-1] == 1`;
        case "curve_positive":
          return `ma_slope_curve_curve(${p})[-1] > 0`;
        case "curve_negative":
          return `ma_slope_curve_curve(${p})[-1] < 0`;
        case "bend_up":
          return `ma_slope_curve_bend_up(${p})[-1] == 1`;
        case "bend_down":
          return `ma_slope_curve_bend_dn(${p})[-1] == 1`;
        default:
          return "";
      }
    }
    case "donchian": {
      const len = params.donchianLength ?? 20;
      const off = params.donchianOffset ?? 0;
      const dArgs = off !== 0 ? `${len}, ${off}` : `${len}`;
      // The channel includes the current bar, so at offset 0 Close can never be
      // outside it. Price tests compare against the prior bar's channel instead.
      const bArgs = off !== 0 ? dArgs : `${len}, 1`;
      switch (type) {
        // Channel Lines
        case "donchian_upper_value":
          return `donchian_upper(${dArgs})[-1]`;
        case "donchian_lower_value":
          return `donchian_lower(${dArgs})[-1]`;
        case "donchian_basis_value":
          return `donchian_basis(${dArgs})[-1]`;
        case "donchian_price_vs_upper":
          return `Close[-1] > donchian_upper(${bArgs})[-1]`;
        case "donchian_price_vs_lower":
          return `Close[-1] < donchian_lower(${bArgs})[-1]`;
        case "donchian_price_vs_basis":
          return `Close[-1] > donchian_basis(${dArgs})[-1]`;
        // Channel Breakout
        case "donchian_breakout_upper":
          return `(Close[-1] > donchian_upper(${bArgs})[-1]) and (Close[-2] <= donchian_upper(${bArgs})[-2])`;
        case "donchian_breakout_lower":
          return `(Close[-1] < donchian_lower(${bArgs})[-1]) and (Close[-2] >= donchian_lower(${bArgs})[-2])`;
        case "donchian_basis_cross_up":
          return `(Close[-1] > donchian_basis(${dArgs})[-1]) and (Close[-2] <= donchian_basis(${dArgs})[-2])`;
        case "donchian_basis_cross_down":
          return `(Close[-1] < donchian_basis(${dArgs})[-1]) and (Close[-2] >= donchian_basis(${dArgs})[-2])`;
        // Channel Position
        case "donchian_position_value":
          return `donchian_position(${dArgs})[-1]`;
        case "donchian_position_above":
          return `donchian_position(${dArgs})[-1] >= 0.8`;
        case "donchian_position_below":
          return `donchian_position(${dArgs})[-1] <= 0.2`;
        case "donchian_position_near_middle":
          return `(donchian_position(${dArgs})[-1] > 0.4) and (donchian_position(${dArgs})[-1] < 0.6)`;
        // Channel Width
        case "donchian_width_value":
          return `donchian_width(${dArgs})[-1]`;
        case "donchian_width_expanding":
          return `donchian_width(${dArgs})[-1] > donchian_width(${dArgs})[-2]`;
        case "donchian_width_contracting":
          return `donchian_width(${dArgs})[-1] < donchian_width(${dArgs})[-2]`;
        default:
          return "";
      }
    }
    case "pivot_sr": {
      const left = params.pivotLeftBars ?? 5;
      const right = params.pivotRightBars ?? 5;
      const prox = params.pivotProximity ?? 1.0;
      const buf = params.pivotBuffer ?? 0.5;
      const pivotArgs = `left_bars=${left}, right_bars=${right}, proximity_threshold=${prox}, buffer_percent=${buf}`;
      const fn = `pivot_sr(${pivotArgs})`;
      switch (type) {
        case "pivot_sr_any_signal":
          return `${fn}[-1] != 0`;
        case "pivot_sr_near_support":
          return `${fn}[-1] == 1`;
        case "pivot_sr_near_resistance":
          return `${fn}[-1] == -1`;
        case "pivot_sr_near_any":
          return `abs(${fn}[-1]) == 1`;
        case "pivot_sr_crossover_bullish":
          return `${fn}[-1] == 2`;
        case "pivot_sr_crossover_bearish":
          return `${fn}[-1] == -2`;
        case "pivot_sr_any_crossover":
          return `abs(${fn}[-1]) == 2`;
        case "pivot_sr_broke_strong_support":
          return `${fn}[-1] == -3`;
        case "pivot_sr_broke_strong_resistance":
          return `${fn}[-1] == 3`;
        default:
          return "";
      }
    }
    case "ichimoku": {
      const conv = params.ichConversion ?? 9;
      const base = params.ichBase ?? 26;
      const spanB = params.ichSpanB ?? 52;
      const disp = params.ichDisplacement ?? 26;
      const cloudArgs = `conversion_periods=${conv}, base_periods=${base}, span_b_periods=${spanB}, displacement=${disp}, visual=True`;
      const cloudTop = `ichimoku_cloud_top(${cloudArgs})`;
      const cloudBot = `ichimoku_cloud_bottom(${cloudArgs})`;
      const cloudSig = `ichimoku_cloud_signal(${cloudArgs})`;
      const convLine = `ichimoku_conversion(periods=${conv})`;
      const baseLine = `ichimoku_base(periods=${base})`;
      const lagging = `ichimoku_lagging(displacement=${disp}, visual=True)`;
      switch (type) {
        // Price vs Cloud
        case "ichimoku_price_above_cloud":
          return `Close[-1] > ${cloudTop}[-1]`;
        case "ichimoku_price_below_cloud":
          return `Close[-1] < ${cloudBot}[-1]`;
        case "ichimoku_price_in_cloud":
          return `(Close[-1] <= ${cloudTop}[-1]) and (Close[-1] >= ${cloudBot}[-1])`;
        case "ichimoku_price_entered_cloud_above":
          return `(Close[-2] > ${cloudTop}[-2]) and (Close[-1] <= ${cloudTop}[-1]) and (Close[-1] >= ${cloudBot}[-1])`;
        case "ichimoku_price_entered_cloud_below":
          return `(Close[-2] < ${cloudBot}[-2]) and (Close[-1] >= ${cloudBot}[-1]) and (Close[-1] <= ${cloudTop}[-1])`;
        case "ichimoku_price_entered_cloud_any":
          return `((Close[-2] > ${cloudTop}[-2]) or (Close[-2] < ${cloudBot}[-2])) and (Close[-1] <= ${cloudTop}[-1]) and (Close[-1] >= ${cloudBot}[-1])`;
        case "ichimoku_price_crossed_above_cloud":
          return `(Close[-1] > ${cloudTop}[-1]) and (Close[-2] <= ${cloudTop}[-2])`;
        case "ichimoku_price_crossed_below_cloud":
          return `(Close[-1] < ${cloudBot}[-1]) and (Close[-2] >= ${cloudBot}[-2])`;
        // Line Crossovers
        case "ichimoku_tk_cross_bull":
          return `(${convLine}[-1] > ${baseLine}[-1]) and (${convLine}[-2] <= ${baseLine}[-2])`;
        case "ichimoku_tk_cross_bear":
          return `(${convLine}[-1] < ${baseLine}[-1]) and (${convLine}[-2] >= ${baseLine}[-2])`;
        case "ichimoku_price_cross_above_conversion":
          return `(Close[-1] > ${convLine}[-1]) and (Close[-2] <= ${convLine}[-2])`;
        case "ichimoku_price_cross_below_conversion":
          return `(Close[-1] < ${convLine}[-1]) and (Close[-2] >= ${convLine}[-2])`;
        case "ichimoku_price_cross_above_base":
          return `(Close[-1] > ${baseLine}[-1]) and (Close[-2] <= ${baseLine}[-2])`;
        case "ichimoku_price_cross_below_base":
          return `(Close[-1] < ${baseLine}[-1]) and (Close[-2] >= ${baseLine}[-2])`;
        // Cloud Color
        case "ichimoku_cloud_bullish":
          return `${cloudSig}[-1] == 1`;
        case "ichimoku_cloud_bearish":
          return `${cloudSig}[-1] == -1`;
        case "ichimoku_cloud_turned_bullish":
          return `(${cloudSig}[-1] == 1) and (${cloudSig}[-2] != 1)`;
        case "ichimoku_cloud_turned_bearish":
          return `(${cloudSig}[-1] == -1) and (${cloudSig}[-2] != -1)`;
        // Individual Lines
        case "ichimoku_price_above_conversion":
          return `Close[-1] > ${convLine}[-1]`;
        case "ichimoku_price_below_conversion":
          return `Close[-1] < ${convLine}[-1]`;
        case "ichimoku_price_above_base":
          return `Close[-1] > ${baseLine}[-1]`;
        case "ichimoku_price_below_base":
          return `Close[-1] < ${baseLine}[-1]`;
        case "ichimoku_conversion_above_base":
          return `${convLine}[-1] > ${baseLine}[-1]`;
        case "ichimoku_conversion_below_base":
          return `${convLine}[-1] < ${baseLine}[-1]`;
        // Lagging Span
        case "ichimoku_lagging_above_price":
          return `${lagging}[-1] > Close[-${disp + 1}]`;
        case "ichimoku_lagging_below_price":
          return `${lagging}[-1] < Close[-${disp + 1}]`;
        case "ichimoku_lagging_crossed_above":
          return `(${lagging}[-1] > Close[-${disp + 1}]) and (${lagging}[-2] <= Close[-${disp + 2}])`;
        case "ichimoku_lagging_crossed_below":
          return `(${lagging}[-1] < Close[-${disp + 1}]) and (${lagging}[-2] >= Close[-${disp + 2}])`;
        default:
          return "";
      }
    }
    case "trend_magic": {
      const cciP = params.tmCciPeriod ?? 20;
      const atrM = params.tmAtrMult ?? 1.0;
      const atrP = params.tmAtrPeriod ?? 5;
      const tmArgs = `cci_period=${cciP}, atr_multiplier=${atrM}, atr_period=${atrP}`;
      const tm = `trend_magic(${tmArgs})`;
      const tmSig = `trend_magic_signal(${tmArgs})`;
      switch (type) {
        // Trend Direction
        case "tm_bullish":
          return `${tmSig}[-1] == 1`;
        case "tm_bearish":
          return `${tmSig}[-1] == -1`;
        // Price vs Trend Magic
        case "tm_price_above":
          return `Close[-1] > ${tm}[-1]`;
        case "tm_price_below":
          return `Close[-1] < ${tm}[-1]`;
        case "tm_price_crossed":
          return `(Close[-1] > ${tm}[-1] and Close[-2] <= ${tm}[-2]) or (Close[-1] < ${tm}[-1] and Close[-2] >= ${tm}[-2])`;
        // Trend Crossover
        case "tm_buy_signal":
          return `Low[-1] > ${tm}[-1] and Low[-2] <= ${tm}[-2]`;
        case "tm_sell_signal":
          return `High[-1] < ${tm}[-1] and High[-2] >= ${tm}[-2]`;
        case "tm_any_cross":
          return `((Close[-1] > ${tm}[-1]) != (Close[-2] > ${tm}[-2]))`;
        default:
          return "";
      }
    }
    case "supertrend": {
      const period = params.supertrendPeriod ?? 10;
      const mult = params.supertrendMultiplier ?? 3;
      const useHl2 = params.supertrendUseHl2 ?? true;
      const useAtr = params.supertrendUseAtr ?? true;
      const stArgs = `period=${period}, multiplier=${mult}, use_hl2=${useHl2 ? "True" : "False"}, use_builtin_atr=${useAtr ? "True" : "False"}`;
      const st = `supertrend(${stArgs})`;
      const stUpper = `supertrend_upper(${stArgs})`;
      const stLower = `supertrend_lower(${stArgs})`;
      switch (type) {
        // Trend Direction
        case "st_uptrend":
          return `${st}[-1] == 1`;
        case "st_downtrend":
          return `${st}[-1] == -1`;
        // Price vs SuperTrend
        case "st_price_above":
          return `Close[-1] > ${stUpper}[-1]`;
        case "st_price_below":
          return `Close[-1] < ${stLower}[-1]`;
        // Trend Change
        case "st_changed_uptrend":
          return `${st}[-1] == 1 and ${st}[-2] == -1`;
        case "st_changed_downtrend":
          return `${st}[-1] == -1 and ${st}[-2] == 1`;
        case "st_any_change":
          return `${st}[-1] != ${st}[-2]`;
        default:
          return "";
      }
    }
    case "auto_trendline": {
      const length = params.autoTrendlineLength ?? 8;
      switch (type) {
        case "break_resistance":
          return `auto_trendline_break_up(length=${length})[-1] == 1`;
        case "break_support":
          return `auto_trendline_break_down(length=${length})[-1] == 1`;
        case "cross_resistance":
          return `auto_trendline_cross_upper(length=${length})[-1] == 1`;
        case "cross_support":
          return `auto_trendline_cross_lower(length=${length})[-1] == 1`;
        case "cross_any":
          return `auto_trendline_cross_any(length=${length})[-1] == 1`;
        case "above_resistance":
          return `Close[-1] > auto_trendline_upper(length=${length})[-1]`;
        case "below_support":
          return `Close[-1] < auto_trendline_lower(length=${length})[-1]`;
        case "resistance_changed":
          return `auto_trendline_resistance_changed(length=${length})[-1] == 1`;
        case "support_changed":
          return `auto_trendline_support_changed(length=${length})[-1] == 1`;
        case "new_trendline":
          return `auto_trendline_new(length=${length})[-1] == 1`;
        default:
          return "";
      }
    }
    case "macd_sr": {
      const fast = params.macdSrFast ?? 12;
      const slow = params.macdSrSlow ?? 26;
      const signal = params.macdSrSignal ?? 9;
      const lookback = params.macdSrLookback ?? 6;
      const maType = (params.macdSrMaType ?? "EMA").toUpperCase();
      const sigMaType = (params.macdSrSignalMaType ?? "EMA").toUpperCase();
      const distPct = params.macdSrDistPct ?? 1.0;
      const minLevels = params.macdSrMinLevels ?? 1;
      const args =
        `fast=${fast}, slow=${slow}, signal=${signal}, lookback=${lookback}` +
        (maType === "SMA" ? ", ma_type='SMA'" : "") +
        (sigMaType === "SMA" ? ", signal_ma_type='SMA'" : "");
      switch (type) {
        case "break_support":
          return `macd_sr_break_down(${args})[-1] == 1`;
        case "break_resistance":
          return `macd_sr_break_up(${args})[-1] == 1`;
        case "new_support":
          return `macd_sr_new_support(${args})[-1] == 1`;
        case "new_resistance":
          return `macd_sr_new_resistance(${args})[-1] == 1`;
        case "new_level":
          return `macd_sr_new_level(${args})[-1] == 1`;
        case "near_support":
          return `macd_sr_support_dist(${args})[-1] <= ${distPct}`;
        case "near_resistance":
          return `macd_sr_resistance_dist(${args})[-1] <= ${distPct}`;
        case "has_support":
          return `macd_sr_support_count(${args})[-1] >= ${minLevels}`;
        case "has_resistance":
          return `macd_sr_resistance_count(${args})[-1] >= ${minLevels}`;
        default:
          return "";
      }
    }
    case "sar": {
      const acc = params.sarAcceleration ?? 0.02;
      const maxAcc = params.sarMaxAcceleration ?? 0.2;
      const sarFn = `sar(${acc}, ${maxAcc})`;
      switch (type) {
        case "sar_value":
          return `${sarFn}[-1]`;
        case "sar_price_above":
          return `Close[-1] > ${sarFn}[-1]`;
        case "sar_price_below":
          return `Close[-1] < ${sarFn}[-1]`;
        case "sar_cross_above":
          return `(Close[-1] > ${sarFn}[-1]) and (Close[-2] <= ${sarFn}[-2])`;
        case "sar_cross_below":
          return `(Close[-1] < ${sarFn}[-1]) and (Close[-2] >= ${sarFn}[-2])`;
        default:
          return "";
      }
    }
    case "obv_macd": {
      const wLen = params.obvWindowLen ?? 28;
      const vLen = params.obvVLen ?? 14;
      const oLen = params.obvLen ?? 1;
      const maT = params.obvMaType ?? "DEMA";
      const maL = params.obvMaLen ?? 9;
      const sLen = params.obvSlowLen ?? 26;
      const slLen = params.obvSlopeLen ?? 2;
      const pVal = params.obvP ?? 1.0;
      const obvArgs = `window_len=${wLen}, v_len=${vLen}, obv_len=${oLen}, ma_type='${maT}', ma_len=${maL}, slow_len=${sLen}, slope_len=${slLen}`;
      const obv = `obv_macd(${obvArgs})`;
      const obvSig = `obv_macd_signal(${obvArgs}, p=${pVal})`;
      switch (type) {
        // Value
        case "obv_macd_value":
          return `${obv}[-1]`;
        case "obv_macd_positive":
          return `${obv}[-1] > 0`;
        case "obv_macd_negative":
          return `${obv}[-1] < 0`;
        // Signal Direction
        case "obv_macd_signal_bullish":
          return `${obvSig}[-1] == 1`;
        case "obv_macd_signal_bearish":
          return `${obvSig}[-1] == -1`;
        default:
          return "";
      }
    }
    case "harsi": {
      const period = params.harsiPeriod ?? 14;
      const smooth = params.harsiSmoothing ?? 1;
      const hArgs = `period=${period}, smoothing=${smooth}`;
      // The HA-RSI candle close (the oscillator value), not the flip signal.
      const hClose = `harsi_close(${hArgs})`;
      const hFlip = `harsi_flip(${hArgs})`;
      const hRsi = `harsi_rsi(${hArgs})`;
      const maType = params.harsiMaType ?? "EMA";
      const maPeriod = params.harsiMaPeriod ?? 9;
      const hMa = `harsi_ma(period=${maPeriod}, ma_type='${maType}', harsi_period=${period}, smoothing=${smooth})`;
      switch (type) {
        // Value (HA-RSI candle close)
        case "harsi_value":
          return `${hClose}[-1]`;
        case "harsi_bullish":
          return `${hClose}[-1] > 0`;
        case "harsi_bearish":
          return `${hClose}[-1] < 0`;
        // Flip
        case "harsi_flip_buy":
          return `${hFlip}[-1] == 2`;
        case "harsi_flip_sell":
          return `${hFlip}[-1] == 1`;
        case "harsi_flip_any":
          return `${hFlip}[-1] > 0`;
        // MA of HARSI
        case "harsi_ma_compare": {
          const op = params.harsiMaOperator ?? ">";
          const val = params.harsiMaValue ?? 0;
          const left = `${hMa}[-1]`;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(left, val, params.harsiMaValue2 ?? val);
          return `${left} ${op} ${val}`;
        }
        case "harsi_above_ma":
          return `${hClose}[-1] > ${hMa}[-1]`;
        case "harsi_below_ma":
          return `${hClose}[-1] < ${hMa}[-1]`;
        // Built-in RSI line (centered at zero)
        case "harsi_rsi_level": {
          const op = params.harsiRsiOperator ?? BETWEEN_OPERATOR;
          const lo = params.harsiRsiLevel ?? -20;
          const left = `${hRsi}[-1]`;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(left, lo, params.harsiRsiLevel2 ?? 20);
          return `${left} ${op} ${lo}`;
        }
        default:
          return "";
      }
    }
    case "harsi_charts": {
      // Charts' own HARSI (stockalert/indicator/harsi_charts.go), not the one above.
      const hc = `timeperiod=${params.harsiChartsPeriod ?? 14}, candle_smoothing=${params.harsiChartsSmoothing ?? 1}`;
      const rsiLine = `harsi_charts_rsi(${hc})`;
      switch (type) {
        case "harsi_charts_level": {
          const op = params.harsiChartsOperator ?? "<";
          const level = params.harsiChartsLevel ?? -20;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${rsiLine}[-1]`, level, params.harsiChartsLevel2 ?? 20);
          return `${rsiLine}[-1] ${op} ${level}`;
        }
        case "harsi_charts_green":
          return `harsi_charts_color(${hc})[-1] == 1`;
        case "harsi_charts_red":
          return `harsi_charts_color(${hc})[-1] == 0`;
        case "harsi_charts_flip_buy":
          return `harsi_charts_flip(${hc})[-1] == 2`;
        case "harsi_charts_flip_sell":
          return `harsi_charts_flip(${hc})[-1] == 1`;
        case "harsi_charts_flip_any":
          return `harsi_charts_flip(${hc})[-1] > 0`;
        default:
          return "";
      }
    }
    case "expression":
      return params.expression?.trim() ?? "";
    case "valuation":
      return valuationExpression(type, params);
    case "ma_zscore": {
      const threshold = params.maZScoreThreshold ?? 2;
      const maLen = params.maZScoreMaLength ?? 20;
      const maT = params.maZScoreMaType ?? "SMA";
      const meanW = params.maZScoreMeanWindow ?? maLen;
      const stdW = params.maZScoreStdWindow ?? meanW;
      const priceCol = params.maZScorePriceCol ?? "Close";
      const usePct = params.maZScoreUsePercent ?? true;
      const op = params.maZScoreOperator ?? ">";
      const zsArgs = `price_col='${priceCol}', ma_length=${maLen}, spread_mean_window=${meanW}, spread_std_window=${stdW}, ma_type='${maT}', use_percent=${usePct ? "True" : "False"}, output='zscore'`;
      const zs = `ma_spread_zscore(${zsArgs})`;
      switch (type) {
        case "ma_zscore_compare":
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${zs}[-1]`, threshold, params.maZScoreThreshold2 ?? threshold);
          return `${zs}[-1] ${op} ${threshold}`;
        case "ma_zscore_value":
          return `${zs}[-1]`;
        default:
          return "";
      }
    }
    case "ewo": {
      const sma1 = params.ewoSma1Length ?? 5;
      const sma2 = params.ewoSma2Length ?? 35;
      const src = params.ewoSource ?? "Close";
      const usePct = params.ewoUsePercent ?? true;
      const ewoArgs = `sma1_length=${sma1}, sma2_length=${sma2}, source='${src}', use_percent=${usePct ? "True" : "False"}`;
      const ewo = `ewo(${ewoArgs})`;
      switch (type) {
        // Levels
        case "ewo_above_zero":
          return `${ewo}[-1] > 0`;
        case "ewo_below_zero":
          return `${ewo}[-1] < 0`;
        case "ewo_cross_above_zero":
          return `(${ewo}[-1] > 0) and (${ewo}[-2] <= 0)`;
        case "ewo_cross_below_zero":
          return `(${ewo}[-1] < 0) and (${ewo}[-2] >= 0)`;
        // Value
        case "ewo_compare": {
          const op = params.ewoOperator ?? ">";
          const val = params.ewoValue ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ewo}[-1]`, val, params.ewoValue2 ?? val);
          return `${ewo}[-1] ${op} ${val}`;
        }
        case "ewo_value":
          return `${ewo}[-1]`;
        default:
          return "";
      }
    }
    case "roc": {
      const period = params.rocPeriod ?? 12;
      // ROC is naturally NaN-tolerant, so it can be computed over ANY source.
      const r = `roc(${period}${sourceInputArg(params)})`;
      switch (type) {
        // Levels
        case "roc_above_zero":
          return `${r}[-1] > 0`;
        case "roc_below_zero":
          return `${r}[-1] < 0`;
        case "roc_cross_above_zero":
          return `(${r}[-1] > 0) and (${r}[-2] <= 0)`;
        case "roc_cross_below_zero":
          return `(${r}[-1] < 0) and (${r}[-2] >= 0)`;
        // Value
        case "roc_compare": {
          const op = params.rocOperator ?? ">";
          const level = params.rocLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${r}[-1]`, level, params.rocLevel2 ?? level);
          return `${r}[-1] ${op} ${level}`;
        }
        case "roc_value":
          return `${r}[-1]`;
        default:
          return "";
      }
    }
    case "willr": {
      const period = params.willrPeriod ?? 14;
      switch (type) {
        case "willr_oversold":
          return `willr(${period})[-1] < -80`;
        case "willr_overbought":
          return `willr(${period})[-1] > -20`;
        default:
          return "";
      }
    }
    case "cci": {
      const period = params.cciPeriod ?? 20;
      const c = `cci(${period})`;
      switch (type) {
        case "cci_compare": {
          const op = params.cciOperator ?? ">";
          const level = params.cciLevel ?? 100;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${c}[-1]`, level, params.cciLevel2 ?? level);
          return `${c}[-1] ${op} ${level}`;
        }
        case "cci_value":
          return `${c}[-1]`;
        default:
          return "";
      }
    }
    case "atr": {
      const period = params.atrPeriod ?? 14;
      const a = `atr(${period})`;
      switch (type) {
        case "atr_compare": {
          const op = params.atrOperator ?? ">";
          const val = params.atrValue ?? 2;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${a}[-1]`, val, params.atrValue2 ?? val);
          return `${a}[-1] ${op} ${val}`;
        }
        case "atr_value":
          return `${a}[-1]`;
        default:
          return "";
      }
    }
    case "slow_stoch": {
      const smoothK = params.slowStochSmoothK ?? 14;
      const smoothD = params.slowStochSmoothD ?? 3;
      const oversold = params.slowStochOversoldLevel ?? 20;
      const overbought = params.slowStochOverboughtLevel ?? 80;
      const sArgs = `smooth_k=${smoothK}, smooth_d=${smoothD}`;
      const kFn = `slow_stoch_k(${sArgs})`;
      const dFn = `slow_stoch_d(${sArgs})`;
      switch (type) {
        case "slow_stoch_k_oversold":
          return `${kFn}[-1] < 20`;
        case "slow_stoch_k_overbought":
          return `${kFn}[-1] > 80`;
        case "slow_stoch_d_oversold":
          return `${dFn}[-1] < 20`;
        case "slow_stoch_d_overbought":
          return `${dFn}[-1] > 80`;
        case "slow_stoch_k_cross_above_d":
          return `(${kFn}[-1] > ${dFn}[-1]) and (${kFn}[-2] <= ${dFn}[-2])`;
        case "slow_stoch_k_cross_below_d":
          return `(${kFn}[-1] < ${dFn}[-1]) and (${kFn}[-2] >= ${dFn}[-2])`;
        case "slow_stoch_k_cross_above_oversold":
          return `(${kFn}[-1] > ${oversold}) and (${kFn}[-2] <= ${oversold})`;
        case "slow_stoch_k_cross_below_oversold":
          return `(${kFn}[-1] < ${oversold}) and (${kFn}[-2] >= ${oversold})`;
        case "slow_stoch_k_cross_above_overbought":
          return `(${kFn}[-1] > ${overbought}) and (${kFn}[-2] <= ${overbought})`;
        case "slow_stoch_k_cross_below_overbought":
          return `(${kFn}[-1] < ${overbought}) and (${kFn}[-2] >= ${overbought})`;
        case "slow_stoch_d_cross_above_oversold":
          return `(${dFn}[-1] > ${oversold}) and (${dFn}[-2] <= ${oversold})`;
        case "slow_stoch_d_cross_below_oversold":
          return `(${dFn}[-1] < ${oversold}) and (${dFn}[-2] >= ${oversold})`;
        case "slow_stoch_d_cross_above_overbought":
          return `(${dFn}[-1] > ${overbought}) and (${dFn}[-2] <= ${overbought})`;
        case "slow_stoch_d_cross_below_overbought":
          return `(${dFn}[-1] < ${overbought}) and (${dFn}[-2] >= ${overbought})`;
        case "slow_stoch_k_compare": {
          const op = params.slowStochOperator ?? "<";
          const lvl = params.slowStochLevel ?? 20;
          return `${kFn}[-1] ${op} ${lvl}`;
        }
        case "slow_stoch_d_compare": {
          const op = params.slowStochOperator ?? "<";
          const lvl = params.slowStochLevel ?? 20;
          return `${dFn}[-1] ${op} ${lvl}`;
        }
        default:
          return "";
      }
    }
    case "kalman_roc_stoch": {
      const maType = params.krsMaType ?? "TEMA";
      const smoothLen = params.krsSmoothLen ?? 12;
      const lsmaOff = params.krsLsmaOff ?? 0;
      const kalSrc = params.krsKalSrc ?? "Close";
      const sharp = params.krsSharp ?? 25.0;
      const kPeriod = params.krsKPeriod ?? 1.0;
      const rocLen = params.krsRocLen ?? 9;
      const stochLen = params.krsStochLen ?? 14;
      const smoothK = params.krsSmoothK ?? 1;
      const smoothD = params.krsSmoothD ?? 3;
      const krsArgs = `ma_type='${maType}', lsma_off=${lsmaOff}, smooth_len=${smoothLen}, kal_src='${kalSrc}', sharp=${sharp}, k_period=${kPeriod}, roc_len=${rocLen}, stoch_len=${stochLen}, smooth_k=${smoothK}, smooth_d=${smoothD}`;
      const krs = `kalman_roc_stoch(${krsArgs})`;
      const krsSig = `kalman_roc_stoch_signal(${krsArgs})`;
      const krsCross = `kalman_roc_stoch_crossover(${krsArgs})`;
      switch (type) {
        // Direction
        case "krs_uptrend":
          return `${krsSig}[-1] == 1`;
        case "krs_downtrend":
          return `${krsSig}[-1] == -1`;
        // Crossovers
        case "krs_cross_bullish":
          return `${krsCross}[-1] == 1`;
        case "krs_cross_bearish":
          return `${krsCross}[-1] == -1`;
        case "krs_cross_any":
          return `${krsCross}[-1] != 0`;
        // Levels
        case "krs_above_60":
          return `${krs}[-1] > 60`;
        case "krs_below_10":
          return `${krs}[-1] < 10`;
        case "krs_above_50":
          return `${krs}[-1] > 50`;
        case "krs_below_50":
          return `${krs}[-1] < 50`;
        case "krs_between_10_60":
          return `(${krs}[-1] > 10) and (${krs}[-1] < 60)`;
        // Value
        case "krs_value":
          return `${krs}[-1]`;
        default:
          return "";
      }
    }
    case "kalman": {
      const sharp = params.kalmanSharp ?? 25;
      const kp = params.kalmanKPeriod ?? 1;
      const ind = `kalman(${sharp}, ${kp})`;
      switch (type) {
        case "price_above_kalman":
          return `Close[-1] > ${ind}[-1]`;
        case "price_below_kalman":
          return `Close[-1] < ${ind}[-1]`;
        case "price_cross_above_kalman":
          return `(Close[-1] > ${ind}[-1]) and (Close[-2] <= ${ind}[-2])`;
        case "price_cross_below_kalman":
          return `(Close[-1] < ${ind}[-1]) and (Close[-2] >= ${ind}[-2])`;
        default:
          return "";
      }
    }
    case "vwap": {
      const period = params.vwapPeriod ?? 20;
      const ind = `vwap(${period})`;
      switch (type) {
        case "price_above_vwap":
          return `Close[-1] > ${ind}[-1]`;
        case "price_below_vwap":
          return `Close[-1] < ${ind}[-1]`;
        case "price_cross_above_vwap":
          return `(Close[-1] > ${ind}[-1]) and (Close[-2] <= ${ind}[-2])`;
        case "price_cross_below_vwap":
          return `(Close[-1] < ${ind}[-1]) and (Close[-2] >= ${ind}[-2])`;
        default:
          return "";
      }
    }
    case "keltner": {
      const p = params.keltnerPeriod ?? 20;
      const mult = params.keltnerMult ?? 2;
      const atr = params.keltnerAtrPeriod ?? 10;
      const up = `keltner_upper(${p}, ${mult}, ${atr})`;
      const lo = `keltner_lower(${p}, ${mult}, ${atr})`;
      switch (type) {
        case "price_above_upper":
          return `Close[-1] > ${up}[-1]`;
        case "price_below_lower":
          return `Close[-1] < ${lo}[-1]`;
        case "breakout_upper":
          return `(Close[-1] > ${up}[-1]) and (Close[-2] <= ${up}[-2])`;
        case "breakout_lower":
          return `(Close[-1] < ${lo}[-1]) and (Close[-2] >= ${lo}[-2])`;
        case "inside_channel":
          return `(Close[-1] < ${up}[-1]) and (Close[-1] > ${lo}[-1])`;
        default:
          return "";
      }
    }
    case "trix": {
      const p = params.trixPeriod ?? 15;
      const ind = `trix(${p})`;
      switch (type) {
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "trix_level": {
          const op = params.trixOperator ?? ">";
          const level = params.trixLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.trixLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "ppo": {
      const fast = params.ppoFast ?? 12;
      const slow = params.ppoSlow ?? 26;
      const ind = `ppo(${fast}, ${slow})`;
      switch (type) {
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "ppo_level": {
          const op = params.ppoOperator ?? ">";
          const level = params.ppoLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.ppoLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "ult_osc": {
      const p1 = params.ultP1 ?? 7;
      const p2 = params.ultP2 ?? 14;
      const p3 = params.ultP3 ?? 28;
      const ind = `ult_osc(${p1}, ${p2}, ${p3})`;
      switch (type) {
        case "overbought":
          return `${ind}[-1] > 70`;
        case "oversold":
          return `${ind}[-1] < 30`;
        case "ult_level": {
          const op = params.ultOperator ?? ">";
          const level = params.ultLevel ?? 50;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.ultLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "cmf": {
      const p = params.cmfPeriod ?? 20;
      const ind = `cmf(${p})`;
      switch (type) {
        case "positive_flow":
          return `${ind}[-1] > 0`;
        case "negative_flow":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "cmf_level": {
          const op = params.cmfOperator ?? ">";
          const level = params.cmfLevel ?? 0.1;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.cmfLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "chaikin_osc": {
      const fast = params.chaikinFast ?? 3;
      const slow = params.chaikinSlow ?? 10;
      const ind = `chaikin_osc(${fast}, ${slow})`;
      switch (type) {
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        default:
          return "";
      }
    }
    case "vortex": {
      const p = params.vortexPeriod ?? 14;
      const plus = `vortex_plus(${p})`;
      const minus = `vortex_minus(${p})`;
      switch (type) {
        case "bullish_cross":
          return `(${plus}[-1] > ${minus}[-1]) and (${plus}[-2] <= ${minus}[-2])`;
        case "bearish_cross":
          return `(${plus}[-1] < ${minus}[-1]) and (${plus}[-2] >= ${minus}[-2])`;
        case "plus_above_minus":
          return `${plus}[-1] > ${minus}[-1]`;
        case "minus_above_plus":
          return `${minus}[-1] > ${plus}[-1]`;
        default:
          return "";
      }
    }
    case "choppiness": {
      const p = params.choppinessPeriod ?? 14;
      const ind = `choppiness(${p})`;
      switch (type) {
        case "trending":
          return `${ind}[-1] < 38.2`;
        case "choppy":
          return `${ind}[-1] > 61.8`;
        case "chop_level": {
          const op = params.chopOperator ?? ">";
          const level = params.chopLevel ?? 50;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.chopLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "fisher": {
      const p = params.fisherPeriod ?? 9;
      const f = `fisher(${p})`;
      const trig = `fisher(${p}, type='trigger')`;
      switch (type) {
        case "above_zero":
          return `${f}[-1] > 0`;
        case "below_zero":
          return `${f}[-1] < 0`;
        case "cross_above_zero":
          return `(${f}[-1] > 0) and (${f}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${f}[-1] < 0) and (${f}[-2] >= 0)`;
        case "cross_above_trigger":
          return `(${f}[-1] > ${trig}[-1]) and (${f}[-2] <= ${trig}[-2])`;
        case "cross_below_trigger":
          return `(${f}[-1] < ${trig}[-1]) and (${f}[-2] >= ${trig}[-2])`;
        case "fisher_level": {
          const op = params.fisherOperator ?? ">";
          const level = params.fisherLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${f}[-1]`, level, params.fisherLevel2 ?? level);
          return `${f}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "connors_rsi": {
      const rp = params.connorsRsiP ?? 3;
      const sp = params.connorsStreakP ?? 2;
      const rankp = params.connorsRankP ?? 100;
      const ind = `connors_rsi(${rp}, ${sp}, ${rankp})`;
      switch (type) {
        case "overbought":
          return `${ind}[-1] > 90`;
        case "oversold":
          return `${ind}[-1] < 10`;
        case "connors_level": {
          const op = params.connorsOperator ?? ">";
          const level = params.connorsLevel ?? 50;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.connorsLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "adx": {
      const p = params.adxPeriod ?? 14;
      const ind = `adx(${p})`;
      const plus = `plus_di(${p})`;
      const minus = `minus_di(${p})`;
      switch (type) {
        case "strong_trend":
          return `${ind}[-1] > 25`;
        case "weak_trend":
          return `${ind}[-1] < 20`;
        case "adx_level": {
          const op = params.adxOperator ?? ">";
          const level = params.adxLevel ?? 25;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.adxLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        case "di_bullish_cross":
          return `(${plus}[-1] > ${minus}[-1]) and (${plus}[-2] <= ${minus}[-2])`;
        case "di_bearish_cross":
          return `(${plus}[-1] < ${minus}[-1]) and (${plus}[-2] >= ${minus}[-2])`;
        case "plus_above_minus":
          return `${plus}[-1] > ${minus}[-1]`;
        default:
          return "";
      }
    }
    case "stochastic": {
      const fk = params.stochFastK ?? 5;
      const sk = params.stochSlowK ?? 3;
      const sd = params.stochSlowD ?? 3;
      const k = `stoch_k(${fk}, ${sk}, ${sd})`;
      const d = `stoch_d(${fk}, ${sk}, ${sd})`;
      switch (type) {
        case "overbought":
          return `${k}[-1] > 80`;
        case "oversold":
          return `${k}[-1] < 20`;
        case "k_cross_above_d":
          return `(${k}[-1] > ${d}[-1]) and (${k}[-2] <= ${d}[-2])`;
        case "k_cross_below_d":
          return `(${k}[-1] < ${d}[-1]) and (${k}[-2] >= ${d}[-2])`;
        case "k_level": {
          const op = params.stochOperator ?? ">";
          const level = params.stochLevel ?? 80;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${k}[-1]`, level, params.stochLevel2 ?? level);
          return `${k}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "mfi": {
      const p = params.mfiPeriod ?? 14;
      const ind = `mfi(${p})`;
      switch (type) {
        case "overbought":
          return `${ind}[-1] > 80`;
        case "oversold":
          return `${ind}[-1] < 20`;
        case "mfi_level": {
          const op = params.mfiOperator ?? ">";
          const level = params.mfiLevel ?? 80;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.mfiLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        case "cross_above_level": {
          const level = params.mfiLevel ?? 80;
          return `(${ind}[-1] > ${level}) and (${ind}[-2] <= ${level})`;
        }
        case "cross_below_level": {
          const level = params.mfiLevel ?? 80;
          return `(${ind}[-1] < ${level}) and (${ind}[-2] >= ${level})`;
        }
        default:
          return "";
      }
    }
    case "cmo": {
      const p = params.cmoPeriod ?? 14;
      const ind = `cmo(${p})`;
      switch (type) {
        case "overbought":
          return `${ind}[-1] > 50`;
        case "oversold":
          return `${ind}[-1] < -50`;
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "cmo_level": {
          const op = params.cmoOperator ?? ">";
          const level = params.cmoLevel ?? 50;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.cmoLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "momentum": {
      const p = params.momPeriod ?? 10;
      const ind = `mom(${p})`;
      switch (type) {
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "mom_level": {
          const op = params.momOperator ?? ">";
          const level = params.momLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.momLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "aroon": {
      const p = params.aroonPeriod ?? 14;
      const ind = `aroon_osc(${p})`;
      switch (type) {
        case "above_zero":
          return `${ind}[-1] > 0`;
        case "below_zero":
          return `${ind}[-1] < 0`;
        case "cross_above_zero":
          return `(${ind}[-1] > 0) and (${ind}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${ind}[-1] < 0) and (${ind}[-2] >= 0)`;
        case "strong_up":
          return `${ind}[-1] > 50`;
        case "strong_down":
          return `${ind}[-1] < -50`;
        case "aroon_level": {
          const op = params.aroonOperator ?? ">";
          const level = params.aroonLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${ind}[-1]`, level, params.aroonLevel2 ?? level);
          return `${ind}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "percent_rank": {
      // percent_rank(timeperiod)[-1] is 0–100: the % of the previous N bars
      // whose value was <= the current value. Rank a non-price source (ATR%,
      // Volume, distance-from-MA) via maInputSource — the recommended use.
      const lookback = params.prLookback ?? 252;
      const pr = `percent_rank(timeperiod=${lookback}${sourceInputArg(params)})`;
      switch (type) {
        case "pr_overbought":
          return `${pr}[-1] > 80`;
        case "pr_oversold":
          return `${pr}[-1] < 20`;
        case "pr_level": {
          const op = params.prOperator ?? ">";
          const level = params.prLevel ?? 80;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${pr}[-1]`, level, params.prLevel2 ?? level);
          return `${pr}[-1] ${op} ${level}`;
        }
        case "pr_cross_above_level": {
          const level = params.prLevel ?? 80;
          return `(${pr}[-1] > ${level}) and (${pr}[-2] <= ${level})`;
        }
        case "pr_cross_below_level": {
          const level = params.prLevel ?? 20;
          return `(${pr}[-1] < ${level}) and (${pr}[-2] >= ${level})`;
        }
        case "pr_value":
          return `${pr}[-1]`;
        default:
          return "";
      }
    }
    case "percentile": {
      // percentile(timeperiod, percentile)[-1] is the value (in source units)
      // marking the Nth percentile of the lookback window. The source is BOTH
      // the band input and the comparison operand, so with a non-Close source
      // the signal reads "source vs its own percentile band".
      const lookback = params.pctlLookback ?? 252;
      const src = params.maInputSource ?? "Close";
      const ref = maSourceRef(src, params);
      const inputArg = src !== "Close" ? `, input=${ref}` : "";
      const method = params.pctlMethod ?? "linear";
      const methodArg = method === "nearest" ? `, method='nearest'` : "";
      const pctile = params.pctlPercentile ?? 80;
      const band = `percentile(timeperiod=${lookback}, percentile=${pctile}${inputArg}${methodArg})`;
      switch (type) {
        case "pctl_price_above_upper":
          return `${ref}[-1] > ${band}[-1]`;
        case "pctl_price_below_lower":
          return `${ref}[-1] < ${band}[-1]`;
        case "pctl_price_cross_above_upper":
          return `(${ref}[-1] > ${band}[-1]) and (${ref}[-2] <= ${band}[-2])`;
        case "pctl_price_cross_below_lower":
          return `(${ref}[-1] < ${band}[-1]) and (${ref}[-2] >= ${band}[-2])`;
        case "pctl_value":
          return `${band}[-1]`;
        default:
          return "";
      }
    }
    case "rolling_median": {
      // Robust location: source vs its own rolling median (a single spike can't
      // drag the median the way it drags an SMA). Source is both operand + input.
      const lookback = params.rmedLookback ?? 20;
      const src = params.maInputSource ?? "Close";
      const ref = maSourceRef(src, params);
      const inputArg = src !== "Close" ? `, input=${ref}` : "";
      const band = `rolling_median(timeperiod=${lookback}${inputArg})`;
      switch (type) {
        case "rmed_above":
          return `${ref}[-1] > ${band}[-1]`;
        case "rmed_below":
          return `${ref}[-1] < ${band}[-1]`;
        case "rmed_cross_above":
          return `(${ref}[-1] > ${band}[-1]) and (${ref}[-2] <= ${band}[-2])`;
        case "rmed_cross_below":
          return `(${ref}[-1] < ${band}[-1]) and (${ref}[-2] >= ${band}[-2])`;
        case "rmed_value":
          return `${band}[-1]`;
        default:
          return "";
      }
    }
    case "mad": {
      // Median absolute deviation — robust dispersion, in source units.
      const lookback = params.madLookback ?? 20;
      const m = `mad(timeperiod=${lookback}${sourceInputArg(params)})`;
      switch (type) {
        case "mad_compare": {
          const op = params.madOperator ?? ">";
          const level = params.madLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${m}[-1]`, level, params.madLevel2 ?? level);
          return `${m}[-1] ${op} ${level}`;
        }
        case "mad_value":
          return `${m}[-1]`;
        default:
          return "";
      }
    }
    case "robust_zscore": {
      // (x − median) / (1.4826·MAD) — outlier-resistant drop-in for zscore.
      const inner = maSourceRef(params.maInputSource ?? "Close", params);
      const lookback = params.rzLookback ?? 20;
      const z = `robust_zscore(${inner}, lookback=${lookback})`;
      const level = params.rzLevel ?? 2;
      switch (type) {
        case "rz_cross_above":
          return `(${z}[-1] > ${level}) and (${z}[-2] <= ${level})`;
        case "rz_cross_below":
          return `(${z}[-1] < ${level}) and (${z}[-2] >= ${level})`;
        case "rz_compare": {
          const op = params.rzOperator ?? ">";
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${z}[-1]`, level, params.rzLevel2 ?? -level);
          return `${z}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "skew": {
      // Rolling population skewness: >0 upside tail longer, <0 downside.
      const lookback = params.skewLookback ?? 20;
      const s = `skew(timeperiod=${lookback}${sourceInputArg(params)})`;
      switch (type) {
        case "skew_positive":
          return `${s}[-1] > 0`;
        case "skew_negative":
          return `${s}[-1] < 0`;
        case "skew_level": {
          const op = params.skewOperator ?? ">";
          const level = params.skewLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${s}[-1]`, level, params.skewLevel2 ?? level);
          return `${s}[-1] ${op} ${level}`;
        }
        case "skew_value":
          return `${s}[-1]`;
        default:
          return "";
      }
    }
    case "kurtosis": {
      // Rolling EXCESS kurtosis (0 = normal, >0 = fat tails → σ-bands understate).
      const lookback = params.kurtLookback ?? 20;
      const k = `kurtosis(timeperiod=${lookback}${sourceInputArg(params)})`;
      switch (type) {
        case "kurt_high":
          return `${k}[-1] > ${params.kurtLevel ?? 1}`;
        case "kurt_low":
          return `${k}[-1] < 0`;
        case "kurt_level": {
          const op = params.kurtOperator ?? ">";
          const level = params.kurtLevel ?? 1;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${k}[-1]`, level, params.kurtLevel2 ?? level);
          return `${k}[-1] ${op} ${level}`;
        }
        case "kurt_value":
          return `${k}[-1]`;
        default:
          return "";
      }
    }
    case "winsor_zscore": {
      // Z-score after clipping the window's tails to [limit, 1−limit] quantiles.
      const inner = maSourceRef(params.maInputSource ?? "Close", params);
      const lookback = params.wzLookback ?? 20;
      const limit = params.wzLimit ?? 0.05;
      const z = `winsor_zscore(${inner}, lookback=${lookback}, limit=${limit})`;
      const level = params.wzLevel ?? 2;
      switch (type) {
        case "wz_cross_above":
          return `(${z}[-1] > ${level}) and (${z}[-2] <= ${level})`;
        case "wz_cross_below":
          return `(${z}[-1] < ${level}) and (${z}[-2] >= ${level})`;
        case "wz_compare": {
          const op = params.wzOperator ?? ">";
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${z}[-1]`, level, params.wzLevel2 ?? -level);
          return `${z}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "entropy": {
      // Normalized rolling Shannon entropy (0 = ordered, 1 = disordered).
      const lookback = params.entLookback ?? 20;
      const bins = params.entBins ?? 8;
      const e = `entropy(timeperiod=${lookback}, bins=${bins}${sourceInputArg(params)})`;
      switch (type) {
        case "ent_high":
          return `${e}[-1] > ${params.entLevel ?? 0.8}`;
        case "ent_low":
          return `${e}[-1] < ${params.entLevel ?? 0.2}`;
        case "ent_level": {
          const op = params.entOperator ?? ">";
          const level = params.entLevel ?? 0.8;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${e}[-1]`, level, params.entLevel2 ?? level);
          return `${e}[-1] ${op} ${level}`;
        }
        case "ent_value":
          return `${e}[-1]`;
        default:
          return "";
      }
    }
    case "coppock": {
      const wma = params.coppockWma ?? 10;
      const roc1 = params.coppockRoc1 ?? 14;
      const roc2 = params.coppockRoc2 ?? 11;
      const c = `coppock(${wma}, ${roc1}, ${roc2})`;
      switch (type) {
        case "above_zero":
          return `${c}[-1] > 0`;
        case "below_zero":
          return `${c}[-1] < 0`;
        case "cross_above_zero":
          return `(${c}[-1] > 0) and (${c}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${c}[-1] < 0) and (${c}[-2] >= 0)`;
        case "rising":
          return `${c}[-1] > ${c}[-2]`;
        case "falling":
          return `${c}[-1] < ${c}[-2]`;
        default:
          return "";
      }
    }
    case "elder_ray": {
      const p = params.elderPeriod ?? 13;
      const bull = `elder_bull(${p})`;
      const bear = `elder_bear(${p})`;
      switch (type) {
        case "bull_positive":
          return `${bull}[-1] > 0`;
        case "bull_negative":
          return `${bull}[-1] < 0`;
        case "bear_positive":
          return `${bear}[-1] > 0`;
        case "bear_negative":
          return `${bear}[-1] < 0`;
        case "bull_rising":
          return `${bull}[-1] > ${bull}[-2]`;
        case "bear_rising":
          return `${bear}[-1] > ${bear}[-2]`;
        case "buy_setup":
          return `(${bear}[-1] < 0) and (${bear}[-1] > ${bear}[-2])`;
        case "sell_setup":
          return `(${bull}[-1] > 0) and (${bull}[-1] < ${bull}[-2])`;
        default:
          return "";
      }
    }
    case "klinger": {
      const f = params.klingerFast ?? 34;
      const s = params.klingerSlow ?? 55;
      const sg = params.klingerSignal ?? 13;
      const kvo = `klinger(${f}, ${s})`;
      const sig = `klinger_signal(${f}, ${s}, ${sg})`;
      switch (type) {
        case "above_zero":
          return `${kvo}[-1] > 0`;
        case "below_zero":
          return `${kvo}[-1] < 0`;
        case "cross_above_zero":
          return `(${kvo}[-1] > 0) and (${kvo}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${kvo}[-1] < 0) and (${kvo}[-2] >= 0)`;
        case "signal_bullish":
          return `(${kvo}[-1] > ${sig}[-1]) and (${kvo}[-2] <= ${sig}[-2])`;
        case "signal_bearish":
          return `(${kvo}[-1] < ${sig}[-1]) and (${kvo}[-2] >= ${sig}[-2])`;
        default:
          return "";
      }
    }
    case "td_demarker": {
      const p = params.demarkerPeriod ?? 13;
      const ob = params.demarkerOverbought ?? 0.7;
      const os = params.demarkerOversold ?? 0.3;
      const d = `td_demarker(${p})`;
      switch (type) {
        case "overbought":
          return `${d}[-1] > ${ob}`;
        case "oversold":
          return `${d}[-1] < ${os}`;
        case "cross_up":
          return `(${d}[-1] > ${os}) and (${d}[-2] <= ${os})`;
        case "cross_down":
          return `(${d}[-1] < ${ob}) and (${d}[-2] >= ${ob})`;
        default:
          return "";
      }
    }
    case "td_rei": {
      const p = params.reiPeriod ?? 5;
      const ob = params.reiOverbought ?? 40;
      const os = params.reiOversold ?? -40;
      // DeMark's range filter is td_rei's default; "off" counts every bar, as Charts' TD REI does by default.
      const r = params.reiFilter === "off" ? `td_rei(${p}, filter='off')` : `td_rei(${p})`;
      switch (type) {
        case "overbought":
          return `${r}[-1] > ${ob}`;
        case "oversold":
          return `${r}[-1] < ${os}`;
        case "cross_above_zero":
          return `(${r}[-1] > 0) and (${r}[-2] <= 0)`;
        case "cross_below_zero":
          return `(${r}[-1] < 0) and (${r}[-2] >= 0)`;
        default:
          return "";
      }
    }
    case "td_sequential": {
      const setup = `td_setup`;
      const perf = `td_perfection`;
      // The 13th needs bar 8's close (DeMark) unless "off": Charts' TD Sequential's 13th bar setting.
      const cdStd = params.seqDeferral === "off" ? `td_countdown(flavor='standard', deferral='off')` : `td_countdown(flavor='standard')`;
      const cdAgg = `td_countdown(flavor='aggressive')`;
      const nSetup = params.seqSetupCount ?? 8;
      const nCd = params.seqCountdownCount ?? 12;
      switch (type) {
        case "buy_setup":
          return `(${setup}[-1] == 9) and (${setup}[-2] != 9)`;
        case "sell_setup":
          return `(${setup}[-1] == -9) and (${setup}[-2] != -9)`;
        case "buy_setup_perfected":
          return `${perf}[-1] == 1`;
        case "sell_setup_perfected":
          return `${perf}[-1] == -1`;
        case "bearish_flip":
          return `${setup}[-1] == 1`;
        case "bullish_flip":
          return `${setup}[-1] == -1`;
        case "buy_countdown":
          return `(${cdStd}[-1] == 13) and (${cdStd}[-2] != 13)`;
        case "sell_countdown":
          return `(${cdStd}[-1] == -13) and (${cdStd}[-2] != -13)`;
        case "buy_countdown_aggressive":
          return `(${cdAgg}[-1] == 13) and (${cdAgg}[-2] != 13)`;
        case "sell_countdown_aggressive":
          return `(${cdAgg}[-1] == -13) and (${cdAgg}[-2] != -13)`;
        case "buy_setup_reaches":
          return `${setup}[-1] == ${nSetup}`;
        case "sell_setup_reaches":
          return `${setup}[-1] == -${nSetup}`;
        case "buy_countdown_reaches":
          return `(${cdStd}[-1] == ${nCd}) and (${cdStd}[-2] != ${nCd})`;
        case "sell_countdown_reaches":
          return `(${cdStd}[-1] == -${nCd}) and (${cdStd}[-2] != -${nCd})`;
        default:
          return "";
      }
    }
    case "td_tdst": {
      // The setup bars' own high and low unless true range (the prior close counts), as Charts' TDST by default.
      const hl = params.tdstHL === "true_range" ? "(hl='true_range')" : "";
      const res = `tdst_resistance${hl}`;
      const sup = `tdst_support${hl}`;
      switch (type) {
        case "break_resistance":
          return `(Close[-1] > ${res}[-1]) and (Close[-2] <= ${res}[-2])`;
        case "break_support":
          return `(Close[-1] < ${sup}[-1]) and (Close[-2] >= ${sup}[-2])`;
        case "above_resistance":
          return `Close[-1] > ${res}[-1]`;
        case "below_support":
          return `Close[-1] < ${sup}[-1]`;
        default:
          return "";
      }
    }
    case "td_combo": {
      const combo = `td_combo`;
      const n = params.comboCount ?? 12;
      switch (type) {
        case "buy_combo":
          return `(${combo}[-1] == 13) and (${combo}[-2] != 13)`;
        case "sell_combo":
          return `(${combo}[-1] == -13) and (${combo}[-2] != -13)`;
        case "buy_combo_reaches":
          return `(${combo}[-1] == ${n}) and (${combo}[-2] != ${n})`;
        case "sell_combo_reaches":
          return `(${combo}[-1] == -${n}) and (${combo}[-2] != -${n})`;
        default:
          return "";
      }
    }
    case "hist_vol": {
      const period = params.hvPeriod ?? 20;
      const annual = params.hvAnnual ?? 252;
      const hv = `hist_vol(${period}, ${annual})`;
      switch (type) {
        case "hv_rising":
          return `${hv}[-1] > ${hv}[-2]`;
        case "hv_falling":
          return `${hv}[-1] < ${hv}[-2]`;
        case "hv_level": {
          const op = params.hvOperator ?? ">";
          const level = params.hvLevel ?? 30;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${hv}[-1]`, level, params.hvLevel2 ?? level);
          return `${hv}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "bb_pctb": {
      const ind = `bb_percent_b(${params.pctbPeriod ?? 20}, ${params.pctbStd ?? 2})`;
      switch (type) {
        case "pctb_below_lower":
          return `${ind}[-1] < 0`;
        case "pctb_above_upper":
          return `${ind}[-1] > 1`;
        case "pctb_level":
          return levelCompare(ind, params.pctbOperator ?? "<", params.pctbLevel ?? 0.2, params.pctbLevel2);
        default:
          return "";
      }
    }
    case "bb_width": {
      const ind = `bb_width(${params.bbwPeriod ?? 20}, ${params.bbwStd ?? 2})`;
      switch (type) {
        case "bbw_rising":
          return `${ind}[-1] > ${ind}[-2]`;
        case "bbw_falling":
          return `${ind}[-1] < ${ind}[-2]`;
        case "bbw_level":
          return levelCompare(ind, params.bbwOperator ?? "<", params.bbwLevel ?? 10, params.bbwLevel2);
        default:
          return "";
      }
    }
    case "drawdown": {
      const ind = `drawdown(${params.ddWindow ?? 252})`;
      switch (type) {
        case "dd_at_high":
          return `${ind}[-1] >= 0`;
        case "dd_level":
          return levelCompare(ind, params.ddOperator ?? "<", params.ddLevel ?? -20, params.ddLevel2);
        default:
          return "";
      }
    }
    case "eff_ratio": {
      const ind = `efficiency_ratio(${params.erPeriod ?? 20})`;
      switch (type) {
        case "er_trending":
          return `${ind}[-1] > 0.3`;
        case "er_level":
          return levelCompare(ind, params.erOperator ?? ">", params.erLevel ?? 0.5, params.erLevel2);
        default:
          return "";
      }
    }
    case "vhf": {
      const ind = `vhf(${params.vhfPeriod ?? 28})`;
      switch (type) {
        case "vhf_trending":
          return `${ind}[-1] > 0.35`;
        case "vhf_ranging":
          return `${ind}[-1] < 0.35`;
        case "vhf_level":
          return levelCompare(ind, params.vhfOperator ?? ">", params.vhfLevel ?? 0.35, params.vhfLevel2);
        default:
          return "";
      }
    }
    case "minmax": {
      const ind = `minmax_norm(${params.mmWindow ?? 63})`;
      switch (type) {
        case "mm_high":
          return `${ind}[-1] >= 80`;
        case "mm_low":
          return `${ind}[-1] <= 20`;
        case "mm_level":
          return levelCompare(ind, params.mmOperator ?? ">", params.mmLevel ?? 50, params.mmLevel2);
        default:
          return "";
      }
    }
    case "iqr_pos": {
      const ind = `iqr_position(${params.iqrWindow ?? 63})`;
      switch (type) {
        case "iqr_above_q3":
          return `${ind}[-1] > 100`;
        case "iqr_below_q1":
          return `${ind}[-1] < 0`;
        case "iqr_level":
          return levelCompare(ind, params.iqrOperator ?? ">", params.iqrLevel ?? 150, params.iqrLevel2);
        default:
          return "";
      }
    }
    case "rank_roc": {
      const ind = `rank_roc(${params.rrWindow ?? 63}, ${params.rrLookback ?? 10})`;
      switch (type) {
        case "rr_rising":
          return `${ind}[-1] > 0`;
        case "rr_falling":
          return `${ind}[-1] < 0`;
        case "rr_level":
          return levelCompare(ind, params.rrOperator ?? ">", params.rrLevel ?? 30, params.rrLevel2);
        default:
          return "";
      }
    }
    case "pctl_disp": {
      const ind = `pctl_dispersion(${params.pdWindow ?? 63}, ${params.pdUpper ?? 90}, ${params.pdLower ?? 10})`;
      switch (type) {
        case "pd_rising":
          return `${ind}[-1] > ${ind}[-2]`;
        case "pd_falling":
          return `${ind}[-1] < ${ind}[-2]`;
        case "pd_level":
          return levelCompare(ind, params.pdOperator ?? "<", params.pdLevel ?? 10, params.pdLevel2);
        default:
          return "";
      }
    }
    case "persistence": {
      const ind = `band_persistence(${params.psWindow ?? 63}, ${params.psPct ?? 20})`;
      switch (type) {
        case "ps_high":
          return `${ind}[-1] >= 5`;
        case "ps_low":
          return `${ind}[-1] <= -5`;
        case "ps_level":
          return levelCompare(ind, params.psOperator ?? ">=", params.psLevel ?? 10, params.psLevel2);
        default:
          return "";
      }
    }
    case "reg_slope": {
      const w = params.rslWindow ?? 63;
      const ind = `reg_slope(${w})`;
      switch (type) {
        case "rsl_up":
          return `${ind}[-1] > 0`;
        case "rsl_down":
          return `${ind}[-1] < 0`;
        case "rsl_level":
          return levelCompare(ind, params.rslOperator ?? ">", params.rslLevel ?? 20, params.rslLevel2);
        case "rsl_fit":
          return `reg_r2(${w})[-1] >= 0.7`;
        default:
          return "";
      }
    }
    case "reg_resid": {
      const ind = `reg_residual(${params.resWindow ?? 63})`;
      switch (type) {
        case "res_above":
          return `${ind}[-1] > 0`;
        case "res_below":
          return `${ind}[-1] < 0`;
        case "res_level":
          return levelCompare(ind, params.resOperator ?? "<", params.resLevel ?? -5, params.resLevel2);
        default:
          return "";
      }
    }
    case "hurst": {
      const ind = `hurst(${params.hurstWindow ?? 252})`;
      switch (type) {
        case "hurst_trending":
          return `${ind}[-1] > 0.5`;
        case "hurst_reverting":
          return `${ind}[-1] < 0.5`;
        case "hurst_level":
          return levelCompare(ind, params.hurstOperator ?? ">", params.hurstLevel ?? 0.6, params.hurstLevel2);
        default:
          return "";
      }
    }
    case "half_life": {
      const ind = `half_life(${params.hlfWindow ?? 126})`;
      switch (type) {
        case "hlf_fast":
          return `${ind}[-1] < 20`;
        case "hlf_level":
          return levelCompare(ind, params.hlfOperator ?? "<", params.hlfLevel ?? 30, params.hlfLevel2);
        default:
          return "";
      }
    }
    case "autocorr": {
      // The engine needs 5 pairs (window − lag); Charts draws nothing with fewer.
      const lag = params.acLag ?? 6;
      const w = Math.max(params.acWindow ?? 63, lag + 5);
      const src = params.acSource ?? "returns";
      const rsi = params.acRsiPeriod ?? 14;
      const extra = src === "returns" ? "" : `, source='${src}'${rsi !== 14 ? `, rsi_period=${rsi}` : ""}`;
      const ind = `autocorr(${lag}, ${w}${extra})`;
      // Charts' 95% band for white noise: ±1.96 ÷ √(window − lag).
      const band = Math.round((1.96 / Math.sqrt(w - lag)) * 100) / 100;
      switch (type) {
        case "ac_reversal":
          return `${ind}[-1] < ${-band}`;
        case "ac_momentum":
          return `${ind}[-1] > ${band}`;
        case "ac_level":
          return levelCompare(ind, params.acOperator ?? "<", params.acLevel ?? -0.2, params.acLevel2);
        default:
          return "";
      }
    }
    case "trend_template": {
      // The frame's averages (daily 50/150/200, weekly 10/30/40, monthly 3/7/10); a setting at its default is left out.
      const extra = [
        (params.ttAboveLow ?? 30) !== 30 ? `above_low=${params.ttAboveLow}` : "",
        (params.ttWithinHigh ?? 25) !== 25 ? `within_high=${params.ttWithinHigh}` : "",
        (params.ttSlopeMonths ?? 1) !== 1 ? `slope_months=${params.ttSlopeMonths}` : "",
      ].filter(Boolean);
      const ind = `trend_template(${[`frame='${params.ttFrame ?? "daily"}'`, ...extra].join(", ")})`;
      switch (type) {
        case "tt_all":
          return `${ind}[-1] >= 7`;
        case "tt_reached":
          return `(${ind}[-1] >= 7) and (${ind}[-2] < 7)`;
        case "tt_level":
          return levelCompare(ind, params.ttOperator ?? ">=", params.ttLevel ?? 6, params.ttLevel2);
        default:
          return "";
      }
    }
    case "heikin_ashi": {
      // The engine's ha_* are Charts' Heikin-Ashi candles, smoothing included (keywords only: no smoothing writes none).
      const smooth = params.haSmooth ?? "none";
      const args = smooth === "none" ? "" : `smooth='${smooth}', period=${params.haPeriod ?? 10}`;
      const n = Math.max(1, Math.round(params.haStreak ?? 3));
      switch (type) {
        case "ha_green":
          return `ha_color(${args})[-1] > 0`;
        case "ha_red":
          return `ha_color(${args})[-1] < 0`;
        case "ha_turned_green":
          return `ha_flip(${args})[-1] > 0`;
        case "ha_turned_red":
          return `ha_flip(${args})[-1] < 0`;
        case "ha_streak_green":
          return `ha_streak(${args})[-1] >= ${n}`;
        case "ha_streak_red":
          return `ha_streak(${args})[-1] <= -${n}`;
        default:
          return "";
      }
    }
    case "fibonacci": {
      const lb = Math.max(2, Math.round(params.fibLookback ?? 252));
      switch (type) {
        case "fib_up":
          return `fib_direction(${lb})[-1] > 0`;
        case "fib_down":
          return `fib_direction(${lb})[-1] < 0`;
        case "fib_golden":
          return buildBetweenExpr(`fib_depth(${lb})[-1]`, 50, 61.8);
        case "fib_depth_level":
          return levelCompare(`fib_depth(${lb})`, params.fibOperator ?? ">=", params.fibLevel ?? 61.8, params.fibLevel2);
        case "fib_nearest": {
          const r = Number(params.fibRatio ?? "0.618");
          return FIB_RATIOS.includes(r) ? `fib_nearest(${lb})[-1] == ${r}` : "";
        }
        default:
          return "";
      }
    }
    case "major_levels": {
      const args = `${params.majorMinTurns ?? 2}, ${params.majorYears ?? 5}, ${params.majorSwingAtr ?? 0}`;
      switch (type) {
        case "major_near_support":
          return `major_support_pct(${args})[-1] <= ${params.majorPct ?? 2}`;
        case "major_near_resistance":
          return `major_resistance_pct(${args})[-1] <= ${params.majorPct ?? 2}`;
        case "major_room_up":
          return `major_updown(${args})[-1] >= ${params.majorRatio ?? 2}`;
        default:
          return "";
      }
    }
    case "kalman_trend": {
      const w = params.ktWindow ?? 60;
      const b = params.ktBand ?? 2;
      const pct = params.ktPct ?? 2;
      switch (type) {
        case "kt_above_trend":
          return `Close[-1] / kalman_trend(${w})[-1] * 100 - 100 >= ${pct}`;
        case "kt_below_trend":
          return `Close[-1] / kalman_trend(${w})[-1] * 100 - 100 <= -${pct}`;
        case "kt_above_upper":
          return `Close[-1] > kalman_trend_upper(${w}, ${b})[-1]`;
        case "kt_below_lower":
          return `Close[-1] < kalman_trend_lower(${w}, ${b})[-1]`;
        case "kt_rising":
          return `kalman_trend_slope(${w})[-1] > 0`;
        case "kt_falling":
          return `kalman_trend_slope(${w})[-1] < 0`;
        default:
          return "";
      }
    }
    case "trendlines_v2": {
      const args = `${params.tl2Period ?? 20}, ${params.tl2Pivots ?? 3}`;
      switch (type) {
        case "tl2_break_up":
          return `trendlines_v2_break_up(${args})[-1] > 0`;
        case "tl2_break_down":
          return `trendlines_v2_break_down(${args})[-1] > 0`;
        case "tl2_near_support":
          return `trendlines_v2_support_pct(${args})[-1] <= ${params.tl2Pct ?? 2}`;
        case "tl2_near_resistance":
          return `trendlines_v2_resistance_pct(${args})[-1] <= ${params.tl2Pct ?? 2}`;
        default:
          return "";
      }
    }
    case "harsi_mtf": {
      const fn = params.harsiDecFrame === "weekly" ? "harsi_week_decile" : "harsi_decile";
      const ind = `${fn}(${params.harsiDecPeriod ?? 7}, ${params.harsiDecMinHistory ?? 252})`;
      switch (type) {
        case "harsi_decile_high":
          return `${ind}[-1] >= ${params.harsiDecLevel ?? 9}`;
        case "harsi_decile_low":
          return `${ind}[-1] <= ${params.harsiDecLevel ?? 2}`;
        default:
          return "";
      }
    }
    case "bases": {
      const args = `${params.baseMinBars ?? 126}, ${params.baseTightness ?? 50}, ${params.baseMaxHeight ?? 40}`;
      switch (type) {
        case "base_in":
          return `base_open(${args})[-1] > 0`;
        case "base_long":
          return `base_bars(${args})[-1] >= ${params.baseLength ?? 252}`;
        case "base_near_top":
          return `base_top_pct(${args})[-1] <= ${params.basePct ?? 2}`;
        case "base_near_bottom":
          return `base_bottom_pct(${args})[-1] <= ${params.basePct ?? 2}`;
        case "base_break_up":
          return `base_break(${args})[-1] > 0`;
        case "base_break_down":
          return `base_break(${args})[-1] < 0`;
        default:
          return "";
      }
    }
    case "cusum": {
      const args = `${params.cusumK ?? 0.5}, ${params.cusumH ?? 5}, ${params.cusumBase ?? 100}`;
      switch (type) {
        case "cusum_mean_up":
          return `cusum_mean(${args})[-1] > 0`;
        case "cusum_mean_down":
          return `cusum_mean(${args})[-1] < 0`;
        case "cusum_vol_up":
          return `cusum_vol(${args})[-1] > 0`;
        case "cusum_vol_down":
          return `cusum_vol(${args})[-1] < 0`;
        default:
          return "";
      }
    }
    case "frac_diff": {
      // At a small d the line keeps the price's level, so it is read against itself: a level means something on one stock.
      const ind = `frac_diff(${params.fdD ?? 0.4})`;
      const back = -1 - Math.max(1, Math.round(params.fdBars ?? 5));
      switch (type) {
        case "fd_rising":
          return `${ind}[-1] > ${ind}[${back}]`;
        case "fd_falling":
          return `${ind}[-1] < ${ind}[${back}]`;
        case "fd_level":
          return levelCompare(ind, params.fdOperator ?? ">", params.fdLevel ?? 0.3, params.fdLevel2);
        default:
          return "";
      }
    }
    case "squeeze": {
      const bb = params.sqBbLength ?? 20;
      const bbm = params.sqBbMult ?? 2;
      const kc = params.sqKcLength ?? 20;
      const kcm = params.sqKcMult ?? 1.5;
      const args = `bb_length=${bb}, bb_mult=${bbm}, kc_length=${kc}, kc_mult=${kcm}`;
      const on = `squeeze_on(${args})`;
      const off = `squeeze_off(${args})`;
      const mom = `squeeze_momentum(kc_length=${kc})`;
      switch (type) {
        case "squeeze_on":
          return `${on}[-1] == 1`;
        case "squeeze_off":
          return `${off}[-1] == 1`;
        case "squeeze_fired":
          return `(${on}[-2] == 1) and (${on}[-1] == 0)`;
        case "momentum_positive":
          return `${mom}[-1] > 0`;
        case "momentum_negative":
          return `${mom}[-1] < 0`;
        case "momentum_rising":
          return `${mom}[-1] > ${mom}[-2]`;
        case "momentum_falling":
          return `${mom}[-1] < ${mom}[-2]`;
        default:
          return "";
      }
    }
    case "indicator_cross": {
      const left = buildTransformOperand(params.crossLeftInd ?? "RSI", params.crossLeftPeriod);
      const right =
        (params.crossRightMode ?? "value") === "value"
          ? `${params.crossRightValue ?? 0}`
          : buildTransformOperand(params.crossRightInd ?? "SMA", params.crossRightPeriod);
      const fn =
        type === "cross_above" ? "crossover" : type === "cross_below" ? "crossunder" : "cross";
      return `${fn}(${left}, ${right})[-1] == 1`;
    }
    case "rolling_extreme": {
      const src = buildTransformOperand(params.reInd ?? "Close", params.rePeriod);
      const look = params.reLookback ?? 20;
      const hi = `highest(${src}, ${look})`;
      const lo = `lowest(${src}, ${look})`;
      switch (type) {
        case "at_high":
          return `${src}[-1] >= ${hi}[-1]`;
        case "at_low":
          return `${src}[-1] <= ${lo}[-1]`;
        case "breakout_high":
          return `${src}[-1] > ${hi}[-2]`;
        case "breakdown_low":
          return `${src}[-1] < ${lo}[-2]`;
        default:
          return "";
      }
    }
    case "indicator_trend": {
      const src = buildTransformOperand(params.itInd ?? "RSI", params.itPeriod);
      const len = params.itLength ?? 3;
      switch (type) {
        case "rising":
          return `rising(${src}, ${len})[-1] == 1`;
        case "falling":
          return `falling(${src}, ${len})[-1] == 1`;
        case "slope_up":
          return `slope(${src}, ${len})[-1] > 0`;
        case "slope_down":
          return `slope(${src}, ${len})[-1] < 0`;
        case "change_level": {
          const chg = `change(${src}, ${len})`;
          const op = params.itOperator ?? ">";
          const level = params.itLevel ?? 0;
          if (op === BETWEEN_OPERATOR)
            return buildBetweenExpr(`${chg}[-1]`, level, params.itLevel2 ?? level);
          return `${chg}[-1] ${op} ${level}`;
        }
        default:
          return "";
      }
    }
    case "arithmetic": {
      const left = buildTransformOperand(params.arithLeftInd ?? "Close", params.arithLeftPeriod);
      const op = params.arithOp ?? "-";
      const rightExpr =
        (params.arithRightMode ?? "indicator") === "value"
          ? `${params.arithRightValue ?? 0}`
          : `${buildTransformOperand(params.arithRightInd ?? "SMA", params.arithRightPeriod)}[-1]`;
      const spread = `${left}[-1] ${op} ${rightExpr}`;
      const cmp = params.arithCmpOperator ?? ">";
      const level = params.arithLevel ?? 0;
      if (cmp === BETWEEN_OPERATOR)
        return buildBetweenExpr(spread, level, params.arithLevel2 ?? level);
      return `${spread} ${cmp} ${level}`;
    }
    case "indicator_response": {
      // ind_*(input, history, reversal): how price is responding to the
      // indicator's current leg versus comparable past legs of the same stock.
      const src = buildTransformOperand(params.irInd ?? "HARSI RSI", params.irPeriod);
      const history = params.irHistory ?? 500;
      const reversal = params.irReversal ?? 0;
      const args = reversal > 0 ? `${src}, ${history}, ${reversal}` : `${src}, ${history}`;
      const op = params.irOperator ?? "<";
      const cmp = (expr: string, dflt: number) => {
        const level = params.irLevel ?? dflt;
        return op === BETWEEN_OPERATOR
          ? buildBetweenExpr(expr, level, params.irLevel2 ?? level)
          : `${expr} ${op} ${level}`;
      };
      switch (type) {
        case "response_pctile":
          return cmp(`ind_response_pctile(${args})[-1]`, 20);
        case "response_ratio":
          return cmp(`ind_response_ratio(${args})[-1]`, 0.5);
        case "leg_price_pct":
          return cmp(`ind_leg_price_pct(${args})[-1]`, 0);
        case "leg_move":
          return cmp(`ind_leg_move(${args})[-1]`, 10);
        case "leg_analogs":
          return cmp(`ind_leg_analogs(${args})[-1]`, 5);
        case "leg_up":
          return `ind_leg_dir(${args})[-1] == 1`;
        case "leg_down":
          return `ind_leg_dir(${args})[-1] == -1`;
        default:
          return "";
      }
    }
    case "event_timing": {
      const left = buildTransformOperand(params.etLeftInd ?? "RSI", params.etLeftPeriod);
      const op = params.etOperator ?? "<";
      const count = params.etCount ?? 5;
      const cmp = (expr: string) =>
        op === BETWEEN_OPERATOR
          ? buildBetweenExpr(expr, count, params.etCount2 ?? count)
          : `${expr} ${op} ${count}`;
      switch (type) {
        case "bars_since_cross_above": {
          const right =
            (params.etRightMode ?? "value") === "value"
              ? `${params.etRightValue ?? 30}`
              : buildTransformOperand(params.etRightInd ?? "SMA", params.etRightPeriod);
          return cmp(`bars_since(crossover(${left}, ${right}))[-1]`);
        }
        case "bars_since_cross_below": {
          const right =
            (params.etRightMode ?? "value") === "value"
              ? `${params.etRightValue ?? 70}`
              : buildTransformOperand(params.etRightInd ?? "SMA", params.etRightPeriod);
          return cmp(`bars_since(crossunder(${left}, ${right}))[-1]`);
        }
        case "streak_rising":
          return cmp(`streak(rising(${left}, ${params.etTrendLength ?? 1}))[-1]`);
        case "streak_falling":
          return cmp(`streak(falling(${left}, ${params.etTrendLength ?? 1}))[-1]`);
        default:
          return "";
      }
    }
  }
  return "";
}

/**
 * Build backend conditions struct: { condition_1: { conditions: string[], combination_logic } }
 */
export function buildConditionsStruct(
  entries: ConditionEntry[],
  combinationLogic: "AND" | "OR"
): { [key: string]: { conditions: string[]; combination_logic: string } } {
  const expressions = entries
    .map(conditionEntryToExpression)
    .filter((s) => s.length > 0);
  if (expressions.length === 0) return {};
  return {
    condition_1: {
      conditions: expressions,
      combination_logic: combinationLogic,
    },
  };
}

/** Bars a year on an alert's timeframe, for a valuation's own history (hourly has no valuation). */
export function valuationBarsPerYear(timeframe: string | undefined): number {
  if (timeframe === "1wk" || timeframe === "weekly") return 52;
  if (timeframe === "1mo" || timeframe === "monthly") return 12;
  return 252;
}

/** A valuation condition (docs/valuation-alerts-and-lists-plan.md V3): always a comparison, never a bare value. The
 *  key is the engine's (shared/valuationKeys.ts); without one, or without the value a form compares with, nothing. */
export function valuationExpression(type: string, params: ConditionParams): string {
  const key = params.valKey?.trim() ?? "";
  if (!/^[a-z0-9_]+$/.test(key)) return "";
  const v = `valuation(key='${key}')`;
  const x = params.valValue;
  const own = params.valLookback ?? (params.valYears ?? 3) * 252;
  const avg = `sma(period=${params.valAvgBars ?? 200}, input=${v})`;
  const change = `roc(input=${v}, timeperiod=${params.valChangeBars ?? 20})`;
  switch (type) {
    case "val_above":
      return x != null ? `${v}[-1] > ${x}` : "";
    case "val_below":
      return x != null ? `${v}[-1] < ${x}` : "";
    case "val_cross_above":
      return x != null ? `(${v}[-1] > ${x}) and (${v}[-2] <= ${x})` : "";
    case "val_cross_below":
      return x != null ? `(${v}[-1] < ${x}) and (${v}[-2] >= ${x})` : "";
    case "val_above_avg":
      return `${v}[-1] > ${avg}[-1]`;
    case "val_below_avg":
      return `${v}[-1] < ${avg}[-1]`;
    case "val_z_above":
      return `zscore(input=${v}, lookback=${own})[-1] > ${params.valZ ?? 2}`;
    case "val_z_below":
      return `zscore(input=${v}, lookback=${own})[-1] < ${params.valZ ?? -2}`;
    case "val_pctile_above":
      return `percent_rank(input=${v}, timeperiod=${own})[-1] > ${params.valPctile ?? 80}`;
    case "val_pctile_below":
      return `percent_rank(input=${v}, timeperiod=${own})[-1] < ${params.valPctile ?? 20}`;
    case "val_change_above":
      return `${change}[-1] > ${params.valChangePct ?? 10}`;
    case "val_change_below":
      return `${change}[-1] < ${params.valChangePct ?? -10}`;
    default:
      return "";
  }
}

/**
 * Human-readable label for a condition entry (for ConditionRow display).
 */
export function conditionEntryLabel(entry: ConditionEntry): string {
  const expr = conditionEntryToExpression(entry);
  if (expr) return expr;
  if (entry.category === "rsi" && entry.type === "rsi_level")
    return "RSI at level (incomplete)";
  if (entry.category === "bollinger")
    return `Bollinger ${entry.type === "price_above_upper_band" ? "upper" : "lower"} band (incomplete)`;
  if (entry.category === "ma_slope_curve")
    return `MA Slope+Curvature: ${entry.type}`;
  const presetCategories: ConditionCategory[] = [
    "donchian", "pivot_sr", "ichimoku", "trend_magic", "supertrend", "sar",
    "obv_macd", "harsi", "harsi_charts", "ma_zscore", "ewo", "roc", "willr", "cci", "atr", "kalman_roc_stoch", "slow_stoch",
    "auto_trendline", "macd_sr",
    "kalman", "vwap", "keltner", "trix", "ppo", "ult_osc", "cmf", "chaikin_osc",
    "vortex", "choppiness", "fisher", "connors_rsi",
    "adx", "stochastic", "mfi", "cmo", "momentum", "aroon", "zscore", "cross_timeframe",
    "percent_rank", "percentile",
    "rolling_median", "mad", "robust_zscore", "skew", "kurtosis", "winsor_zscore", "entropy",
    "coppock", "elder_ray", "klinger", "hist_vol", "squeeze",
    "bb_pctb", "bb_width", "drawdown", "eff_ratio", "vhf",
    "minmax", "iqr_pos", "rank_roc", "pctl_disp", "persistence",
    "reg_slope", "reg_resid", "hurst", "half_life", "autocorr", "trend_template", "frac_diff", "heikin_ashi", "fibonacci", "cusum", "bases", "harsi_mtf", "major_levels", "kalman_trend", "trendlines_v2",
    "indicator_cross", "converging", "rolling_extreme", "indicator_trend", "arithmetic", "event_timing",
    "indicator_response",
    "td_demarker", "td_rei", "td_sequential", "td_tdst", "td_combo", "valuation",
  ];
  if (presetCategories.includes(entry.category)) {
    const expr = conditionEntryToExpression(entry);
    return expr || `${entry.category}: ${entry.type}`;
  }
  return `${entry.category} – ${entry.type}`;
}

export interface IndustryFilters {
  economies: string[];
  sectors: string[];
  subsectors: string[];
  industryGroups: string[];
  industries: string[];
  subindustries: string[];
}

export const emptyIndustryFilters: IndustryFilters = {
  economies: [],
  sectors: [],
  subsectors: [],
  industryGroups: [],
  industries: [],
  subindustries: [],
};

export interface EtfFilters {
  etfIssuers: string[];
  assetClasses: string[];
  etfFocuses: string[];
  etfNiches: string[];
}

export const emptyEtfFilters: EtfFilters = {
  etfIssuers: [],
  assetClasses: [],
  etfFocuses: [],
  etfNiches: [],
};

export type AssetType = "All" | "Stocks" | "ETFs" | "Futures";

export interface TimeframeGroup {
  id: string;
  timeframe: string;
  combinationLogic: "AND" | "OR";
  conditions: ConditionEntry[];
}

export interface AddAlertFormState {
  name: string;
  action: "Buy" | "Sell";
  isRatio: boolean;
  ticker: string;
  stockName: string;
  exchanges: string[];
  country: string;
  assetType: AssetType;
  industryFilters: IndustryFilters;
  etfFilters: EtfFilters;
  ticker1: string;
  ticker2: string;
  stockName1: string;
  stockName2: string;
  conditions: ConditionEntry[];
  combinationLogic: "AND" | "OR";
  timeframe: string;
  // Multi-timeframe (Task 3)
  enableMultiTimeframe: boolean;
  comparisonTimeframe: string;
  // Mixed timeframe (Spec 08)
  enableMixedTimeframe: boolean;
  timeframeGroups: TimeframeGroup[];
  interGroupLogic: "AND" | "OR";
}

/**
 * Serialize mixed-timeframe groups into the backend mixed_timeframe_params shape.
 */
export function buildMixedTimeframeParams(
  groups: TimeframeGroup[],
  interGroupLogic: "AND" | "OR"
): Record<string, unknown> {
  return {
    timeframe_groups: groups.map((g) => ({
      timeframe: g.timeframe,
      combination_logic: g.combinationLogic,
      conditions: g.conditions
        .map(conditionEntryToExpression)
        .filter((s) => s.length > 0),
    })),
    inter_group_logic: interGroupLogic,
  };
}

/** One item for bulk create: same conditions, different ticker. */
export interface BulkTickerItem {
  ticker: string;
  stockName: string;
}

/**
 * Generate an alert name from conditions (Task 6).
 * Extracts indicator names from condition expressions.
 */
export function generateAlertNameFromConditions(
  entries: ConditionEntry[],
  combinationLogic: "AND" | "OR"
): string {
  if (entries.length === 0) return "";
  const names = entries.map((e) => {
    const { category, type, params } = e;
    switch (category) {
      case "price":
        return type.replace(/_/g, " ");
      case "moving_average":
        return `${params.maType ?? "SMA"}(${params.maPeriod ?? 20})`;
      case "rsi":
        return `RSI(${params.rsiPeriod ?? 14})`;
      case "macd":
        return "MACD";
      case "bollinger":
        return "BBands";
      case "volume":
        return "Volume";
      case "harsi_charts":
        return "HARSI (Charts)";
      case "expression":
        return params.expressionLabel || params.expression || "";
      case "valuation":
        return params.valLabel || params.valKey || "Valuation";
      default:
        return category.replace(/_/g, " ");
    }
  });
  const joined = names.join(combinationLogic === "AND" ? " + " : " | ");
  return joined.length > 60 ? joined.slice(0, 57) + "..." : joined;
}
