// Ported from stockalert/apps/ui/web/lib/indicator-library.ts (the Next UI, deleted in P8 Step 5).
/**
 * Indicator Library catalog — the read-only reference rendered at /indicators.
 *
 * This is a curated mirror of the alert-condition catalog that powers the
 * Add-Alert builder. The authoritative source is
 * `app/alerts/add/_components/types.ts` (the `conditionEntryToExpressionRaw`
 * serializer) and `ConditionBuilder.tsx` (`ALL_CONDITIONS` → category + signal
 * labels). When you add or rename a condition there, update this file too.
 *
 * `example` strings are representative expressions using each indicator's
 * default parameters; `[-1]` = latest bar, `[-2]` = the previous bar.
 */

import {
  ALL_CONDITIONS,
  type SearchableEntry,
} from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";
import {
  INDICATOR_GROUP_ORDER,
  OTHER_GROUP,
  categoryGroup,
  categoryName,
} from "@/stock-alerts/app/alerts/add/_components/conditionGroups";

export type IndicatorSignal = {
  /** Internal condition-type value, e.g. "rsi_oversold". */
  value: string;
  /** Human label as shown in the Add-Alert builder, e.g. "RSI Oversold". */
  label: string;
  /** Representative backend expression using default params. */
  example: string;
};

export type IndicatorEntry = {
  /** Category value, e.g. "rsi". */
  key: string;
  /** Display name, e.g. "RSI". */
  name: string;
  /** One-line description of the indicator. */
  description: string;
  signals: IndicatorSignal[];
};

export type IndicatorGroup = {
  /** Group heading, e.g. "Momentum & oscillators". */
  group: string;
  indicators: IndicatorEntry[];
};

/** A curated entry: its name and group come from the indicator list (conditionGroups.categoryName / categoryGroup). */
type CuratedEntry = Omit<IndicatorEntry, "name">;

// Curated description / example metadata. The displayed library is
// generated from this MERGED with ALL_CONDITIONS below, so the builder's signal
// set is authoritative and the catalog can never silently omit a condition.
// Each indicator's name and group come from the indicator list, as in Add Alert's
// "Indicator type" and Charts' panel (step 9 of indicator-set-parity-plan.md).
const CURATED_LIBRARY: { group: string; indicators: CuratedEntry[] }[] = [
  {
    group: "Price",
    indicators: [
      {
        key: "price",
        description: "Raw last-close price compared against a fixed value.",
        signals: [
          { value: "approaching_from_below", label: "Approaching price level from below", example: "bars_to_cross(Close, 100, 3)[-1] <= 5 and gap(Close, 100)[-1] < 0" },
          { value: "approaching_from_above", label: "Approaching price level from above", example: "bars_to_cross(Close, 100, 3)[-1] <= 5 and gap(Close, 100)[-1] > 0" },
          { value: "price_above", label: "Price Above", example: "price_above: 150" },
          { value: "price_below", label: "Price Below", example: "price_below: 150" },
          { value: "price_equals", label: "Price Equals", example: "price_equals: 150" },
          { value: "price_between", label: "Price Between", example: "(Close[-1] >= 150) and (Close[-1] <= 200)" },
        ],
      },
    ],
  },
  {
    group: "Moving averages",
    indicators: [
      {
        key: "moving_average",
        description: "Price vs a moving average (any MA type / input source), plus fast-vs-slow MA crossover.",
        signals: [
          { value: "converging_up", label: "Price approaching MA from below", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2 and gap(Close, sma(200))[-1] < 0" },
          { value: "converging_down", label: "Price approaching MA from above", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2 and gap(Close, sma(200))[-1] > 0" },
          { value: "converging_any", label: "Price approaching MA (either side)", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2" },
          { value: "price_above_ma", label: "Price Above MA", example: "price_above_ma: 20 (SMA)" },
          { value: "price_below_ma", label: "Price Below MA", example: "price_below_ma: 20 (SMA)" },
          { value: "price_cross_above_ma", label: "Price Cross Above MA", example: "price_cross_above_ma: 20 (SMA)" },
          { value: "price_cross_below_ma", label: "Price Cross Below MA", example: "price_cross_below_ma: 20 (SMA)" },
          { value: "price_near_ma", label: "Price Near MA (±%)", example: "price_near_ma: 20 within 2 (SMA)" },
          { value: "ma_crossover", label: "MA Crossover", example: "ma_crossover: 10 > 20" },
        ],
      },
      {
        key: "ma_slope_curve",
        description: "Slope and curvature (bend) of a moving average, with configurable measure, normalization and thresholds.",
        signals: [
          { value: "slope_positive", label: "Slope Positive", example: "ma_slope_curve_slope(ma_type='EMA', period=50)[-1] > 0" },
          { value: "slope_negative", label: "Slope Negative", example: "ma_slope_curve_slope(ma_type='EMA', period=50)[-1] < 0" },
          { value: "slope_level", label: "Slope Level", example: "ma_slope_curve_slope(ma_type='EMA', period=50)[-1] > 0" },
          { value: "slope_turn_up", label: "Slope Turn Up", example: "ma_slope_curve_turn_up(ma_type='EMA', period=50)[-1] == 1" },
          { value: "slope_turn_down", label: "Slope Turn Down", example: "ma_slope_curve_turn_dn(ma_type='EMA', period=50)[-1] == 1" },
          { value: "curve_positive", label: "Curvature Positive", example: "ma_slope_curve_curve(ma_type='EMA', period=50)[-1] > 0" },
          { value: "curve_negative", label: "Curvature Negative", example: "ma_slope_curve_curve(ma_type='EMA', period=50)[-1] < 0" },
          { value: "bend_up", label: "Curvature Bend Up", example: "ma_slope_curve_bend_up(ma_type='EMA', period=50)[-1] == 1" },
          { value: "bend_down", label: "Curvature Bend Down", example: "ma_slope_curve_bend_dn(ma_type='EMA', period=50)[-1] == 1" },
        ],
      },
      {
        key: "ma_zscore",
        description: "Z-score of the price-vs-moving-average spread — how stretched price is from its MA.",
        signals: [
          { value: "ma_zscore_compare", label: "Z-Score vs Threshold", example: "ma_spread_zscore(ma_length=20)[-1] > 2" },
        ],
      },
      {
        key: "kalman",
        description: "Kalman-filter moving average — an adaptive, low-lag trend line.",
        signals: [
          { value: "price_above_kalman", label: "Price Above Kalman", example: "Close[-1] > kalman(25, 1)[-1]" },
          { value: "price_below_kalman", label: "Price Below Kalman", example: "Close[-1] < kalman(25, 1)[-1]" },
          { value: "price_cross_above_kalman", label: "Price Cross Above Kalman", example: "(Close[-1] > kalman(25, 1)[-1]) and (Close[-2] <= kalman(25, 1)[-2])" },
          { value: "price_cross_below_kalman", label: "Price Cross Below Kalman", example: "(Close[-1] < kalman(25, 1)[-1]) and (Close[-2] >= kalman(25, 1)[-2])" },
        ],
      },
      {
        key: "vwap",
        description: "Volume Weighted Average Price.",
        signals: [
          { value: "price_above_vwap", label: "Price Above VWAP", example: "Close[-1] > vwap(20)[-1]" },
          { value: "price_below_vwap", label: "Price Below VWAP", example: "Close[-1] < vwap(20)[-1]" },
          { value: "price_cross_above_vwap", label: "Price Cross Above VWAP", example: "(Close[-1] > vwap(20)[-1]) and (Close[-2] <= vwap(20)[-2])" },
          { value: "price_cross_below_vwap", label: "Price Cross Below VWAP", example: "(Close[-1] < vwap(20)[-1]) and (Close[-2] >= vwap(20)[-2])" },
        ],
      },
    ],
  },
  {
    group: "Momentum & oscillators",
    indicators: [
      {
        key: "rsi",
        description: "Relative Strength Index oscillator levels.",
        signals: [
          { value: "rsi_oversold", label: "RSI Oversold", example: "rsi(14)[-1] < 30" },
          { value: "rsi_overbought", label: "RSI Overbought", example: "rsi(14)[-1] > 70" },
          { value: "rsi_level", label: "RSI Level", example: "rsi(14)[-1] > 50" },
        ],
      },
      {
        key: "macd",
        description: "MACD line / signal / histogram crossover signals.",
        signals: [
          { value: "converging_up", label: "Bullish cross expected (line converging up)", example: "bars_to_cross(macd_line(12, 26, 9), macd_signal(12, 26, 9), 3)[-1] <= 5 and gap(macd_line(12, 26, 9), macd_signal(12, 26, 9))[-1] < 0" },
          { value: "converging_down", label: "Bearish cross expected (line converging down)", example: "bars_to_cross(macd_line(12, 26, 9), macd_signal(12, 26, 9), 3)[-1] <= 5 and gap(macd_line(12, 26, 9), macd_signal(12, 26, 9))[-1] > 0" },
          { value: "macd_bullish_crossover", label: "MACD Bullish Crossover", example: "macd_bullish_crossover" },
          { value: "macd_bearish_crossover", label: "MACD Bearish Crossover", example: "macd_bearish_crossover" },
          { value: "macd_histogram_positive", label: "MACD Histogram Positive", example: "macd_histogram_positive" },
        ],
      },
      {
        key: "willr",
        description: "Williams %R momentum (fixed −80 / −20 bands).",
        signals: [
          { value: "willr_oversold", label: "Williams %R Oversold", example: "willr(14)[-1] < -80" },
          { value: "willr_overbought", label: "Williams %R Overbought", example: "willr(14)[-1] > -20" },
        ],
      },
      {
        key: "cci",
        description: "Commodity Channel Index.",
        signals: [
          { value: "cci_compare", label: "CCI vs Level", example: "cci(20)[-1] > 100" },
        ],
      },
      {
        key: "roc",
        description: "Rate of Change momentum.",
        signals: [
          { value: "roc_above_zero", label: "ROC Above Zero", example: "roc(12)[-1] > 0" },
          { value: "roc_below_zero", label: "ROC Below Zero", example: "roc(12)[-1] < 0" },
          { value: "roc_cross_above_zero", label: "ROC Crossover Above Zero", example: "(roc(12)[-1] > 0) and (roc(12)[-2] <= 0)" },
          { value: "roc_cross_below_zero", label: "ROC Crossover Below Zero", example: "(roc(12)[-1] < 0) and (roc(12)[-2] >= 0)" },
          { value: "roc_compare", label: "ROC Custom Comparison", example: "roc(12)[-1] > 0" },
        ],
      },
      {
        key: "ewo",
        description: "Elliott Wave Oscillator (difference of two SMAs).",
        signals: [
          { value: "ewo_above_zero", label: "EWO Above Zero", example: "ewo(sma1_length=5, sma2_length=35)[-1] > 0" },
          { value: "ewo_below_zero", label: "EWO Below Zero", example: "ewo(sma1_length=5, sma2_length=35)[-1] < 0" },
          { value: "ewo_cross_above_zero", label: "EWO Crossover Above Zero", example: "(ewo(...)[-1] > 0) and (ewo(...)[-2] <= 0)" },
          { value: "ewo_cross_below_zero", label: "EWO Crossover Below Zero", example: "(ewo(...)[-1] < 0) and (ewo(...)[-2] >= 0)" },
          { value: "ewo_compare", label: "EWO Custom Comparison", example: "ewo(...)[-1] > 0" },
        ],
      },
      {
        key: "harsi",
        description: "The alert app's own HARSI: Heikin-Ashi candles built from the RSIs of the close, high and low, centred on 0 (about ±50), with flip and MA-cross signals. Charts draws it as \"HARSI (alert version)\", with the same numbers.",
        signals: [
          { value: "harsi_bullish", label: "HARSI > 0 (Bullish)", example: "harsi_close(14, 1)[-1] > 0" },
          { value: "harsi_bearish", label: "HARSI < 0 (Bearish)", example: "harsi_close(14, 1)[-1] < 0" },
          { value: "harsi_flip_buy", label: "Red to Green (Buy flip)", example: "harsi_flip(14, 1)[-1] == 2" },
          { value: "harsi_flip_sell", label: "Green to Red (Sell flip)", example: "harsi_flip(14, 1)[-1] == 1" },
          { value: "harsi_flip_any", label: "Any Flip", example: "harsi_flip(14, 1)[-1] > 0" },
          { value: "harsi_ma_compare", label: "MA of HARSI (level)", example: "harsi_ma(period=9)[-1] > 0" },
          { value: "harsi_above_ma", label: "HARSI Above its MA", example: "harsi_close(14, 1)[-1] > harsi_ma(9)[-1]" },
          { value: "harsi_below_ma", label: "HARSI Below its MA", example: "harsi_close(14, 1)[-1] < harsi_ma(9)[-1]" },
          { value: "harsi_rsi_level", label: "HARSI RSI (level/band)", example: "(harsi_rsi(14, 1)[-1] >= -20) and (harsi_rsi(14, 1)[-1] <= 20)" },
        ],
      },
      {
        key: "harsi_charts",
        description: "The HARSI that Charts draws: RSI of the Heikin-Ashi close, on a ±80 scale. The alert version uses the RSIs of the close, high and low, so readings differ.",
        signals: [
          { value: "harsi_charts_level", label: "HARSI RSI line (level/band)", example: "harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < -20" },
          { value: "harsi_charts_green", label: "Candle is Green", example: "harsi_charts_color(timeperiod=14, candle_smoothing=1)[-1] == 1" },
          { value: "harsi_charts_red", label: "Candle is Red", example: "harsi_charts_color(timeperiod=14, candle_smoothing=1)[-1] == 0" },
          { value: "harsi_charts_flip_buy", label: "Red to Green (Buy flip)", example: "harsi_charts_flip(timeperiod=14, candle_smoothing=1)[-1] == 2" },
          { value: "harsi_charts_flip_sell", label: "Green to Red (Sell flip)", example: "harsi_charts_flip(timeperiod=14, candle_smoothing=1)[-1] == 1" },
          { value: "harsi_charts_flip_any", label: "Any Flip", example: "harsi_charts_flip(timeperiod=14, candle_smoothing=1)[-1] > 0" },
        ],
      },
      {
        key: "obv_macd",
        description: "MACD computed on On-Balance Volume — volume-driven momentum.",
        signals: [
          { value: "obv_macd_positive", label: "OBV MACD > 0", example: "obv_macd(28, 14)[-1] > 0" },
          { value: "obv_macd_negative", label: "OBV MACD < 0", example: "obv_macd(28, 14)[-1] < 0" },
          { value: "obv_macd_signal_bullish", label: "Signal Bullish", example: "obv_macd_signal(28, 14, p=1)[-1] == 1" },
          { value: "obv_macd_signal_bearish", label: "Signal Bearish", example: "obv_macd_signal(28, 14, p=1)[-1] == -1" },
        ],
      },
      {
        key: "kalman_roc_stoch",
        description: "Kalman-filtered ROC run through a stochastic — smoothed momentum with trend/cross signals.",
        signals: [
          { value: "krs_uptrend", label: "KRS Uptrend", example: "kalman_roc_stoch_signal(...)[-1] == 1" },
          { value: "krs_downtrend", label: "KRS Downtrend", example: "kalman_roc_stoch_signal(...)[-1] == -1" },
          { value: "krs_cross_bullish", label: "KRS Bullish Crossover", example: "kalman_roc_stoch_crossover(...)[-1] == 1" },
          { value: "krs_cross_bearish", label: "KRS Bearish Crossunder", example: "kalman_roc_stoch_crossover(...)[-1] == -1" },
          { value: "krs_cross_any", label: "KRS Any Cross", example: "kalman_roc_stoch_crossover(...)[-1] != 0" },
          { value: "krs_above_60", label: "KRS Above 60 (Overbought)", example: "kalman_roc_stoch(...)[-1] > 60" },
          { value: "krs_below_10", label: "KRS Below 10 (Oversold)", example: "kalman_roc_stoch(...)[-1] < 10" },
          { value: "krs_above_50", label: "KRS Above 50", example: "kalman_roc_stoch(...)[-1] > 50" },
          { value: "krs_below_50", label: "KRS Below 50", example: "kalman_roc_stoch(...)[-1] < 50" },
          { value: "krs_between_10_60", label: "KRS Between 10 and 60", example: "(kalman_roc_stoch(...)[-1] > 10) and (kalman_roc_stoch(...)[-1] < 60)" },
        ],
      },
      {
        key: "slow_stoch",
        description: "Slow Stochastic %K / %D with band and crossover signals.",
        signals: [
          { value: "slow_stoch_k_oversold", label: "%K Oversold (< 20)", example: "slow_stoch_k(14, 3)[-1] < 20" },
          { value: "slow_stoch_k_overbought", label: "%K Overbought (> 80)", example: "slow_stoch_k(14, 3)[-1] > 80" },
          { value: "slow_stoch_k_compare", label: "%K Custom Comparison", example: "slow_stoch_k(14, 3)[-1] < 20" },
          { value: "slow_stoch_d_oversold", label: "%D Oversold (< 20)", example: "slow_stoch_d(14, 3)[-1] < 20" },
          { value: "slow_stoch_d_overbought", label: "%D Overbought (> 80)", example: "slow_stoch_d(14, 3)[-1] > 80" },
          { value: "slow_stoch_d_compare", label: "%D Custom Comparison", example: "slow_stoch_d(14, 3)[-1] < 20" },
          { value: "slow_stoch_k_cross_above_d", label: "%K Crosses Above %D (Bullish)", example: "(slow_stoch_k(...)[-1] > slow_stoch_d(...)[-1]) and (slow_stoch_k(...)[-2] <= slow_stoch_d(...)[-2])" },
          { value: "slow_stoch_k_cross_below_d", label: "%K Crosses Below %D (Bearish)", example: "(slow_stoch_k(...)[-1] < slow_stoch_d(...)[-1]) and (slow_stoch_k(...)[-2] >= slow_stoch_d(...)[-2])" },
          { value: "slow_stoch_k_cross_above_oversold", label: "%K Crosses Above Oversold", example: "(slow_stoch_k(...)[-1] > 20) and (slow_stoch_k(...)[-2] <= 20)" },
          { value: "slow_stoch_k_cross_below_oversold", label: "%K Crosses Below Oversold", example: "(slow_stoch_k(...)[-1] < 20) and (slow_stoch_k(...)[-2] >= 20)" },
          { value: "slow_stoch_k_cross_above_overbought", label: "%K Crosses Above Overbought", example: "(slow_stoch_k(...)[-1] > 80) and (slow_stoch_k(...)[-2] <= 80)" },
          { value: "slow_stoch_k_cross_below_overbought", label: "%K Crosses Below Overbought", example: "(slow_stoch_k(...)[-1] < 80) and (slow_stoch_k(...)[-2] >= 80)" },
          { value: "slow_stoch_d_cross_above_oversold", label: "%D Crosses Above Oversold", example: "(slow_stoch_d(...)[-1] > 20) and (slow_stoch_d(...)[-2] <= 20)" },
          { value: "slow_stoch_d_cross_below_oversold", label: "%D Crosses Below Oversold", example: "(slow_stoch_d(...)[-1] < 20) and (slow_stoch_d(...)[-2] >= 20)" },
          { value: "slow_stoch_d_cross_above_overbought", label: "%D Crosses Above Overbought", example: "(slow_stoch_d(...)[-1] > 80) and (slow_stoch_d(...)[-2] <= 80)" },
          { value: "slow_stoch_d_cross_below_overbought", label: "%D Crosses Below Overbought", example: "(slow_stoch_d(...)[-1] < 80) and (slow_stoch_d(...)[-2] >= 80)" },
        ],
      },
      {
        key: "stochastic",
        description: "Fast / full Stochastic %K / %D.",
        signals: [
          { value: "overbought", label: "Overbought (%K > 80)", example: "stoch_k(5, 3, 3)[-1] > 80" },
          { value: "oversold", label: "Oversold (%K < 20)", example: "stoch_k(5, 3, 3)[-1] < 20" },
          { value: "k_cross_above_d", label: "%K Crosses Above %D", example: "(stoch_k(...)[-1] > stoch_d(...)[-1]) and (stoch_k(...)[-2] <= stoch_d(...)[-2])" },
          { value: "k_cross_below_d", label: "%K Crosses Below %D", example: "(stoch_k(...)[-1] < stoch_d(...)[-1]) and (stoch_k(...)[-2] >= stoch_d(...)[-2])" },
          { value: "k_level", label: "%K vs Level", example: "stoch_k(5, 3, 3)[-1] > 80" },
        ],
      },
      {
        key: "mfi",
        description: "Money Flow Index — volume-weighted RSI.",
        signals: [
          { value: "overbought", label: "Overbought (> 80)", example: "mfi(14)[-1] > 80" },
          { value: "oversold", label: "Oversold (< 20)", example: "mfi(14)[-1] < 20" },
          { value: "mfi_level", label: "MFI vs Level", example: "mfi(14)[-1] > 80" },
          { value: "cross_above_level", label: "Crosses Above Level", example: "(mfi(14)[-1] > 80) and (mfi(14)[-2] <= 80)" },
          { value: "cross_below_level", label: "Crosses Below Level", example: "(mfi(14)[-1] < 80) and (mfi(14)[-2] >= 80)" },
        ],
      },
      {
        key: "cmo",
        description: "Chande Momentum Oscillator.",
        signals: [
          { value: "overbought", label: "Overbought (> 50)", example: "cmo(14)[-1] > 50" },
          { value: "oversold", label: "Oversold (< −50)", example: "cmo(14)[-1] < -50" },
          { value: "above_zero", label: "Above Zero", example: "cmo(14)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "cmo(14)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(cmo(14)[-1] > 0) and (cmo(14)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(cmo(14)[-1] < 0) and (cmo(14)[-2] >= 0)" },
          { value: "cmo_level", label: "CMO vs Level", example: "cmo(14)[-1] > 50" },
        ],
      },
      {
        key: "momentum",
        description: "Raw momentum (price difference over N bars).",
        signals: [
          { value: "above_zero", label: "Above Zero", example: "mom(10)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "mom(10)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(mom(10)[-1] > 0) and (mom(10)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(mom(10)[-1] < 0) and (mom(10)[-2] >= 0)" },
          { value: "mom_level", label: "Momentum vs Level", example: "mom(10)[-1] > 0" },
        ],
      },
      {
        key: "aroon",
        description: "Aroon Oscillator — trend strength and direction.",
        signals: [
          { value: "above_zero", label: "Oscillator Above Zero", example: "aroon_osc(14)[-1] > 0" },
          { value: "below_zero", label: "Oscillator Below Zero", example: "aroon_osc(14)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(aroon_osc(14)[-1] > 0) and (aroon_osc(14)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(aroon_osc(14)[-1] < 0) and (aroon_osc(14)[-2] >= 0)" },
          { value: "strong_up", label: "Strong Up (> 50)", example: "aroon_osc(14)[-1] > 50" },
          { value: "strong_down", label: "Strong Down (< −50)", example: "aroon_osc(14)[-1] < -50" },
          { value: "aroon_level", label: "Oscillator vs Level", example: "aroon_osc(14)[-1] > 0" },
        ],
      },
      {
        key: "connors_rsi",
        description: "Composite Connors RSI (RSI + streak + percent-rank).",
        signals: [
          { value: "overbought", label: "Overbought (> 90)", example: "connors_rsi(3, 2, 100)[-1] > 90" },
          { value: "oversold", label: "Oversold (< 10)", example: "connors_rsi(3, 2, 100)[-1] < 10" },
          { value: "connors_level", label: "Connors RSI vs Level", example: "connors_rsi(3, 2, 100)[-1] > 50" },
        ],
      },
      {
        key: "ult_osc",
        description: "Ultimate Oscillator across three timeframes.",
        signals: [
          { value: "overbought", label: "Overbought (> 70)", example: "ult_osc(7, 14, 28)[-1] > 70" },
          { value: "oversold", label: "Oversold (< 30)", example: "ult_osc(7, 14, 28)[-1] < 30" },
          { value: "ult_level", label: "Ult Osc vs Level", example: "ult_osc(7, 14, 28)[-1] > 50" },
        ],
      },
      {
        key: "ppo",
        description: "Percentage Price Oscillator (MACD as a percentage).",
        signals: [
          { value: "above_zero", label: "PPO Above Zero", example: "ppo(12, 26)[-1] > 0" },
          { value: "below_zero", label: "PPO Below Zero", example: "ppo(12, 26)[-1] < 0" },
          { value: "cross_above_zero", label: "PPO Cross Above Zero", example: "(ppo(12, 26)[-1] > 0) and (ppo(12, 26)[-2] <= 0)" },
          { value: "cross_below_zero", label: "PPO Cross Below Zero", example: "(ppo(12, 26)[-1] < 0) and (ppo(12, 26)[-2] >= 0)" },
          { value: "ppo_level", label: "PPO vs Level", example: "ppo(12, 26)[-1] > 0" },
        ],
      },
      {
        key: "trix",
        description: "Triple-smoothed EMA rate of change.",
        signals: [
          { value: "above_zero", label: "TRIX Above Zero", example: "trix(15)[-1] > 0" },
          { value: "below_zero", label: "TRIX Below Zero", example: "trix(15)[-1] < 0" },
          { value: "cross_above_zero", label: "TRIX Cross Above Zero", example: "(trix(15)[-1] > 0) and (trix(15)[-2] <= 0)" },
          { value: "cross_below_zero", label: "TRIX Cross Below Zero", example: "(trix(15)[-1] < 0) and (trix(15)[-2] >= 0)" },
          { value: "trix_level", label: "TRIX vs Level", example: "trix(15)[-1] > 0" },
        ],
      },
      {
        key: "fisher",
        description: "Fisher Transform with a trigger line.",
        signals: [
          { value: "cross_above_trigger_expected", label: "Close to crossing above trigger", example: "relative_gap(fisher(9), fisher(9, type='trigger'), 3)[-1] <= 0.2 and gap(fisher(9), fisher(9, type='trigger'))[-1] < 0" },
          { value: "cross_below_trigger_expected", label: "Close to crossing below trigger", example: "relative_gap(fisher(9), fisher(9, type='trigger'), 3)[-1] <= 0.2 and gap(fisher(9), fisher(9, type='trigger'))[-1] > 0" },
          { value: "above_zero", label: "Above Zero", example: "fisher(9)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "fisher(9)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(fisher(9)[-1] > 0) and (fisher(9)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(fisher(9)[-1] < 0) and (fisher(9)[-2] >= 0)" },
          { value: "cross_above_trigger", label: "Cross Above Trigger", example: "(fisher(9)[-1] > fisher(9, type='trigger')[-1]) and (fisher(9)[-2] <= fisher(9, type='trigger')[-2])" },
          { value: "cross_below_trigger", label: "Cross Below Trigger", example: "(fisher(9)[-1] < fisher(9, type='trigger')[-1]) and (fisher(9)[-2] >= fisher(9, type='trigger')[-2])" },
          { value: "fisher_level", label: "Fisher vs Level", example: "fisher(9)[-1] > 0" },
        ],
      },
      {
        key: "cmf",
        description: "Chaikin Money Flow — accumulation / distribution pressure.",
        signals: [
          { value: "positive_flow", label: "Positive Flow (> 0)", example: "cmf(20)[-1] > 0" },
          { value: "negative_flow", label: "Negative Flow (< 0)", example: "cmf(20)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(cmf(20)[-1] > 0) and (cmf(20)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(cmf(20)[-1] < 0) and (cmf(20)[-2] >= 0)" },
          { value: "cmf_level", label: "CMF vs Level", example: "cmf(20)[-1] > 0.1" },
        ],
      },
      {
        key: "chaikin_osc",
        description: "MACD of the accumulation / distribution line.",
        signals: [
          { value: "above_zero", label: "Above Zero", example: "chaikin_osc(3, 10)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "chaikin_osc(3, 10)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(chaikin_osc(3, 10)[-1] > 0) and (chaikin_osc(3, 10)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(chaikin_osc(3, 10)[-1] < 0) and (chaikin_osc(3, 10)[-2] >= 0)" },
        ],
      },
    ],
  },
  {
    group: "Volatility & bands",
    indicators: [
      {
        key: "bollinger",
        description: "Price breaking the Bollinger upper / lower band.",
        signals: [
          { value: "price_above_upper_band", label: "Price Above Upper Band", example: "close[-1] > bbands(20, 2, type='upper')[-1]" },
          { value: "price_below_lower_band", label: "Price Below Lower Band", example: "close[-1] < bbands(20, 2, type='lower')[-1]" },
        ],
      },
      {
        key: "keltner",
        description: "ATR-based channel around an EMA.",
        signals: [
          { value: "price_above_upper", label: "Price Above Upper Band", example: "Close[-1] > keltner_upper(20, 2, 10)[-1]" },
          { value: "price_below_lower", label: "Price Below Lower Band", example: "Close[-1] < keltner_lower(20, 2, 10)[-1]" },
          { value: "breakout_upper", label: "Upper Band Breakout", example: "(Close[-1] > keltner_upper(20, 2, 10)[-1]) and (Close[-2] <= keltner_upper(20, 2, 10)[-2])" },
          { value: "breakout_lower", label: "Lower Band Breakout", example: "(Close[-1] < keltner_lower(20, 2, 10)[-1]) and (Close[-2] >= keltner_lower(20, 2, 10)[-2])" },
          { value: "inside_channel", label: "Inside Channel", example: "(Close[-1] < keltner_upper(...)[-1]) and (Close[-1] > keltner_lower(...)[-1])" },
        ],
      },
      {
        key: "donchian",
        description: "Highest-high / lowest-low channel: bands, breakouts, position and width.",
        signals: [
          { value: "donchian_price_vs_upper", label: "Price Above Upper Band", example: "Close[-1] > donchian_upper(20, 1)[-1]" },
          { value: "donchian_price_vs_lower", label: "Price Below Lower Band", example: "Close[-1] < donchian_lower(20, 1)[-1]" },
          { value: "donchian_price_vs_basis", label: "Price Above Basis", example: "Close[-1] > donchian_basis(20)[-1]" },
          { value: "donchian_breakout_upper", label: "Upper Band Breakout", example: "(Close[-1] > donchian_upper(20, 1)[-1]) and (Close[-2] <= donchian_upper(20, 1)[-2])" },
          { value: "donchian_breakout_lower", label: "Lower Band Breakout", example: "(Close[-1] < donchian_lower(20, 1)[-1]) and (Close[-2] >= donchian_lower(20, 1)[-2])" },
          { value: "donchian_basis_cross_up", label: "Basis Cross Up", example: "(Close[-1] > donchian_basis(20)[-1]) and (Close[-2] <= donchian_basis(20)[-2])" },
          { value: "donchian_basis_cross_down", label: "Basis Cross Down", example: "(Close[-1] < donchian_basis(20)[-1]) and (Close[-2] >= donchian_basis(20)[-2])" },
          { value: "donchian_position_above", label: "Near Upper Band (> 0.8)", example: "donchian_position(20)[-1] >= 0.8" },
          { value: "donchian_position_below", label: "Near Lower Band (< 0.2)", example: "donchian_position(20)[-1] <= 0.2" },
          { value: "donchian_position_near_middle", label: "Near Middle (0.4–0.6)", example: "(donchian_position(20)[-1] > 0.4) and (donchian_position(20)[-1] < 0.6)" },
          { value: "donchian_width_expanding", label: "Width Expanding", example: "donchian_width(20)[-1] > donchian_width(20)[-2]" },
          { value: "donchian_width_contracting", label: "Width Contracting", example: "donchian_width(20)[-1] < donchian_width(20)[-2]" },
        ],
      },
      {
        key: "atr",
        description: "Average True Range volatility.",
        signals: [
          { value: "atr_compare", label: "ATR vs Value", example: "atr(14)[-1] > 2" },
        ],
      },
      {
        key: "choppiness",
        description: "Whether the market is trending vs range-bound.",
        signals: [
          { value: "trending", label: "Trending (< 38.2)", example: "choppiness(14)[-1] < 38.2" },
          { value: "choppy", label: "Choppy (> 61.8)", example: "choppiness(14)[-1] > 61.8" },
          { value: "chop_level", label: "Choppiness vs Level", example: "choppiness(14)[-1] > 50" },
        ],
      },
      // Ported from Charts (indicator-set-parity-plan.md step 8): the same numbers as Charts' indicators of the same name.
      {
        key: "bb_pctb",
        description: "Where the close sits between its Bollinger Bands: 0 on the lower band, 1 on the upper, beyond them outside. Charts' %B, whose bands use the sample σ, so they sit a little (2.6% at 20 bars) outside the Bollinger condition's.",
        signals: [
          { value: "pctb_below_lower", label: "Below Lower Band (%B < 0)", example: "bb_percent_b(20, 2)[-1] < 0" },
          { value: "pctb_above_upper", label: "Above Upper Band (%B > 1)", example: "bb_percent_b(20, 2)[-1] > 1" },
          { value: "pctb_level", label: "%B vs Level", example: "bb_percent_b(20, 2)[-1] < 0.2" },
        ],
      },
      {
        key: "bb_width",
        description: "The Bollinger Bands' width as a percent of their middle line, on %B's bands. Low = a squeeze.",
        signals: [
          { value: "bbw_level", label: "Bandwidth vs Level", example: "bb_width(20, 2)[-1] < 10" },
          { value: "bbw_rising", label: "Bandwidth Rising", example: "bb_width(20, 2)[-1] > bb_width(20, 2)[-2]" },
          { value: "bbw_falling", label: "Bandwidth Falling", example: "bb_width(20, 2)[-1] < bb_width(20, 2)[-2]" },
        ],
      },
      {
        key: "drawdown",
        description: "Percent below the highest close of the window, the bar itself included: 0 at the high. An alert loads about 280 daily or 285 weekly bars, so a longer window reads only those.",
        signals: [
          { value: "dd_level", label: "Drawdown vs Level", example: "drawdown(252)[-1] < -20" },
          { value: "dd_at_high", label: "At Window High", example: "drawdown(252)[-1] >= 0" },
        ],
      },
      {
        key: "eff_ratio",
        description: "Kaufman's efficiency ratio: the net move over the period ÷ the sum of the bar-to-bar moves. 1 = a straight line, near 0 = noise.",
        signals: [
          { value: "er_trending", label: "Trending (ER > 0.3)", example: "efficiency_ratio(20)[-1] > 0.3" },
          { value: "er_level", label: "ER vs Level", example: "efficiency_ratio(20)[-1] > 0.5" },
        ],
      },
      {
        key: "reg_slope",
        description: "The least-squares line through the log close over the window: its slope as a yearly % (at 252 bars a year, on every timeframe), and R², how cleanly the closes follow it (0 to 1). Charts' Regression Slope + R².",
        signals: [
          { value: "rsl_up", label: "Uptrend (Slope > 0)", example: "reg_slope(63)[-1] > 0" },
          { value: "rsl_down", label: "Downtrend (Slope < 0)", example: "reg_slope(63)[-1] < 0" },
          { value: "rsl_level", label: "Slope vs Level", example: "reg_slope(63)[-1] > 20" },
          { value: "rsl_fit", label: "Clean Trend (R² ≥ 0.7)", example: "reg_r2(63)[-1] >= 0.7" },
        ],
      },
      {
        key: "reg_resid",
        description: "How far the close sits from the window's least-squares trend line, in %: 0 on the line, above or below it otherwise. The swing left once the trend is taken out.",
        signals: [
          { value: "res_above", label: "Above Trend Line (> 0)", example: "reg_residual(63)[-1] > 0" },
          { value: "res_below", label: "Below Trend Line (< 0)", example: "reg_residual(63)[-1] < 0" },
          { value: "res_level", label: "Residual vs Level", example: "reg_residual(63)[-1] < -5" },
        ],
      },
      {
        key: "hurst",
        description: "Whether the close has been trending or mean-reverting over the window, from how its moves grow over 1 to 16 bars: above 0.5 trending, 0.5 a random walk, below 0.5 reverting. A steady drift reads as trending.",
        signals: [
          { value: "hurst_trending", label: "Trending (H > 0.5)", example: "hurst(252)[-1] > 0.5" },
          { value: "hurst_reverting", label: "Mean-Reverting (H < 0.5)", example: "hurst(252)[-1] < 0.5" },
          { value: "hurst_level", label: "Hurst vs Level", example: "hurst(252)[-1] > 0.6" },
        ],
      },
      {
        key: "half_life",
        description: "How many bars the close takes to close half its gap to its mean, from an AR(1) fit over the window. No reading while it isn't reverting, so these conditions don't hold then.",
        signals: [
          { value: "hlf_fast", label: "Reverting Fast (< 20 Bars)", example: "half_life(126)[-1] < 20" },
          { value: "hlf_level", label: "Half-Life vs Level", example: "half_life(126)[-1] < 30" },
        ],
      },
      {
        key: "autocorr",
        description: "How a series correlates with itself a number of bars back (the close's returns, the RSI, or the RSI's change), over the window: below 0 moves tend to reverse, above 0 to continue. The presets sit at the 95% band for noise, ±1.96 ÷ √(window − lag), as Charts draws it.",
        signals: [
          { value: "ac_reversal", label: "Below the 95% Band (Reversal)", example: "autocorr(6, 63)[-1] < -0.26" },
          { value: "ac_momentum", label: "Above the 95% Band (Momentum)", example: "autocorr(6, 63)[-1] > 0.26" },
          { value: "ac_level", label: "Autocorrelation vs Level", example: "autocorr(6, 63)[-1] < -0.2" },
        ],
      },
      {
        key: "trend_template",
        description: "How many of the Trend Template's 7 price criteria hold, 0 to 7: the close above its 50, 150 and 200-day averages, the averages stacked, the 200-day rising for a month, at least 30% above the 52-week low and within 25% of the high. Weekly and monthly averages for those timeframes. The eighth, relative strength, ranks a stock against others and isn't here. Charts' Trend Template.",
        signals: [
          { value: "tt_all", label: "All 7 Price Criteria Pass", example: "trend_template(frame='daily')[-1] >= 7" },
          { value: "tt_reached", label: "Just Reached All 7", example: "(trend_template(frame='daily')[-1] >= 7) and (trend_template(frame='daily')[-2] < 7)" },
          { value: "tt_level", label: "Criteria Passing vs Level", example: "trend_template(frame='daily')[-1] >= 6" },
        ],
      },
      {
        key: "frac_diff",
        description: "The log close differenced by a fraction d: each bar weighs itself and up to a few hundred bars before it (282 at d = 0.4), so the line keeps part of the price's memory. At d = 1 it is the bar's return, around 0; at a small d it keeps most of the level, so on a stock it stays above 0 and moves with the price's own level: the presets read it against itself, and a level is one stock's. Charts' Fractional Difference.",
        signals: [
          { value: "fd_rising", label: "Rising (Above N Bars Ago)", example: "frac_diff(0.4)[-1] > frac_diff(0.4)[-6]" },
          { value: "fd_falling", label: "Falling (Below N Bars Ago)", example: "frac_diff(0.4)[-1] < frac_diff(0.4)[-6]" },
          { value: "fd_level", label: "Fractional Difference vs Level", example: "frac_diff(0.4)[-1] > 0.3" },
        ],
      },
      {
        key: "heikin_ashi",
        description: "Charts' Heikin-Ashi candles, built from the close alone as Charts draws them (each candle's own open is the close before), smoothed first if Charts' Smooth is set: green when the candle closes at or above its open. A flip is a change of colour (Charts' HA Signals arrows); a streak counts candles of one colour in a row. Its open trails a price that stops moving and never reaches it, so a frozen price keeps the last move's colour.",
        signals: [
          { value: "ha_green", label: "Candle Green", example: "ha_color()[-1] > 0" },
          { value: "ha_red", label: "Candle Red", example: "ha_color()[-1] < 0" },
          { value: "ha_turned_green", label: "Turned Green (Red Before)", example: "ha_flip()[-1] > 0" },
          { value: "ha_turned_red", label: "Turned Red (Green Before)", example: "ha_flip()[-1] < 0" },
          { value: "ha_streak_green", label: "Green N Candles in a Row", example: "ha_streak()[-1] >= 3" },
          { value: "ha_streak_red", label: "Red N Candles in a Row", example: "ha_streak()[-1] <= -3" },
        ],
      },
      {
        key: "major_levels",
        description: "Charts' Major Levels read on each bar as known then: a level is a price the stock turned at least N times within a band of about one ATR over the last few years, a record or 1-year high or low the close has come 2 ATRs away from, or the edge of a base it is in (on its days, weeks and months). Support is the nearest level at or below the close, resistance the nearest above. They say where price turned before, not that it will turn there: in the level study none held better than a random line. Reads daily, weekly or monthly bars and the name's whole stored history.",
        signals: [
          { value: "major_near_support", label: "Close Near Support", example: "major_support_pct(2, 5, 0)[-1] <= 2" },
          { value: "major_near_resistance", label: "Close Near Resistance", example: "major_resistance_pct(2, 5, 0)[-1] <= 2" },
          { value: "major_room_up", label: "More Room Up Than Down", example: "major_updown(2, 5, 0)[-1] >= 2" },
        ],
      },
      {
        key: "trendlines_v2",
        description: "Charts' Trendlines v2 read on each bar as it stood then: pivot highs and lows confirmed a pivot period after they print, a rising support line through two pivot lows and a falling resistance line through two pivot highs, each standing until a close crosses it. A break is a close through a line drawn the bar before; near is the close within a % of the nearest line. All the lines it draws count, not only those Charts' Main lines shows. Reads the name's whole stored history. A line through past turns: it says where price turned, not that it will turn there.",
        signals: [
          { value: "tl2_break_up", label: "Breaks a Falling Resistance Line Up", example: "trendlines_v2_break_up(20, 3)[-1] > 0" },
          { value: "tl2_break_down", label: "Breaks a Rising Support Line Down", example: "trendlines_v2_break_down(20, 3)[-1] > 0" },
          { value: "tl2_near_support", label: "Close Near a Support Line", example: "trendlines_v2_support_pct(20, 3)[-1] <= 2" },
          { value: "tl2_near_resistance", label: "Close Near a Resistance Line", example: "trendlines_v2_resistance_pct(20, 3)[-1] <= 2" },
        ],
      },
      {
        key: "kalman_trend",
        description: "Charts' Kalman Trend: a trend line that adapts its own speed, from a Kalman filter on the log close whose noise is the variance of the returns up to each bar (the window W acts like a moving average's length), with bands at ± a σ multiple of its one-step error and a slope in % a bar. Reads the name's whole stored history, as Charts draws it. A filter of past prices: it says where the trend has been, not where it goes.",
        signals: [
          { value: "kt_above_trend", label: "Close Above the Trend by %", example: "Close[-1] / kalman_trend(60)[-1] * 100 - 100 >= 2" },
          { value: "kt_below_trend", label: "Close Below the Trend by %", example: "Close[-1] / kalman_trend(60)[-1] * 100 - 100 <= -2" },
          { value: "kt_above_upper", label: "Close Above the Upper Band", example: "Close[-1] > kalman_trend_upper(60, 2)[-1]" },
          { value: "kt_below_lower", label: "Close Below the Lower Band", example: "Close[-1] < kalman_trend_lower(60, 2)[-1]" },
          { value: "kt_rising", label: "Trend Rising", example: "kalman_trend_slope(60)[-1] > 0" },
          { value: "kt_falling", label: "Trend Falling", example: "kalman_trend_slope(60)[-1] < 0" },
        ],
      },
      {
        key: "valuation",
        description: "A workbook name's valuation series, as viz shows it: P/FFO (FY1), a dividend yield, P / NAV and the rest of the series that move with the close (the workbook's names only; not on pairs or hourly bars). viz sends the alert engine each day's held figure (the estimate per share), and the engine works the series out on its own bars from the close, so after viz's last day it moves with the price on the held estimates, as viz's daily update does. A message names the day the estimates are from. A name without the series, or whose figures stopped coming for a week, reads no data: nothing is made up. Its own history is 1, 3 or 5 years of the alert's bars.",
        signals: [
          { value: "val_above", label: "Above a Value", example: "valuation(key='p_ffo_fy1')[-1] > 15" },
          { value: "val_below", label: "Below a Value", example: "valuation(key='p_ffo_fy1')[-1] < 12" },
          { value: "val_cross_above", label: "Crosses Above a Value", example: "(valuation(key='p_ffo_fy1')[-1] > 15) and (valuation(key='p_ffo_fy1')[-2] <= 15)" },
          { value: "val_cross_below", label: "Crosses Below a Value", example: "(valuation(key='p_ffo_fy1')[-1] < 12) and (valuation(key='p_ffo_fy1')[-2] >= 12)" },
          { value: "val_above_avg", label: "Above Its Own Average", example: "valuation(key='p_ffo_fy1')[-1] > sma(period=200, input=valuation(key='p_ffo_fy1'))[-1]" },
          { value: "val_below_avg", label: "Below Its Own Average", example: "valuation(key='p_ffo_fy1')[-1] < sma(period=200, input=valuation(key='p_ffo_fy1'))[-1]" },
          { value: "val_z_above", label: "Z-score in Its Own History Above", example: "zscore(input=valuation(key='p_ffo_fy1'), lookback=756)[-1] > 2" },
          { value: "val_z_below", label: "Z-score in Its Own History Below", example: "zscore(input=valuation(key='p_ffo_fy1'), lookback=756)[-1] < -2" },
          { value: "val_pctile_above", label: "Percentile in Its Own History Above", example: "percent_rank(input=valuation(key='p_ffo_fy1'), timeperiod=756)[-1] > 80" },
          { value: "val_pctile_below", label: "Percentile in Its Own History Below", example: "percent_rank(input=valuation(key='p_ffo_fy1'), timeperiod=756)[-1] < 20" },
          { value: "val_change_above", label: "% Change Over N Bars Above", example: "roc(input=valuation(key='p_ffo_fy1'), timeperiod=20)[-1] > 10" },
          { value: "val_change_below", label: "% Change Over N Bars Below", example: "roc(input=valuation(key='p_ffo_fy1'), timeperiod=20)[-1] < -10" },
        ],
      },
      {
        key: "harsi_mtf",
        description: "Charts' HARSI MTF Deciles in its Own history mode: each day's HARSI RSI ranked against every value the stock's RSI has had since its first bar, ties counted half, as a decile from 1 (its lowest tenth) to 10 (its highest). Or the last completed week's RSI, each day reading the week before its own. The rank needs Min history values first, and reads the name's whole stored history, as Charts draws it. Its Fixed RSI bands mode is the HARSI RSI's level (HARSI).",
        signals: [
          { value: "harsi_decile_high", label: "Decile at Least", example: "harsi_decile(7, 252)[-1] >= 9" },
          { value: "harsi_decile_low", label: "Decile at Most", example: "harsi_week_decile(7, 252)[-1] <= 2" },
        ],
      },
      {
        key: "bases",
        description: "Charts' Bases: long sideways stretches, where the closes stay in a box much shorter than the stock's own typical move would cover in that time (Max height, % of that range), no taller than a share of the price, without a steady climb or slide. Read on each bar as known then: one base at a time, a break when a close leaves the box by more than a typical bar's move, and a break that soon comes back inside is a failed one, after which the base goes on. The walk carries its base from the first bar, so an alert reads the name's whole stored history, as Charts draws it. The shortest base is in the alert's bars: 126 daily, 52 weekly, 24 monthly.",
        signals: [
          { value: "base_in", label: "In a Base", example: "base_open(126, 50, 40)[-1] > 0" },
          { value: "base_long", label: "In a Base for at Least N Bars", example: "base_bars(126, 50, 40)[-1] >= 252" },
          { value: "base_near_top", label: "In a Base, Close Near Its Top", example: "base_top_pct(126, 50, 40)[-1] <= 2" },
          { value: "base_near_bottom", label: "In a Base, Close Near Its Bottom", example: "base_bottom_pct(126, 50, 40)[-1] <= 2" },
          { value: "base_break_up", label: "Breaks Out of a Base Up", example: "base_break(126, 50, 40)[-1] > 0" },
          { value: "base_break_down", label: "Breaks Out of a Base Down", example: "base_break(126, 50, 40)[-1] < 0" },
        ],
      },
      {
        key: "cusum",
        description: "Charts' Change Points (CUSUM): each bar's log return, standardized against an average of the returns before it (its baseline, half-life 100 bars), feeds running sums for a shift in the mean and one in the volatility, each losing k a bar; one above h is an alarm, after which the sums start again and the next 5 bars test nothing. The sums carry every bar since the first, so an alert reads the name's whole stored history, as Charts draws it.",
        signals: [
          { value: "cusum_mean_up", label: "Mean Shift Up (μ+)", example: "cusum_mean(0.5, 5, 100)[-1] > 0" },
          { value: "cusum_mean_down", label: "Mean Shift Down (μ−)", example: "cusum_mean(0.5, 5, 100)[-1] < 0" },
          { value: "cusum_vol_up", label: "Volatility Up (σ+)", example: "cusum_vol(0.5, 5, 100)[-1] > 0" },
          { value: "cusum_vol_down", label: "Volatility Down (σ−)", example: "cusum_vol(0.5, 5, 100)[-1] < 0" },
        ],
      },
      {
        key: "fibonacci",
        description: "Charts' Fibonacci Levels' swing: the highest high and lowest low of the last 252 bars, up when the high came after the low. Depth is how far the close has come back from the later end, as a % of the swing (0 at it, 61.8 at the 61.8% level, 100 back at the start); the nearest level is the Fib screener's, extensions included. An alert loads about 280 daily or 285 weekly bars.",
        signals: [
          { value: "fib_up", label: "Swing Up (Low Before High)", example: "fib_direction(252)[-1] > 0" },
          { value: "fib_down", label: "Swing Down (High Before Low)", example: "fib_direction(252)[-1] < 0" },
          { value: "fib_golden", label: "In the Golden Zone (50–61.8% Back)", example: "(fib_depth(252)[-1] >= 50) and (fib_depth(252)[-1] <= 61.8)" },
          { value: "fib_depth_level", label: "Retracement Depth vs Level", example: "fib_depth(252)[-1] >= 61.8" },
          { value: "fib_nearest", label: "Nearest Level Is", example: "fib_nearest(252)[-1] == 0.618" },
        ],
      },
      {
        key: "minmax",
        description: "Where the close sits in its range over the window: 0 at the window's low, 100 at its high. Charts' Min-Max Normalize.",
        signals: [
          { value: "mm_high", label: "Near Window High (≥ 80)", example: "minmax_norm(63)[-1] >= 80" },
          { value: "mm_low", label: "Near Window Low (≤ 20)", example: "minmax_norm(63)[-1] <= 20" },
          { value: "mm_level", label: "Position vs Level", example: "minmax_norm(63)[-1] > 50" },
        ],
      },
      {
        key: "iqr_pos",
        description: "Where the close sits against the window's quartiles: 0 at Q1, 100 at Q3, unclamped. Tukey's outlier fences sit at −150 and 250.",
        signals: [
          { value: "iqr_above_q3", label: "Above Q3 (> 100)", example: "iqr_position(63)[-1] > 100" },
          { value: "iqr_below_q1", label: "Below Q1 (< 0)", example: "iqr_position(63)[-1] < 0" },
          { value: "iqr_level", label: "IQR Position vs Level", example: "iqr_position(63)[-1] > 150" },
        ],
      },
      {
        key: "rank_roc",
        description: "How far the close's percentile rank in its window moved over the lookback, in rank points (−100 to 100): which way the rank itself is heading.",
        signals: [
          { value: "rr_rising", label: "Rank Rising (> 0)", example: "rank_roc(63, 10)[-1] > 0" },
          { value: "rr_falling", label: "Rank Falling (< 0)", example: "rank_roc(63, 10)[-1] < 0" },
          { value: "rr_level", label: "Rank Change vs Level", example: "rank_roc(63, 10)[-1] > 30" },
        ],
      },
      {
        key: "pctl_disp",
        description: "The width between the window's upper and lower percentiles (90th and 10th) as a % of its median: a volatility measure one spike can't stretch.",
        signals: [
          { value: "pd_level", label: "Dispersion vs Level", example: "pctl_dispersion(63, 90, 10)[-1] < 10" },
          { value: "pd_rising", label: "Dispersion Rising", example: "pctl_dispersion(63, 90, 10)[-1] > pctl_dispersion(63, 90, 10)[-2]" },
          { value: "pd_falling", label: "Dispersion Falling", example: "pctl_dispersion(63, 90, 10)[-1] < pctl_dispersion(63, 90, 10)[-2]" },
        ],
      },
      {
        key: "persistence",
        description: "How many bars in a row the close has sat in the top or bottom 20% of its window by percentile rank: +N in the top band, −N in the bottom, 0 between. An alert counts back over the bars it loads (about 280 daily).",
        signals: [
          { value: "ps_high", label: "In Top Band 5+ Bars", example: "band_persistence(63, 20)[-1] >= 5" },
          { value: "ps_low", label: "In Bottom Band 5+ Bars", example: "band_persistence(63, 20)[-1] <= -5" },
          { value: "ps_level", label: "Run vs Level", example: "band_persistence(63, 20)[-1] >= 10" },
        ],
      },
      {
        key: "vhf",
        description: "The close's range over the period ÷ the sum of its bar-to-bar moves: high when price trends, low in a range. 0.35 is a common divider.",
        signals: [
          { value: "vhf_trending", label: "Trending (> 0.35)", example: "vhf(28)[-1] > 0.35" },
          { value: "vhf_ranging", label: "Ranging (< 0.35)", example: "vhf(28)[-1] < 0.35" },
          { value: "vhf_level", label: "VHF vs Level", example: "vhf(28)[-1] > 0.35" },
        ],
      },
    ],
  },
  {
    group: "Trend",
    indicators: [
      {
        key: "supertrend",
        description: "ATR-band trend follower with flip signals.",
        signals: [
          { value: "flip_up_expected", label: "Price close to the line from below (flip up possible)", example: "relative_gap(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True), 3)[-1] <= 0.2 and gap(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True))[-1] < 0" },
          { value: "flip_down_expected", label: "Price close to the line from above (flip down possible)", example: "relative_gap(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True), 3)[-1] <= 0.2 and gap(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True))[-1] > 0" },
          { value: "st_uptrend", label: "Uptrend", example: "supertrend(10, 3)[-1] == 1" },
          { value: "st_downtrend", label: "Downtrend", example: "supertrend(10, 3)[-1] == -1" },
          { value: "st_price_above", label: "Price Above SuperTrend", example: "Close[-1] > supertrend_upper(10, 3)[-1]" },
          { value: "st_price_below", label: "Price Below SuperTrend", example: "Close[-1] < supertrend_lower(10, 3)[-1]" },
          { value: "st_changed_uptrend", label: "Changed to Uptrend", example: "supertrend(10, 3)[-1] == 1 and supertrend(10, 3)[-2] == -1" },
          { value: "st_changed_downtrend", label: "Changed to Downtrend", example: "supertrend(10, 3)[-1] == -1 and supertrend(10, 3)[-2] == 1" },
          { value: "st_any_change", label: "Any Trend Change", example: "supertrend(10, 3)[-1] != supertrend(10, 3)[-2]" },
        ],
      },
      {
        key: "trend_magic",
        description: "CCI + ATR trailing line with bull / bear and buy / sell signals.",
        signals: [
          { value: "tm_bullish", label: "Bullish (CCI ≥ 0)", example: "trend_magic_signal(20, 1, 5)[-1] == 1" },
          { value: "tm_bearish", label: "Bearish (CCI < 0)", example: "trend_magic_signal(20, 1, 5)[-1] == -1" },
          { value: "tm_price_above", label: "Price Above Trend Magic", example: "Close[-1] > trend_magic(20, 1, 5)[-1]" },
          { value: "tm_price_below", label: "Price Below Trend Magic", example: "Close[-1] < trend_magic(20, 1, 5)[-1]" },
          { value: "tm_price_crossed", label: "Price Crossed Trend Magic", example: "(Close[-1] > tm[-1] and Close[-2] <= tm[-2]) or (Close[-1] < tm[-1] and Close[-2] >= tm[-2])" },
          { value: "tm_buy_signal", label: "Buy Signal (Low crosses above)", example: "Low[-1] > tm[-1] and Low[-2] <= tm[-2]" },
          { value: "tm_sell_signal", label: "Sell Signal (High crosses below)", example: "High[-1] < tm[-1] and High[-2] >= tm[-2]" },
          { value: "tm_any_cross", label: "Any Cross", example: "((Close[-1] > tm[-1]) != (Close[-2] > tm[-2]))" },
        ],
      },
      {
        key: "sar",
        description: "Parabolic Stop-and-Reverse dots.",
        signals: [
          { value: "flip_up_expected", label: "Price close to SAR from below (flip up possible)", example: "relative_gap(Close, sar(0.02, 0.2), 3)[-1] <= 0.2 and gap(Close, sar(0.02, 0.2))[-1] < 0" },
          { value: "flip_down_expected", label: "Price close to SAR from above (flip down possible)", example: "relative_gap(Close, sar(0.02, 0.2), 3)[-1] <= 0.2 and gap(Close, sar(0.02, 0.2))[-1] > 0" },
          { value: "sar_price_above", label: "Price Above SAR", example: "Close[-1] > sar(0.02, 0.2)[-1]" },
          { value: "sar_price_below", label: "Price Below SAR", example: "Close[-1] < sar(0.02, 0.2)[-1]" },
          { value: "sar_cross_above", label: "Price Crossed Above SAR", example: "(Close[-1] > sar(0.02, 0.2)[-1]) and (Close[-2] <= sar(0.02, 0.2)[-2])" },
          { value: "sar_cross_below", label: "Price Crossed Below SAR", example: "(Close[-1] < sar(0.02, 0.2)[-1]) and (Close[-2] >= sar(0.02, 0.2)[-2])" },
        ],
      },
      {
        key: "ichimoku",
        description: "Full Ichimoku system: cloud, TK cross, conversion / base lines and lagging span.",
        signals: [
          { value: "tk_cross_up_expected", label: "Bullish TK cross expected (Tenkan converging up on Kijun)", example: "bars_to_cross(ichimoku_conversion(periods=9), ichimoku_base(periods=26), 3)[-1] <= 5 and gap(ichimoku_conversion(periods=9), ichimoku_base(periods=26))[-1] < 0" },
          { value: "tk_cross_down_expected", label: "Bearish TK cross expected (Tenkan converging down on Kijun)", example: "bars_to_cross(ichimoku_conversion(periods=9), ichimoku_base(periods=26), 3)[-1] <= 5 and gap(ichimoku_conversion(periods=9), ichimoku_base(periods=26))[-1] > 0" },
          { value: "approaching_kijun_from_below", label: "Price approaching Kijun from below", example: "relative_gap(Close, ichimoku_base(periods=26), 3)[-1] <= 0.2 and gap(Close, ichimoku_base(periods=26))[-1] < 0" },
          { value: "approaching_kijun_from_above", label: "Price approaching Kijun from above", example: "relative_gap(Close, ichimoku_base(periods=26), 3)[-1] <= 0.2 and gap(Close, ichimoku_base(periods=26))[-1] > 0" },
          { value: "ichimoku_price_above_cloud", label: "Price Above Cloud", example: "Close[-1] > ichimoku_cloud_top(9, 26, 52)[-1]" },
          { value: "ichimoku_price_below_cloud", label: "Price Below Cloud", example: "Close[-1] < ichimoku_cloud_bottom(9, 26, 52)[-1]" },
          { value: "ichimoku_price_in_cloud", label: "Price In Cloud", example: "(Close[-1] <= cloud_top[-1]) and (Close[-1] >= cloud_bottom[-1])" },
          { value: "ichimoku_price_entered_cloud_above", label: "Entered Cloud (from Above)", example: "(Close[-2] > cloud_top[-2]) and (Close[-1] <= cloud_top[-1]) and (Close[-1] >= cloud_bottom[-1])" },
          { value: "ichimoku_price_entered_cloud_below", label: "Entered Cloud (from Below)", example: "(Close[-2] < cloud_bottom[-2]) and (Close[-1] >= cloud_bottom[-1]) and (Close[-1] <= cloud_top[-1])" },
          { value: "ichimoku_price_entered_cloud_any", label: "Entered Cloud (Any)", example: "((Close[-2] > cloud_top[-2]) or (Close[-2] < cloud_bottom[-2])) and (Close[-1] <= cloud_top[-1]) and (Close[-1] >= cloud_bottom[-1])" },
          { value: "ichimoku_price_crossed_above_cloud", label: "Crossed Above Cloud", example: "(Close[-1] > cloud_top[-1]) and (Close[-2] <= cloud_top[-2])" },
          { value: "ichimoku_price_crossed_below_cloud", label: "Crossed Below Cloud", example: "(Close[-1] < cloud_bottom[-1]) and (Close[-2] >= cloud_bottom[-2])" },
          { value: "ichimoku_tk_cross_bull", label: "TK Cross Bullish", example: "(conversion[-1] > base[-1]) and (conversion[-2] <= base[-2])" },
          { value: "ichimoku_tk_cross_bear", label: "TK Cross Bearish", example: "(conversion[-1] < base[-1]) and (conversion[-2] >= base[-2])" },
          { value: "ichimoku_price_cross_above_conversion", label: "Price Crosses Above Conversion", example: "(Close[-1] > conversion[-1]) and (Close[-2] <= conversion[-2])" },
          { value: "ichimoku_price_cross_below_conversion", label: "Price Crosses Below Conversion", example: "(Close[-1] < conversion[-1]) and (Close[-2] >= conversion[-2])" },
          { value: "ichimoku_price_cross_above_base", label: "Price Crosses Above Base", example: "(Close[-1] > base[-1]) and (Close[-2] <= base[-2])" },
          { value: "ichimoku_price_cross_below_base", label: "Price Crosses Below Base", example: "(Close[-1] < base[-1]) and (Close[-2] >= base[-2])" },
          { value: "ichimoku_cloud_bullish", label: "Cloud Bullish (Green)", example: "ichimoku_cloud_signal(9, 26, 52)[-1] == 1" },
          { value: "ichimoku_cloud_bearish", label: "Cloud Bearish (Red)", example: "ichimoku_cloud_signal(9, 26, 52)[-1] == -1" },
          { value: "ichimoku_cloud_turned_bullish", label: "Cloud Turned Bullish", example: "(cloud_signal[-1] == 1) and (cloud_signal[-2] != 1)" },
          { value: "ichimoku_cloud_turned_bearish", label: "Cloud Turned Bearish", example: "(cloud_signal[-1] == -1) and (cloud_signal[-2] != -1)" },
          { value: "ichimoku_price_above_conversion", label: "Price Above Conversion Line", example: "Close[-1] > ichimoku_conversion(9)[-1]" },
          { value: "ichimoku_price_below_conversion", label: "Price Below Conversion Line", example: "Close[-1] < ichimoku_conversion(9)[-1]" },
          { value: "ichimoku_price_above_base", label: "Price Above Base Line", example: "Close[-1] > ichimoku_base(26)[-1]" },
          { value: "ichimoku_price_below_base", label: "Price Below Base Line", example: "Close[-1] < ichimoku_base(26)[-1]" },
          { value: "ichimoku_conversion_above_base", label: "Conversion Above Base", example: "conversion[-1] > base[-1]" },
          { value: "ichimoku_conversion_below_base", label: "Conversion Below Base", example: "conversion[-1] < base[-1]" },
          { value: "ichimoku_lagging_above_price", label: "Lagging Span Above Price", example: "lagging[-1] > Close[-27]" },
          { value: "ichimoku_lagging_below_price", label: "Lagging Span Below Price", example: "lagging[-1] < Close[-27]" },
          { value: "ichimoku_lagging_crossed_above", label: "Lagging Span Crossed Above", example: "(lagging[-1] > Close[-27]) and (lagging[-2] <= Close[-28])" },
          { value: "ichimoku_lagging_crossed_below", label: "Lagging Span Crossed Below", example: "(lagging[-1] < Close[-27]) and (lagging[-2] >= Close[-28])" },
        ],
      },
      {
        key: "pivot_sr",
        description: "Pivot-based support/resistance proximity, crossovers and strong-level breaks.",
        signals: [
          { value: "pivot_sr_any_signal", label: "Any Signal", example: "pivot_sr(5, 5)[-1] != 0" },
          { value: "pivot_sr_near_support", label: "Near Support", example: "pivot_sr(5, 5)[-1] == 1" },
          { value: "pivot_sr_near_resistance", label: "Near Resistance", example: "pivot_sr(5, 5)[-1] == -1" },
          { value: "pivot_sr_near_any", label: "Near Any Level", example: "abs(pivot_sr(5, 5)[-1]) == 1" },
          { value: "pivot_sr_crossover_bullish", label: "Bullish Crossover", example: "pivot_sr(5, 5)[-1] == 2" },
          { value: "pivot_sr_crossover_bearish", label: "Bearish Crossover", example: "pivot_sr(5, 5)[-1] == -2" },
          { value: "pivot_sr_any_crossover", label: "Any Crossover", example: "abs(pivot_sr(5, 5)[-1]) == 2" },
          { value: "pivot_sr_broke_strong_support", label: "Broke Strong Support", example: "pivot_sr(5, 5)[-1] == -3" },
          { value: "pivot_sr_broke_strong_resistance", label: "Broke Strong Resistance", example: "pivot_sr(5, 5)[-1] == 3" },
        ],
      },
      {
        key: "auto_trendline",
        description: "Automatically-drawn pivot trendlines with break and cross signals.",
        signals: [
          { value: "break_resistance", label: "Close breaks above resistance", example: "auto_trendline_break_up(length=8)[-1] == 1" },
          { value: "break_support", label: "Close breaks below support", example: "auto_trendline_break_down(length=8)[-1] == 1" },
          { value: "cross_resistance", label: "Close crosses resistance (either way)", example: "auto_trendline_cross_upper(length=8)[-1] == 1" },
          { value: "cross_support", label: "Close crosses support (either way)", example: "auto_trendline_cross_lower(length=8)[-1] == 1" },
          { value: "cross_any", label: "Close crosses either trendline", example: "auto_trendline_cross_any(length=8)[-1] == 1" },
          { value: "above_resistance", label: "Price above resistance line", example: "Close[-1] > auto_trendline_upper(length=8)[-1]" },
          { value: "below_support", label: "Price below support line", example: "Close[-1] < auto_trendline_lower(length=8)[-1]" },
          { value: "resistance_changed", label: "Resistance line changed", example: "auto_trendline_resistance_changed(length=8)[-1] == 1" },
          { value: "support_changed", label: "Support line changed", example: "auto_trendline_support_changed(length=8)[-1] == 1" },
          { value: "new_trendline", label: "Any trendline changed", example: "auto_trendline_new(length=8)[-1] == 1" },
        ],
      },
      {
        key: "macd_sr",
        description:
          "Port of the TradingView MACD Support and Resistance script: each MACD/signal bearish cross stamps a resistance level at the recent N-bar high, each bullish cross a support level at the N-bar low. Levels stay live until price trades through them (or the level cap drops the oldest). Oscillator and signal MA can each be EMA or SMA.",
        signals: [
          { value: "flip_to_blue_expected", label: "Flip to blue expected (orange→blue within N bars)", example: "bars_to_cross(macd_sr_line(fast=12, slow=26, signal=9, lookback=6), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 3 and gap(macd_sr_line(fast=12, slow=26, signal=9, lookback=6), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6))[-1] < 0" },
          { value: "flip_to_orange_expected", label: "Flip to orange expected (blue→orange within N bars)", example: "bars_to_cross(macd_sr_line(fast=12, slow=26, signal=9, lookback=6), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 3 and gap(macd_sr_line(fast=12, slow=26, signal=9, lookback=6), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6))[-1] > 0" },
          { value: "approaching_support", label: "Price approaching nearest support", example: "relative_gap(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 0.2 and gap(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6))[-1] > 0" },
          { value: "approaching_resistance", label: "Price approaching nearest resistance", example: "relative_gap(Close, macd_sr_resistance(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 0.2 and gap(Close, macd_sr_resistance(fast=12, slow=26, signal=9, lookback=6))[-1] < 0" },
          { value: "break_support", label: "Price breaks below a support level", example: "macd_sr_break_down(fast=12, slow=26, signal=9, lookback=6)[-1] == 1" },
          { value: "break_resistance", label: "Price breaks above a resistance level", example: "macd_sr_break_up(fast=12, slow=26, signal=9, lookback=6)[-1] == 1" },
          { value: "new_support", label: "New support level (MACD bullish cross)", example: "macd_sr_new_support(fast=12, slow=26, signal=9, lookback=6)[-1] == 1" },
          { value: "new_resistance", label: "New resistance level (MACD bearish cross)", example: "macd_sr_new_resistance(fast=12, slow=26, signal=9, lookback=6)[-1] == 1" },
          { value: "new_level", label: "New level, either direction (any MACD cross)", example: "macd_sr_new_level(fast=12, slow=26, signal=9, lookback=6)[-1] == 1" },
          { value: "near_support", label: "Close within % of nearest support", example: "macd_sr_support_dist(fast=12, slow=26, signal=9, lookback=6)[-1] <= 1" },
          { value: "near_resistance", label: "Close within % of nearest resistance", example: "macd_sr_resistance_dist(fast=12, slow=26, signal=9, lookback=6)[-1] <= 1" },
          { value: "has_support", label: "At least N live support levels", example: "macd_sr_support_count(fast=12, slow=26, signal=9, lookback=6)[-1] >= 1" },
          { value: "has_resistance", label: "At least N live resistance levels", example: "macd_sr_resistance_count(fast=12, slow=26, signal=9, lookback=6)[-1] >= 1" },
        ],
      },
      {
        key: "adx",
        description: "Average Directional Index trend strength with +DI / −DI crosses.",
        signals: [
          { value: "strong_trend", label: "Strong Trend (ADX > 25)", example: "adx(14)[-1] > 25" },
          { value: "weak_trend", label: "Weak Trend (ADX < 20)", example: "adx(14)[-1] < 20" },
          { value: "adx_level", label: "ADX vs Level", example: "adx(14)[-1] > 25" },
          { value: "di_bullish_cross", label: "+DI Crosses Above −DI", example: "(plus_di(14)[-1] > minus_di(14)[-1]) and (plus_di(14)[-2] <= minus_di(14)[-2])" },
          { value: "di_bearish_cross", label: "+DI Crosses Below −DI", example: "(plus_di(14)[-1] < minus_di(14)[-1]) and (plus_di(14)[-2] >= minus_di(14)[-2])" },
          { value: "plus_above_minus", label: "+DI Above −DI", example: "plus_di(14)[-1] > minus_di(14)[-1]" },
        ],
      },
      {
        key: "vortex",
        description: "Vortex Indicator VI+ / VI− trend crosses.",
        signals: [
          { value: "bullish_cross", label: "Bullish Cross (VI+ over VI−)", example: "(vortex_plus(14)[-1] > vortex_minus(14)[-1]) and (vortex_plus(14)[-2] <= vortex_minus(14)[-2])" },
          { value: "bearish_cross", label: "Bearish Cross (VI+ under VI−)", example: "(vortex_plus(14)[-1] < vortex_minus(14)[-1]) and (vortex_plus(14)[-2] >= vortex_minus(14)[-2])" },
          { value: "plus_above_minus", label: "VI+ Above VI−", example: "vortex_plus(14)[-1] > vortex_minus(14)[-1]" },
          { value: "minus_above_plus", label: "VI− Above VI+", example: "vortex_minus(14)[-1] > vortex_plus(14)[-1]" },
        ],
      },
    ],
  },
  {
    group: "Volume",
    indicators: [
      {
        key: "volume",
        description: "Volume relative to its recent average.",
        signals: [
          { value: "volume_above_average", label: "Volume Above Average", example: "volume_above_average: 1.5x" },
          { value: "volume_spike", label: "Volume Spike", example: "volume_spike: 2x" },
        ],
      },
    ],
  },
  {
    group: "Statistical",
    indicators: [
      {
        key: "zscore",
        description:
          "Rolling z-score (sample standard deviations from the mean, as Charts' Rolling Z-Score) of a chosen source — RSI by default, or any input source. Compare to a level in σ or detect crossings.",
        signals: [
          { value: "zscore_compare", label: "Z-Score vs Level", example: "zscore(rsi(14), lookback=20)[-1] > 2" },
          { value: "zscore_cross_above", label: "Z-Score Cross Above", example: "(zscore(rsi(14), lookback=20)[-1] > 2) and (zscore(rsi(14), lookback=20)[-2] <= 2)" },
          { value: "zscore_cross_below", label: "Z-Score Cross Below", example: "(zscore(rsi(14), lookback=20)[-1] < -2) and (zscore(rsi(14), lookback=20)[-2] >= -2)" },
        ],
      },
      {
        key: "percent_rank",
        description:
          "Where the current value sits vs its own history, 0–100: the share of the window's other bars at or below it, over the lookback window with the bar itself (Charts' Percentile Rank; TradingView's ta.percentrank over one bar fewer). Best pointed at a mean-reverting source (ATR%, Volume, distance-from-MA) via the rank source.",
        signals: [
          { value: "pr_overbought", label: "Overbought (> 80)", example: "percent_rank(timeperiod=252)[-1] > 80" },
          { value: "pr_oversold", label: "Oversold (< 20)", example: "percent_rank(timeperiod=252)[-1] < 20" },
          { value: "pr_level", label: "Percent Rank vs Level", example: "percent_rank(timeperiod=252)[-1] > 80" },
          { value: "pr_cross_above_level", label: "Crosses Above Level", example: "(percent_rank(timeperiod=252)[-1] > 80) and (percent_rank(timeperiod=252)[-2] <= 80)" },
          { value: "pr_cross_below_level", label: "Crosses Below Level", example: "(percent_rank(timeperiod=252)[-1] < 20) and (percent_rank(timeperiod=252)[-2] >= 20)" },
        ],
      },
      {
        key: "percentile",
        description:
          "The value marking the Nth percentile of the lookback window, in source units (Pine ta.percentile_*). Linear-interpolation or nearest-rank method; the source is both the band input and the comparison operand.",
        signals: [
          { value: "pctl_price_above_upper", label: "Source Above Upper Band", example: "Close[-1] > percentile(timeperiod=252, percentile=80)[-1]" },
          { value: "pctl_price_below_lower", label: "Source Below Lower Band", example: "Close[-1] < percentile(timeperiod=252, percentile=20)[-1]" },
          { value: "pctl_price_cross_above_upper", label: "Source Crosses Above Upper Band", example: "(Close[-1] > percentile(timeperiod=252, percentile=80)[-1]) and (Close[-2] <= percentile(timeperiod=252, percentile=80)[-2])" },
          { value: "pctl_price_cross_below_lower", label: "Source Crosses Below Lower Band", example: "(Close[-1] < percentile(timeperiod=252, percentile=20)[-1]) and (Close[-2] >= percentile(timeperiod=252, percentile=20)[-2])" },
        ],
      },
      {
        key: "rolling_median",
        description:
          "Robust location — the rolling median of a chosen source (Close by default). Unlike an SMA, a single spike can't drag it, so 'source vs its own median' stays meaningful on noisy series.",
        signals: [
          { value: "rmed_above", label: "Source Above Median", example: "Close[-1] > rolling_median(timeperiod=20)[-1]" },
          { value: "rmed_below", label: "Source Below Median", example: "Close[-1] < rolling_median(timeperiod=20)[-1]" },
          { value: "rmed_cross_above", label: "Source Crosses Above Median", example: "(Close[-1] > rolling_median(timeperiod=20)[-1]) and (Close[-2] <= rolling_median(timeperiod=20)[-2])" },
          { value: "rmed_cross_below", label: "Source Crosses Below Median", example: "(Close[-1] < rolling_median(timeperiod=20)[-1]) and (Close[-2] >= rolling_median(timeperiod=20)[-2])" },
        ],
      },
      {
        key: "mad",
        description:
          "Robust dispersion — median(|x − median|) over the window, in source units. Ignores outliers the way stddev can't, so it stays tight when a spike would blow out σ.",
        signals: [
          { value: "mad_compare", label: "MAD vs Level", example: "mad(timeperiod=20)[-1] > 1.5" },
        ],
      },
      {
        key: "robust_zscore",
        description:
          "(x − median) / (1.4826·MAD): an outlier-resistant drop-in for the z-score. One spike drags the mean and inflates σ (widening normal-z bands); median/MAD ignore it, so bands stay tight. Also selectable as the 'Robust' mode on the z-score wrap.",
        signals: [
          { value: "rz_compare", label: "Robust Z vs Level", example: "robust_zscore(Close, lookback=20)[-1] > 2" },
          { value: "rz_cross_above", label: "Robust Z Cross Above", example: "(robust_zscore(Close, lookback=20)[-1] > 2) and (robust_zscore(Close, lookback=20)[-2] <= 2)" },
          { value: "rz_cross_below", label: "Robust Z Cross Below", example: "(robust_zscore(Close, lookback=20)[-1] < -2) and (robust_zscore(Close, lookback=20)[-2] >= -2)" },
        ],
      },
      {
        key: "skew",
        description:
          "Rolling asymmetry (population g1) of the source's log returns, as Charts' Rolling Skewness. Positive skew = the up moves stretch further than the down moves; negative = the reverse.",
        signals: [
          { value: "skew_positive", label: "Positive Skew (> 0)", example: "skew(timeperiod=20)[-1] > 0" },
          { value: "skew_negative", label: "Negative Skew (< 0)", example: "skew(timeperiod=20)[-1] < 0" },
          { value: "skew_level", label: "Skew vs Level", example: "skew(timeperiod=20)[-1] > 0.5" },
        ],
      },
      {
        key: "kurtosis",
        description:
          "Rolling excess kurtosis of the source's log returns, as Charts' Rolling Kurtosis (0 = normal, > 0 = fatter tails than normal). High kurtosis means σ-bands understate the extreme moves.",
        signals: [
          { value: "kurt_high", label: "Fat Tails (> 1)", example: "kurtosis(timeperiod=20)[-1] > 1" },
          { value: "kurt_low", label: "Thin Tails (< 0)", example: "kurtosis(timeperiod=20)[-1] < 0" },
          { value: "kurt_level", label: "Kurtosis vs Level", example: "kurtosis(timeperiod=20)[-1] > 3" },
        ],
      },
      {
        key: "winsor_zscore",
        description:
          "The current value against the window's mean and σ after clipping its top and bottom few percent (default 5%), as Charts' Winsorized Z-Score — a middle ground between raw stdev and full percentile ranking. One spike can't blow out the mean and σ, and a value beyond the clip line still reads large.",
        signals: [
          { value: "wz_compare", label: "Winsor Z vs Level", example: "winsor_zscore(Close, lookback=20, limit=0.05)[-1] > 2" },
          { value: "wz_cross_above", label: "Winsor Z Cross Above", example: "(winsor_zscore(Close, lookback=20, limit=0.05)[-1] > 2) and (winsor_zscore(Close, lookback=20, limit=0.05)[-2] <= 2)" },
          { value: "wz_cross_below", label: "Winsor Z Cross Below", example: "(winsor_zscore(Close, lookback=20, limit=0.05)[-1] < -2) and (winsor_zscore(Close, lookback=20, limit=0.05)[-2] >= -2)" },
        ],
      },
      {
        key: "entropy",
        description:
          "Normalized rolling Shannon entropy (0 = ordered, 1 = maximally disordered) over a histogram of the source's log returns, as Charts' Rolling Entropy. A distribution-free read on how choppy the series is, independent of level.",
        signals: [
          { value: "ent_high", label: "High Disorder (> 0.8)", example: "entropy(timeperiod=20, bins=8)[-1] > 0.8" },
          { value: "ent_low", label: "Low Disorder (< 0.2)", example: "entropy(timeperiod=20, bins=8)[-1] < 0.2" },
          { value: "ent_level", label: "Entropy vs Level", example: "entropy(timeperiod=20, bins=8)[-1] > 0.9" },
        ],
      },
    ],
  },
  {
    group: "More Indicators",
    indicators: [
      {
        key: "coppock",
        description: "Long-horizon momentum: a weighted MA of two rates of change. Zero-line crosses and turns are classic long signals.",
        signals: [
          { value: "above_zero", label: "Above Zero", example: "coppock(10, 14, 11)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "coppock(10, 14, 11)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(coppock(10, 14, 11)[-1] > 0) and (coppock(10, 14, 11)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(coppock(10, 14, 11)[-1] < 0) and (coppock(10, 14, 11)[-2] >= 0)" },
          { value: "rising", label: "Turning Up", example: "coppock(10, 14, 11)[-1] > coppock(10, 14, 11)[-2]" },
          { value: "falling", label: "Turning Down", example: "coppock(10, 14, 11)[-1] < coppock(10, 14, 11)[-2]" },
        ],
      },
      {
        key: "elder_ray",
        description: "High/Low distance from an EMA — buying (Bull) and selling (Bear) pressure. Classic setups combine trend with a fading opposite power.",
        signals: [
          { value: "bull_positive", label: "Bull Power > 0", example: "elder_bull(13)[-1] > 0" },
          { value: "bull_negative", label: "Bull Power < 0", example: "elder_bull(13)[-1] < 0" },
          { value: "bear_positive", label: "Bear Power > 0", example: "elder_bear(13)[-1] > 0" },
          { value: "bear_negative", label: "Bear Power < 0", example: "elder_bear(13)[-1] < 0" },
          { value: "bull_rising", label: "Bull Power Rising", example: "elder_bull(13)[-1] > elder_bull(13)[-2]" },
          { value: "bear_rising", label: "Bear Power Rising", example: "elder_bear(13)[-1] > elder_bear(13)[-2]" },
          { value: "buy_setup", label: "Buy Setup (Bear<0 rising)", example: "(elder_bear(13)[-1] < 0) and (elder_bear(13)[-1] > elder_bear(13)[-2])" },
          { value: "sell_setup", label: "Sell Setup (Bull>0 falling)", example: "(elder_bull(13)[-1] > 0) and (elder_bull(13)[-1] < elder_bull(13)[-2])" },
        ],
      },
      {
        key: "klinger",
        description: "Volume-force oscillator (fast/slow EMA of volume force) with an EMA signal line. Zero-line and signal-line crosses flag volume-led turns.",
        signals: [
          { value: "above_zero", label: "Above Zero", example: "klinger(34, 55)[-1] > 0" },
          { value: "below_zero", label: "Below Zero", example: "klinger(34, 55)[-1] < 0" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(klinger(34, 55)[-1] > 0) and (klinger(34, 55)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(klinger(34, 55)[-1] < 0) and (klinger(34, 55)[-2] >= 0)" },
          { value: "signal_bullish", label: "Cross Above Signal", example: "(klinger(34, 55)[-1] > klinger_signal(34, 55, 13)[-1]) and (klinger(34, 55)[-2] <= klinger_signal(34, 55, 13)[-2])" },
          { value: "signal_bearish", label: "Cross Below Signal", example: "(klinger(34, 55)[-1] < klinger_signal(34, 55, 13)[-1]) and (klinger(34, 55)[-2] >= klinger_signal(34, 55, 13)[-2])" },
        ],
      },
      {
        key: "hist_vol",
        description: "Annualized standard deviation of log returns (percent). Compare to a level, or detect rising/falling volatility regimes.",
        signals: [
          { value: "hv_level", label: "HV vs Level", example: "hist_vol(20, 252)[-1] > 30" },
          { value: "hv_rising", label: "HV Rising", example: "hist_vol(20, 252)[-1] > hist_vol(20, 252)[-2]" },
          { value: "hv_falling", label: "HV Falling", example: "hist_vol(20, 252)[-1] < hist_vol(20, 252)[-2]" },
        ],
      },
      {
        key: "squeeze",
        description: "Bollinger-inside-Keltner volatility compression with a momentum histogram. Fire = squeeze releases; ride the momentum sign.",
        signals: [
          { value: "squeeze_on", label: "Squeeze On (compressed)", example: "squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 1" },
          { value: "squeeze_off", label: "Squeeze Off (expanded)", example: "squeeze_off(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 1" },
          { value: "squeeze_fired", label: "Squeeze Fired (on→off)", example: "(squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-2] == 1) and (squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 0)" },
          { value: "momentum_positive", label: "Momentum Positive", example: "squeeze_momentum(kc_length=20)[-1] > 0" },
          { value: "momentum_negative", label: "Momentum Negative", example: "squeeze_momentum(kc_length=20)[-1] < 0" },
          { value: "momentum_rising", label: "Momentum Rising", example: "squeeze_momentum(kc_length=20)[-1] > squeeze_momentum(kc_length=20)[-2]" },
          { value: "momentum_falling", label: "Momentum Falling", example: "squeeze_momentum(kc_length=20)[-1] < squeeze_momentum(kc_length=20)[-2]" },
        ],
      },
    ],
  },
  {
    group: "Transforms",
    indicators: [
      {
        key: "converging",
        description:
          "Anticipate a cross instead of waiting for it. bars_to_cross projects how many bars until A reaches B from the average closure of the gap over the last few bars; the signal fires when that projection is within N bars (read N as at least this many — the projection runs short). gap / gap_pct give the signed distance. Backtested on the MACD colour flip: fires on 14% of days, the flip follows within 3 bars 64% of the time vs 22% for a random day. The distance signals use relative_gap instead: the gap as a multiple of the pair's own usual gap, with no cross in the last few bars, so 0.2 means a fifth of the usual distance on any stock. On held-out data that beat the projection at the same signal count on every price-vs-line pair and on Fisher; the projection stays better on standard MACD and the Tenkan/Kijun cross.",
        signals: [
          { value: "converging_up", label: "A approaching B from below (cross up expected)", example: "bars_to_cross(rsi(14), 30, 3)[-1] <= 5 and gap(rsi(14), 30)[-1] < 0" },
          { value: "converging_down", label: "A approaching B from above (cross down expected)", example: "bars_to_cross(rsi(14), 70, 3)[-1] <= 5 and gap(rsi(14), 70)[-1] > 0" },
          { value: "converging_any", label: "A approaching B (either side)", example: "bars_to_cross(ema(10), ema(50), 3)[-1] <= 5" },
          { value: "approaching_up", label: "A close to B from below (distance)", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2 and gap(Close, sma(200))[-1] < 0" },
          { value: "approaching_down", label: "A close to B from above (distance)", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2 and gap(Close, sma(200))[-1] > 0" },
          { value: "approaching_any", label: "A close to B, either side (distance)", example: "relative_gap(Close, sma(200), 3)[-1] <= 0.2" },
        ],
      },
      {
        key: "indicator_cross",
        description: "True cross detection between any indicator and another indicator or a fixed level — fires only on the crossing bar, not while the level holds.",
        signals: [
          { value: "cross_above", label: "Crosses Above", example: "crossover(rsi(14), 30)[-1] == 1" },
          { value: "cross_below", label: "Crosses Below", example: "crossunder(rsi(14), 70)[-1] == 1" },
          { value: "cross_any", label: "Crosses (Either Way)", example: "cross(ema(10), sma(50))[-1] == 1" },
        ],
      },
      {
        key: "rolling_extreme",
        description: "Rolling max/min of any indicator — 'at an N-bar high/low' or breaks of the prior N-bar extreme.",
        signals: [
          { value: "at_high", label: "At N-bar High", example: "Close[-1] >= highest(Close, 20)[-1]" },
          { value: "at_low", label: "At N-bar Low", example: "Close[-1] <= lowest(Close, 20)[-1]" },
          { value: "breakout_high", label: "Breaks Prior N-bar High", example: "Close[-1] > highest(Close, 20)[-2]" },
          { value: "breakdown_low", label: "Breaks Prior N-bar Low", example: "Close[-1] < lowest(Close, 20)[-2]" },
        ],
      },
      {
        key: "indicator_trend",
        description: "Direction and slope of any indicator: consecutive-bar rising/falling, regression slope sign, or change over N bars vs a level.",
        signals: [
          { value: "rising", label: "Rising N bars", example: "rising(rsi(14), 3)[-1] == 1" },
          { value: "falling", label: "Falling N bars", example: "falling(rsi(14), 3)[-1] == 1" },
          { value: "slope_up", label: "Slope Up", example: "slope(rsi(14), 3)[-1] > 0" },
          { value: "slope_down", label: "Slope Down", example: "slope(rsi(14), 3)[-1] < 0" },
          { value: "change_level", label: "Change vs Level", example: "change(rsi(14), 3)[-1] > 10" },
        ],
      },
      {
        key: "arithmetic",
        description: "Spread, sum, product, or ratio of two operands compared to a level — e.g. price minus its MA, or a fast/slow MA spread.",
        signals: [
          { value: "spread_compare", label: "A ∘ B vs Level", example: "Close[-1] - sma(20)[-1] > 0" },
        ],
      },
      {
        key: "event_timing",
        description: "How recently an event fired (bars since a cross) or how persistent a trend is (consecutive up/down bars).",
        signals: [
          { value: "bars_since_cross_above", label: "Bars Since Cross Above", example: "bars_since(crossover(rsi(14), 30))[-1] < 5" },
          { value: "bars_since_cross_below", label: "Bars Since Cross Below", example: "bars_since(crossunder(rsi(14), 70))[-1] < 5" },
          { value: "streak_rising", label: "Consecutive Up Bars", example: "streak(rising(Close, 1))[-1] > 5" },
          { value: "streak_falling", label: "Consecutive Down Bars", example: "streak(falling(Close, 1))[-1] > 5" },
        ],
      },
      {
        key: "indicator_response",
        description:
          "Is price responding to the indicator's current move the way it did on this stock's own comparable past moves? Legs are defined by the indicator's own reversals (no overbought/oversold levels, no fixed window); analogs are same-direction past legs within `history` bars, with price sampled where each had covered the same distance. Percentile < 20 = price under-responding vs its history; > 80 = over-responding. Works on any indicator (HARSI RSI, RSI, Stochastic, CMO, …).",
        signals: [
          { value: "response_pctile", label: "Price Response Percentile", example: "ind_response_pctile(harsi_rsi(14), 500)[-1] < 20" },
          { value: "response_ratio", label: "Price Response Ratio", example: "ind_response_ratio(harsi_rsi(14), 500)[-1] < 0.5" },
          { value: "leg_price_pct", label: "Price Move This Leg (%)", example: "ind_leg_price_pct(harsi_rsi(14), 500)[-1] < 1" },
          { value: "leg_move", label: "Indicator Move This Leg", example: "ind_leg_move(harsi_rsi(14), 500)[-1] > 10" },
          { value: "leg_analogs", label: "Analog Legs Found", example: "ind_leg_analogs(harsi_rsi(14), 500)[-1] >= 5" },
          { value: "leg_up", label: "Indicator Leg Is Up", example: "ind_leg_dir(harsi_rsi(14), 500)[-1] == 1" },
          { value: "leg_down", label: "Indicator Leg Is Down", example: "ind_leg_dir(harsi_rsi(14), 500)[-1] == -1" },
        ],
      },
    ],
  },
  {
    group: "Tom DeMark",
    indicators: [
      {
        key: "td_demarker",
        description: "DeMark's bounded (0–1) momentum oscillator comparing recent up-moves to down-moves. Above 0.7 is overbought, below 0.3 oversold; exits from those zones flag exhaustion turns.",
        signals: [
          { value: "overbought", label: "Overbought", example: "td_demarker(13)[-1] > 0.7" },
          { value: "oversold", label: "Oversold", example: "td_demarker(13)[-1] < 0.3" },
          { value: "cross_up", label: "Crosses Up out of Oversold", example: "(td_demarker(13)[-1] > 0.3) and (td_demarker(13)[-2] <= 0.3)" },
          { value: "cross_down", label: "Crosses Down out of Overbought", example: "(td_demarker(13)[-1] < 0.7) and (td_demarker(13)[-2] >= 0.7)" },
        ],
      },
      {
        key: "td_rei",
        description: "DeMark's bounded (−100…+100) momentum oscillator that weights price change by genuine range expansion. ±40 marks over-extension; zero-line crosses flag momentum shifts.",
        signals: [
          { value: "overbought", label: "Overbought", example: "td_rei(5)[-1] > 40" },
          { value: "oversold", label: "Oversold", example: "td_rei(5)[-1] < -40" },
          { value: "cross_above_zero", label: "Cross Above Zero", example: "(td_rei(5)[-1] > 0) and (td_rei(5)[-2] <= 0)" },
          { value: "cross_below_zero", label: "Cross Below Zero", example: "(td_rei(5)[-1] < 0) and (td_rei(5)[-2] >= 0)" },
        ],
      },
      {
        key: "td_sequential",
        description: "DeMark's exhaustion model. A 9-bar Setup (after a price flip) anticipates a turn; the 13-bar Countdown that follows confirms it. Signed internally: positive = buy side, negative = sell side. Perfection and the aggressive countdown variant are exposed as distinct signals.",
        signals: [
          { value: "buy_setup", label: "Buy Setup Completed (9)", example: "(td_setup[-1] == 9) and (td_setup[-2] != 9)" },
          { value: "sell_setup", label: "Sell Setup Completed (9)", example: "(td_setup[-1] == -9) and (td_setup[-2] != -9)" },
          { value: "buy_setup_perfected", label: "Buy Setup Perfected", example: "td_perfection[-1] == 1" },
          { value: "sell_setup_perfected", label: "Sell Setup Perfected", example: "td_perfection[-1] == -1" },
          { value: "bearish_flip", label: "Bearish Price Flip (buy setup begins)", example: "td_setup[-1] == 1" },
          { value: "bullish_flip", label: "Bullish Price Flip (sell setup begins)", example: "td_setup[-1] == -1" },
          { value: "buy_countdown", label: "Buy Countdown Completed (13)", example: "(td_countdown(flavor='standard')[-1] == 13) and (td_countdown(flavor='standard')[-2] != 13)" },
          { value: "sell_countdown", label: "Sell Countdown Completed (13)", example: "(td_countdown(flavor='standard')[-1] == -13) and (td_countdown(flavor='standard')[-2] != -13)" },
          { value: "buy_countdown_aggressive", label: "Buy Countdown Completed (13, Aggressive)", example: "(td_countdown(flavor='aggressive')[-1] == 13) and (td_countdown(flavor='aggressive')[-2] != 13)" },
          { value: "sell_countdown_aggressive", label: "Sell Countdown Completed (13, Aggressive)", example: "(td_countdown(flavor='aggressive')[-1] == -13) and (td_countdown(flavor='aggressive')[-2] != -13)" },
          { value: "buy_setup_reaches", label: "Buy Setup Reaches N", example: "td_setup[-1] == 8" },
          { value: "sell_setup_reaches", label: "Sell Setup Reaches N", example: "td_setup[-1] == -8" },
          { value: "buy_countdown_reaches", label: "Buy Countdown Reaches N", example: "(td_countdown(flavor='standard')[-1] == 12) and (td_countdown(flavor='standard')[-2] != 12)" },
          { value: "sell_countdown_reaches", label: "Sell Countdown Reaches N", example: "(td_countdown(flavor='standard')[-1] == -12) and (td_countdown(flavor='standard')[-2] != -12)" },
        ],
      },
      {
        key: "td_tdst",
        description: "Support/resistance derived from the most recent completed TD Setup: resistance = highest high of a buy setup, support = lowest low of a sell setup. A close breaking through implies the trend continues rather than reverses.",
        signals: [
          { value: "break_resistance", label: "Close Breaks Above Resistance", example: "(Close[-1] > tdst_resistance[-1]) and (Close[-2] <= tdst_resistance[-2])" },
          { value: "break_support", label: "Close Breaks Below Support", example: "(Close[-1] < tdst_support[-1]) and (Close[-2] >= tdst_support[-2])" },
          { value: "above_resistance", label: "Close Above Resistance", example: "Close[-1] > tdst_resistance[-1]" },
          { value: "below_support", label: "Close Below Support", example: "Close[-1] < tdst_support[-1]" },
        ],
      },
      {
        key: "td_combo",
        description: "A stricter DeMark countdown: each of the 13 bars must show close ≤ low[2], a lower low, and a lower close (mirror for sell), so it advances only on clean momentum bars and confirms exhaustion later than the standard countdown.",
        signals: [
          { value: "buy_combo", label: "Buy Combo Completed (13)", example: "(td_combo[-1] == 13) and (td_combo[-2] != 13)" },
          { value: "sell_combo", label: "Sell Combo Completed (13)", example: "(td_combo[-1] == -13) and (td_combo[-2] != -13)" },
          { value: "buy_combo_reaches", label: "Buy Combo Reaches N", example: "(td_combo[-1] == 12) and (td_combo[-2] != 12)" },
          { value: "sell_combo_reaches", label: "Sell Combo Reaches N", example: "(td_combo[-1] == -12) and (td_combo[-2] != -12)" },
        ],
      },
    ],
  },
];

/** MA types available to the Moving Average category (price vs MA / crossover). */
export const MA_TYPES = [
  "SMA", "EMA", "WMA", "RMA", "HMA", "DEMA", "TEMA", "TRIMA", "KAMA",
  "FRAMA", "LSMA", "T3", "VWMA", "ALMA", "ZLEMA", "VIDYA", "MCGINLEY",
] as const;

/** MA types available to the MA Slope & Curvature indicator. */
export const MA_SLOPE_MA_TYPES = ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "RMA"] as const;

/**
 * MA types that can be computed over a NON-price source (an indicator or a
 * non-Close price column) and still produce a finite value. Recursive/running-
 * sum MA types outside this set (WMA/HMA/TRIMA/ZLEMA/VIDYA/MCGINLEY/FRAMA/KAMA/
 * LSMA/T3) are poisoned by the leading NaN of an indicator's warmup, so the
 * "source vs its own MA" builder restricts the MA-type dropdown to this set and
 * the serializer falls back to EMA for anything else. Verified in
 * expr/nested_indicator_test.go (TestSourceOverMAWorkingTypesFinite).
 */
export const MA_SOURCE_OVER_TYPES = [
  "SMA", "EMA", "DEMA", "TEMA", "RMA", "VWMA", "ALMA",
] as const;

/** A parameter sub-field an input source exposes when it is selected. */
export type MaInputSourceParam = {
  key: string; // ConditionParams key, e.g. "maInputRsiPeriod"
  label: string; // UI label, e.g. "RSI period"
  default: number;
  min?: number;
  max?: number;
};

/**
 * An input source a moving average (or other resolveInput-aware outer wrapper)
 * can be computed over instead of raw price. This is the single source of truth
 * for the dropdown (ConditionBuilder), the inner-expression serializer
 * (types.ts `buildMaInputExpr`), and the /indicators doc page.
 *
 * `build` returns the inner indicator expression given the current params.
 * A source with no `build` (Close/Open/High/Low) is a plain price column,
 * handled by the default `input=` path (empty inner expression).
 */
export type MaInputSource = {
  value: string;
  label: string;
  /**
   * The source series reference: a price/volume column name (e.g. "High",
   * "Volume") or an indicator call (e.g. "rsi(14)"). Used BOTH as the moving
   * average's `input=` argument AND as the left-hand operand of the comparison,
   * so the signal reads "source vs its own MA" (e.g.
   * `rsi(14)[-1] > sma(period=20, input=rsi(14))[-1]`).
   */
  ref: (p: Record<string, number | undefined>) => string;
  params?: MaInputSourceParam[];
  /**
   * True when the source series has NO leading-NaN warmup (price/volume columns,
   * OBV). Outer wrappers that are not NaN-hardened (e.g. RSI, which uses
   * talib.Rsi) can only be computed over warmup-free sources; indicator sources
   * with warmup would poison them.
   */
  warmupFree?: boolean;
};

const MACD_INPUT_PARAMS: MaInputSourceParam[] = [
  { key: "maInputMacdFast", label: "MACD fast", default: 12, min: 1, max: 100 },
  { key: "maInputMacdSlow", label: "MACD slow", default: 26, min: 1, max: 200 },
  { key: "maInputMacdSignal", label: "MACD signal", default: 9, min: 1, max: 100 },
];

const macdArgs = (p: Record<string, number | undefined>) =>
  `fast=${p.maInputMacdFast ?? 12}, slow=${p.maInputMacdSlow ?? 26}, signal=${p.maInputMacdSignal ?? 9}`;

/** A plain price/volume column source (its own name is the reference). */
const col = (name: string, label?: string): MaInputSource => ({
  value: name,
  label: label ?? name,
  ref: () => name,
  warmupFree: true,
});

/** Sources a Moving Average can be computed over instead of price. */
export const MA_INPUT_SOURCES: MaInputSource[] = [
  col("Close"),
  col("Open"),
  col("High"),
  col("Low"),
  col("Volume"),
  // OBV is a cumulative series with no warmup NaN, so it is warmup-free and can
  // be an inner source even for non-NaN-hardened outer wrappers (e.g. RSI-of-OBV).
  { value: "OBV", label: "OBV", warmupFree: true, ref: () => "obv()" },
  {
    value: "RSI",
    label: "RSI",
    params: [{ key: "maInputRsiPeriod", label: "RSI period", default: 14, min: 2, max: 100 }],
    ref: (p) => `rsi(${p.maInputRsiPeriod ?? 14})`,
  },
  {
    value: "EWO",
    label: "EWO",
    params: [
      { key: "maInputEwoSma1", label: "EWO fast SMA", default: 5, min: 1, max: 100 },
      { key: "maInputEwoSma2", label: "EWO slow SMA", default: 35, min: 1, max: 200 },
    ],
    ref: (p) => `ewo(sma1_length=${p.maInputEwoSma1 ?? 5}, sma2_length=${p.maInputEwoSma2 ?? 35})`,
  },
  {
    value: "CCI",
    label: "CCI",
    params: [{ key: "maInputCciPeriod", label: "CCI period", default: 20, min: 2, max: 100 }],
    ref: (p) => `cci(${p.maInputCciPeriod ?? 20})`,
  },
  {
    value: "WILLR",
    label: "Williams %R",
    params: [{ key: "maInputWillrPeriod", label: "Williams %R period", default: 14, min: 2, max: 100 }],
    ref: (p) => `willr(${p.maInputWillrPeriod ?? 14})`,
  },
  {
    value: "ROC",
    label: "ROC",
    params: [{ key: "maInputRocPeriod", label: "ROC period", default: 10, min: 1, max: 200 }],
    ref: (p) => `roc(${p.maInputRocPeriod ?? 10})`,
  },
  {
    value: "ATR",
    label: "ATR",
    params: [{ key: "maInputAtrPeriod", label: "ATR period", default: 14, min: 1, max: 100 }],
    ref: (p) => `atr(${p.maInputAtrPeriod ?? 14})`,
  },
  {
    value: "STOCH_K",
    label: "Stochastic %K",
    params: [{ key: "maInputStochK", label: "Stoch %K length", default: 14, min: 1, max: 100 }],
    ref: (p) => `stoch_k(${p.maInputStochK ?? 14}, 3, 3)`,
  },
  {
    value: "MACD_Line",
    label: "MACD (Line)",
    params: MACD_INPUT_PARAMS,
    ref: (p) => `macd_line(${macdArgs(p)})`,
  },
  {
    value: "MACD_Signal",
    label: "MACD (Signal)",
    params: MACD_INPUT_PARAMS,
    ref: (p) => `macd_signal(${macdArgs(p)})`,
  },
  {
    value: "MACD_Histogram",
    label: "MACD (Histogram)",
    params: MACD_INPUT_PARAMS,
    ref: (p) => `macd_histogram(${macdArgs(p)})`,
  },
];

/**
 * Any condition can be wrapped in a rolling z-score by enabling "Use z-score"
 * on the condition (default lookback 20). It rewrites e.g. `rsi(14)[-1] < 30`
 * into `zscore(rsi(14), lookback=20)[-1] < 30`, standardizing each indicator /
 * column operand while leaving numeric thresholds as z-scores. Compound and
 * crossover expressions are transformed operand-by-operand.
 */
export const ZSCORE_NOTE =
  "Any condition can be wrapped in a rolling z-score (default lookback 20), e.g. rsi(14)[-1] < 30 becomes zscore(rsi(14), lookback=20)[-1] < 30. Each indicator/column operand is standardized; numeric thresholds are read as z-scores. Compound and crossover conditions are transformed operand-by-operand.";

// ─── Derived catalog ─────────────────────────────────────────────────────────
//
// Generate the displayed library from ALL_CONDITIONS (the builder's single
// source of truth) merged with the curated metadata above. Every signal the
// builder offers appears here — the catalog can no longer drift or silently omit
// a condition. Signals with no curated example render without one.

function buildDerivedLibrary(): IndicatorGroup[] {
  // Group placement and names come from the indicator list (the same ones the
  // builder's "Indicator type" dropdown and Charts' panel show); the `group`
  // strings on CURATED_LIBRARY only organise this file for authoring.
  const curatedEntry = new Map<string, CuratedEntry>();
  for (const g of CURATED_LIBRARY) {
    for (const e of g.indicators) curatedEntry.set(e.key, e);
  }
  const groupOrder: string[] = [...INDICATOR_GROUP_ORDER];
  const curatedExample = new Map<string, string>(); // `${key}::${value}` -> example
  for (const e of curatedEntry.values()) {
    for (const s of e.signals) curatedExample.set(`${e.key}::${s.value}`, s.example);
  }

  // Group the authoritative signal list by category, in first-seen order.
  const catOrder: string[] = [];
  const byCat = new Map<string, SearchableEntry[]>();
  for (const c of ALL_CONDITIONS) {
    if (!byCat.has(c.category)) {
      byCat.set(c.category, []);
      catOrder.push(c.category);
    }
    byCat.get(c.category)!.push(c);
  }

  const entriesByGroup = new Map<string, IndicatorEntry[]>();
  const pushEntry = (group: string, entry: IndicatorEntry) => {
    if (!entriesByGroup.has(group)) entriesByGroup.set(group, []);
    entriesByGroup.get(group)!.push(entry);
  };

  for (const cat of catOrder) {
    const conds = byCat.get(cat)!;
    const curated = curatedEntry.get(cat);
    pushEntry(categoryGroup(cat), {
      key: cat,
      name: categoryName(cat),
      description: curated?.description ?? "",
      signals: conds.map((c) => ({
        value: c.type,
        label: c.label,
        example: curatedExample.get(`${cat}::${c.type}`) ?? "",
      })),
    });
  }

  // Defensive: never drop a curated entry whose key isn't a builder category.
  for (const [key, e] of curatedEntry) {
    if (!byCat.has(key)) pushEntry(categoryGroup(key), { ...e, name: categoryName(key) });
  }

  const order = [...groupOrder];
  if (!order.includes(OTHER_GROUP)) order.push(OTHER_GROUP);
  const out: IndicatorGroup[] = [];
  for (const g of order) {
    const inds = entriesByGroup.get(g);
    if (inds && inds.length) {
      // Alphabetical within a group, matching the builder's dropdown.
      inds.sort((a, b) => a.name.localeCompare(b.name));
      out.push({ group: g, indicators: inds });
    }
  }
  return out;
}

export const INDICATOR_LIBRARY: IndicatorGroup[] = buildDerivedLibrary();

/** Total distinct indicators in the library (for the page header). */
export const INDICATOR_COUNT = INDICATOR_LIBRARY.reduce(
  (n, g) => n + g.indicators.length,
  0
);
