// Ported from stockalert/apps/ui/web/app/alerts/add/_components/conditionCatalog.ts (the Next UI, deleted in P8 Step 5).
/**
 * Authoritative catalog of alert conditions — the single source shared by the
 * Add-Alert / Scanner condition builder AND the /indicators reference page.
 *
 * `ALL_CONDITIONS` is the flat (category, type, label) list the builder renders;
 * the indicator library derives its grouped display from this same list, so the
 * two can never drift. Add or rename a condition here and both update.
 */
import type { ConditionCategory } from "@/stock-alerts/app/alerts/add/_components/types";
import {
  INDICATOR_GROUP_ORDER,
  OTHER_GROUP,
  categoryGroup,
  categoryName,
  groupRank,
  type IndicatorGroupName,
} from "@/stock-alerts/app/alerts/add/_components/conditionGroups";

export interface SearchableEntry {
  category: ConditionCategory;
  type: string;
  label: string;
  /** The category's name in the indicator list (conditionGroups.categoryName), the same on Charts. */
  categoryLabel: string;
}

// Each condition the builder offers. Its category's name and group come from the indicator list (step 9, F1).
const CONDITION_ROWS: Omit<SearchableEntry, "categoryLabel">[] = [
  // Price
  { category: "price", type: "price_above",  label: "Price Above" },
  { category: "price", type: "price_below",  label: "Price Below" },
  { category: "price", type: "price_equals", label: "Price Equals" },
  { category: "price", type: "price_between", label: "Price Between" },
  { category: "price", type: "approaching_from_below", label: "Approaching price level from below" },
  { category: "price", type: "approaching_from_above", label: "Approaching price level from above" },
  // Moving Average
  { category: "moving_average", type: "price_above_ma",       label: "Price Above MA" },
  { category: "moving_average", type: "price_below_ma",       label: "Price Below MA" },
  { category: "moving_average", type: "price_cross_above_ma", label: "Price Cross Above MA" },
  { category: "moving_average", type: "price_cross_below_ma", label: "Price Cross Below MA" },
  { category: "moving_average", type: "price_near_ma",        label: "Price Near MA (±%)" },
  { category: "moving_average", type: "price_pct_from_ma",    label: "Price % From MA (below is negative)" },
  { category: "moving_average", type: "ma_crossover",         label: "MA Crossover" },
  { category: "moving_average", type: "converging_up",        label: "Price approaching MA from below" },
  { category: "moving_average", type: "converging_down",      label: "Price approaching MA from above" },
  { category: "moving_average", type: "converging_any",       label: "Price approaching MA (either side)" },
  // RSI
  { category: "rsi", type: "rsi_oversold",  label: "RSI Oversold" },
  { category: "rsi", type: "rsi_overbought",label: "RSI Overbought" },
  { category: "rsi", type: "rsi_level",     label: "RSI Level" },
  // MACD
  { category: "macd", type: "macd_bullish_crossover",  label: "MACD Bullish Crossover" },
  { category: "macd", type: "macd_bearish_crossover",  label: "MACD Bearish Crossover" },
  { category: "macd", type: "macd_histogram_positive", label: "MACD Histogram Positive" },
  { category: "macd", type: "converging_up",   label: "Bullish cross expected (line converging up)" },
  { category: "macd", type: "converging_down", label: "Bearish cross expected (line converging down)" },
  // Bollinger
  { category: "bollinger", type: "price_above_upper_band", label: "Price Above Upper Band" },
  { category: "bollinger", type: "price_below_lower_band", label: "Price Below Lower Band" },
  // Volume
  { category: "volume", type: "volume_above_average", label: "Volume Above Average" },
  { category: "volume", type: "volume_spike",         label: "Volume Spike" },
  // MA Slope + Curvature
  { category: "ma_slope_curve", type: "slope_positive",  label: "Slope Positive" },
  { category: "ma_slope_curve", type: "slope_negative",  label: "Slope Negative" },
  { category: "ma_slope_curve", type: "slope_level",     label: "Slope Level" },
  { category: "ma_slope_curve", type: "slope_turn_up",   label: "Slope Turn Up" },
  { category: "ma_slope_curve", type: "slope_turn_down", label: "Slope Turn Down" },
  { category: "ma_slope_curve", type: "curve_positive",  label: "Curvature Positive" },
  { category: "ma_slope_curve", type: "curve_negative",  label: "Curvature Negative" },
  { category: "ma_slope_curve", type: "bend_up",         label: "Curvature Bend Up" },
  { category: "ma_slope_curve", type: "bend_down",       label: "Curvature Bend Down" },
  // Donchian
  { category: "donchian", type: "donchian_price_vs_upper",       label: "Price Above Upper Band" },
  { category: "donchian", type: "donchian_price_vs_lower",       label: "Price Below Lower Band" },
  { category: "donchian", type: "donchian_price_vs_basis",       label: "Price Above Basis" },
  { category: "donchian", type: "donchian_breakout_upper",       label: "Upper Band Breakout" },
  { category: "donchian", type: "donchian_breakout_lower",       label: "Lower Band Breakout" },
  { category: "donchian", type: "donchian_basis_cross_up",       label: "Basis Cross Up" },
  { category: "donchian", type: "donchian_basis_cross_down",     label: "Basis Cross Down" },
  { category: "donchian", type: "donchian_position_above",       label: "Near Upper Band (>0.8)" },
  { category: "donchian", type: "donchian_position_below",       label: "Near Lower Band (<0.2)" },
  { category: "donchian", type: "donchian_position_near_middle", label: "Near Middle (0.4–0.6)" },
  { category: "donchian", type: "donchian_width_expanding",      label: "Width Expanding" },
  { category: "donchian", type: "donchian_width_contracting",    label: "Width Contracting" },
  // Pivot S/R
  { category: "pivot_sr", type: "pivot_sr_any_signal",             label: "Any Signal" },
  { category: "pivot_sr", type: "pivot_sr_near_support",           label: "Near Support" },
  { category: "pivot_sr", type: "pivot_sr_near_resistance",        label: "Near Resistance" },
  { category: "pivot_sr", type: "pivot_sr_near_any",               label: "Near Any Level" },
  { category: "pivot_sr", type: "pivot_sr_crossover_bullish",      label: "Bullish Crossover" },
  { category: "pivot_sr", type: "pivot_sr_crossover_bearish",      label: "Bearish Crossover" },
  { category: "pivot_sr", type: "pivot_sr_any_crossover",          label: "Any Crossover" },
  { category: "pivot_sr", type: "pivot_sr_broke_strong_resistance",label: "Broke Strong Resistance" },
  { category: "pivot_sr", type: "pivot_sr_broke_strong_support",   label: "Broke Strong Support" },
  // Ichimoku
  { category: "ichimoku", type: "ichimoku_price_above_cloud",          label: "Price Above Cloud" },
  { category: "ichimoku", type: "ichimoku_price_below_cloud",          label: "Price Below Cloud" },
  { category: "ichimoku", type: "ichimoku_price_in_cloud",             label: "Price In Cloud" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_above",  label: "Entered Cloud (from Above)" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_below",  label: "Entered Cloud (from Below)" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_any",    label: "Entered Cloud (Any)" },
  { category: "ichimoku", type: "ichimoku_price_crossed_above_cloud",  label: "Crossed Above Cloud" },
  { category: "ichimoku", type: "ichimoku_price_crossed_below_cloud",  label: "Crossed Below Cloud" },
  { category: "ichimoku", type: "ichimoku_tk_cross_bull",              label: "TK Cross Bullish" },
  { category: "ichimoku", type: "ichimoku_tk_cross_bear",              label: "TK Cross Bearish" },
  { category: "ichimoku", type: "ichimoku_price_cross_above_conversion",label: "Price Crosses Above Conversion" },
  { category: "ichimoku", type: "ichimoku_price_cross_below_conversion",label: "Price Crosses Below Conversion" },
  { category: "ichimoku", type: "ichimoku_price_cross_above_base",     label: "Price Crosses Above Base" },
  { category: "ichimoku", type: "ichimoku_price_cross_below_base",     label: "Price Crosses Below Base" },
  { category: "ichimoku", type: "ichimoku_cloud_bullish",              label: "Cloud Bullish (Green)" },
  { category: "ichimoku", type: "ichimoku_cloud_bearish",              label: "Cloud Bearish (Red)" },
  { category: "ichimoku", type: "ichimoku_cloud_turned_bullish",       label: "Cloud Turned Bullish" },
  { category: "ichimoku", type: "ichimoku_cloud_turned_bearish",       label: "Cloud Turned Bearish" },
  { category: "ichimoku", type: "ichimoku_price_above_conversion",     label: "Price Above Conversion Line" },
  { category: "ichimoku", type: "ichimoku_price_below_conversion",     label: "Price Below Conversion Line" },
  { category: "ichimoku", type: "ichimoku_price_above_base",           label: "Price Above Base Line" },
  { category: "ichimoku", type: "ichimoku_price_below_base",           label: "Price Below Base Line" },
  { category: "ichimoku", type: "ichimoku_conversion_above_base",      label: "Conversion Above Base" },
  { category: "ichimoku", type: "ichimoku_conversion_below_base",      label: "Conversion Below Base" },
  { category: "ichimoku", type: "ichimoku_lagging_above_price",        label: "Lagging Span Above Price" },
  { category: "ichimoku", type: "ichimoku_lagging_below_price",        label: "Lagging Span Below Price" },
  { category: "ichimoku", type: "ichimoku_lagging_crossed_above",      label: "Lagging Span Crossed Above" },
  { category: "ichimoku", type: "ichimoku_lagging_crossed_below",      label: "Lagging Span Crossed Below" },
  { category: "ichimoku", type: "tk_cross_up_expected",      label: "Bullish TK cross expected (Tenkan converging up on Kijun)" },
  { category: "ichimoku", type: "tk_cross_down_expected",    label: "Bearish TK cross expected (Tenkan converging down on Kijun)" },
  { category: "ichimoku", type: "approaching_kijun_from_below", label: "Price approaching Kijun from below" },
  { category: "ichimoku", type: "approaching_kijun_from_above", label: "Price approaching Kijun from above" },
  // Trend Magic
  { category: "trend_magic", type: "tm_bullish",     label: "Bullish (CCI >= 0)" },
  { category: "trend_magic", type: "tm_bearish",     label: "Bearish (CCI < 0)" },
  { category: "trend_magic", type: "tm_price_above", label: "Price Above Trend Magic" },
  { category: "trend_magic", type: "tm_price_below", label: "Price Below Trend Magic" },
  { category: "trend_magic", type: "tm_price_crossed",label: "Price Crossed Trend Magic" },
  { category: "trend_magic", type: "tm_buy_signal",  label: "Buy Signal (Low crosses above)" },
  { category: "trend_magic", type: "tm_sell_signal", label: "Sell Signal (High crosses below)" },
  { category: "trend_magic", type: "tm_any_cross",   label: "Any Cross" },
  // SuperTrend
  { category: "supertrend", type: "st_uptrend",           label: "Uptrend" },
  { category: "supertrend", type: "st_downtrend",         label: "Downtrend" },
  { category: "supertrend", type: "st_price_above",       label: "Price Above SuperTrend" },
  { category: "supertrend", type: "st_price_below",       label: "Price Below SuperTrend" },
  { category: "supertrend", type: "st_changed_uptrend",   label: "Changed to Uptrend" },
  { category: "supertrend", type: "st_changed_downtrend", label: "Changed to Downtrend" },
  { category: "supertrend", type: "st_any_change",        label: "Any Trend Change" },
  { category: "supertrend", type: "flip_up_expected",     label: "Price close to the line from below (flip up possible)" },
  { category: "supertrend", type: "flip_down_expected",   label: "Price close to the line from above (flip down possible)" },
  // SAR
  { category: "sar", type: "sar_price_above", label: "Price Above SAR" },
  { category: "sar", type: "sar_price_below", label: "Price Below SAR" },
  { category: "sar", type: "sar_cross_above", label: "Price Crossed Above SAR" },
  { category: "sar", type: "sar_cross_below", label: "Price Crossed Below SAR" },
  { category: "sar", type: "flip_up_expected",   label: "Price close to SAR from below (flip up possible)" },
  { category: "sar", type: "flip_down_expected", label: "Price close to SAR from above (flip down possible)" },
  // OBV MACD
  { category: "obv_macd", type: "obv_macd_positive",       label: "OBV MACD > 0" },
  { category: "obv_macd", type: "obv_macd_negative",       label: "OBV MACD < 0" },
  { category: "obv_macd", type: "obv_macd_signal_bullish", label: "Signal Bullish" },
  { category: "obv_macd", type: "obv_macd_signal_bearish", label: "Signal Bearish" },
  // HARSI
  { category: "harsi", type: "harsi_bullish",  label: "HARSI > 0 (Bullish)" },
  { category: "harsi", type: "harsi_bearish",  label: "HARSI < 0 (Bearish)" },
  { category: "harsi", type: "harsi_flip_buy", label: "Red to Green (Buy flip)" },
  { category: "harsi", type: "harsi_flip_sell",label: "Green to Red (Sell flip)" },
  { category: "harsi", type: "harsi_flip_any", label: "Any Flip" },
  { category: "harsi", type: "harsi_ma_compare", label: "MA of HARSI (level)" },
  { category: "harsi", type: "harsi_above_ma",   label: "HARSI Above its MA" },
  { category: "harsi", type: "harsi_below_ma",   label: "HARSI Below its MA" },
  { category: "harsi", type: "harsi_rsi_level",  label: "HARSI RSI (level/band)" },
  // HARSI as viz's Charts draws it (RSI of the Heikin-Ashi close, ±80 scale)
  { category: "harsi_charts", type: "harsi_charts_level",     label: "HARSI RSI line (level/band)" },
  { category: "harsi_charts", type: "harsi_charts_green",     label: "Candle is Green" },
  { category: "harsi_charts", type: "harsi_charts_red",       label: "Candle is Red" },
  { category: "harsi_charts", type: "harsi_charts_flip_buy",  label: "Red to Green (Buy flip)" },
  { category: "harsi_charts", type: "harsi_charts_flip_sell", label: "Green to Red (Sell flip)" },
  { category: "harsi_charts", type: "harsi_charts_flip_any",  label: "Any Flip" },
  // MA Z-Score
  { category: "ma_zscore", type: "ma_zscore_compare", label: "Z-Score vs Threshold" },
  // EWO
  { category: "ewo", type: "ewo_above_zero",      label: "EWO Above Zero" },
  { category: "ewo", type: "ewo_below_zero",      label: "EWO Below Zero" },
  { category: "ewo", type: "ewo_cross_above_zero",label: "EWO Crossover Above Zero" },
  { category: "ewo", type: "ewo_cross_below_zero",label: "EWO Crossover Below Zero" },
  { category: "ewo", type: "ewo_compare",         label: "EWO Custom Comparison" },
  // ROC
  { category: "roc", type: "roc_above_zero",      label: "ROC Above Zero" },
  { category: "roc", type: "roc_below_zero",      label: "ROC Below Zero" },
  { category: "roc", type: "roc_cross_above_zero",label: "ROC Crossover Above Zero" },
  { category: "roc", type: "roc_cross_below_zero",label: "ROC Crossover Below Zero" },
  { category: "roc", type: "roc_compare",         label: "ROC Custom Comparison" },
  // Williams %R
  { category: "willr", type: "willr_oversold",  label: "Williams %R Oversold" },
  { category: "willr", type: "willr_overbought",label: "Williams %R Overbought" },
  // CCI
  { category: "cci", type: "cci_compare", label: "CCI vs Level" },
  // ATR
  { category: "atr", type: "atr_compare", label: "ATR vs Value" },
  // Slow Stochastic
  { category: "slow_stoch", type: "slow_stoch_k_oversold",             label: "%K Oversold (< 20)" },
  { category: "slow_stoch", type: "slow_stoch_k_overbought",           label: "%K Overbought (> 80)" },
  { category: "slow_stoch", type: "slow_stoch_k_compare",              label: "%K Custom Comparison" },
  { category: "slow_stoch", type: "slow_stoch_d_oversold",             label: "%D Oversold (< 20)" },
  { category: "slow_stoch", type: "slow_stoch_d_overbought",           label: "%D Overbought (> 80)" },
  { category: "slow_stoch", type: "slow_stoch_d_compare",              label: "%D Custom Comparison" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_d",        label: "%K Crosses Above %D (Bullish)" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_d",        label: "%K Crosses Below %D (Bearish)" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_oversold", label: "%K Crosses Above Oversold" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_oversold", label: "%K Crosses Below Oversold" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_overbought",label: "%K Crosses Above Overbought" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_overbought",label: "%K Crosses Below Overbought" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_above_oversold", label: "%D Crosses Above Oversold" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_below_oversold", label: "%D Crosses Below Oversold" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_above_overbought",label: "%D Crosses Above Overbought" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_below_overbought",label: "%D Crosses Below Overbought" },
  // Kalman ROC Stoch
  { category: "kalman_roc_stoch", type: "krs_uptrend",     label: "KRS Uptrend" },
  { category: "kalman_roc_stoch", type: "krs_downtrend",   label: "KRS Downtrend" },
  { category: "kalman_roc_stoch", type: "krs_cross_bullish",label: "KRS Bullish Crossover" },
  { category: "kalman_roc_stoch", type: "krs_cross_bearish",label: "KRS Bearish Crossunder" },
  { category: "kalman_roc_stoch", type: "krs_cross_any",   label: "KRS Any Cross" },
  { category: "kalman_roc_stoch", type: "krs_above_60",    label: "KRS Above 60 (Overbought)" },
  { category: "kalman_roc_stoch", type: "krs_below_10",    label: "KRS Below 10 (Oversold)" },
  { category: "kalman_roc_stoch", type: "krs_above_50",    label: "KRS Above 50" },
  { category: "kalman_roc_stoch", type: "krs_below_50",    label: "KRS Below 50" },
  { category: "kalman_roc_stoch", type: "krs_between_10_60",label: "KRS Between 10 and 60" },
  // Auto Trendline
  { category: "auto_trendline", type: "break_resistance",   label: "Close breaks above resistance" },
  { category: "auto_trendline", type: "break_support",      label: "Close breaks below support" },
  { category: "auto_trendline", type: "cross_resistance",   label: "Close crosses resistance (either way)" },
  { category: "auto_trendline", type: "cross_support",      label: "Close crosses support (either way)" },
  { category: "auto_trendline", type: "cross_any",          label: "Close crosses either trendline" },
  { category: "auto_trendline", type: "above_resistance",   label: "Price above resistance line" },
  { category: "auto_trendline", type: "below_support",      label: "Price below support line" },
  { category: "auto_trendline", type: "resistance_changed", label: "Resistance line changed" },
  { category: "auto_trendline", type: "support_changed",    label: "Support line changed" },
  { category: "auto_trendline", type: "new_trendline",      label: "Any trendline changed" },
  // MACD Support & Resistance
  { category: "macd_sr", type: "break_support", label: "Price breaks below a support level" },
  { category: "macd_sr", type: "break_resistance", label: "Price breaks above a resistance level" },
  { category: "macd_sr", type: "new_support", label: "New support level (MACD bullish cross)" },
  { category: "macd_sr", type: "new_resistance", label: "New resistance level (MACD bearish cross)" },
  { category: "macd_sr", type: "new_level", label: "New level, either direction (any MACD cross)" },
  { category: "macd_sr", type: "near_support", label: "Close within % of nearest support" },
  { category: "macd_sr", type: "near_resistance", label: "Close within % of nearest resistance" },
  { category: "macd_sr", type: "has_support", label: "At least N live support levels" },
  { category: "macd_sr", type: "has_resistance", label: "At least N live resistance levels" },
  { category: "macd_sr", type: "flip_to_blue_expected", label: "Flip to blue expected (orange→blue within N bars)" },
  { category: "macd_sr", type: "flip_to_orange_expected", label: "Flip to orange expected (blue→orange within N bars)" },
  { category: "macd_sr", type: "approaching_support", label: "Price approaching nearest support" },
  { category: "macd_sr", type: "approaching_resistance", label: "Price approaching nearest resistance" },
  // Kalman MA
  { category: "kalman", type: "price_above_kalman",       label: "Price Above Kalman" },
  { category: "kalman", type: "price_below_kalman",       label: "Price Below Kalman" },
  { category: "kalman", type: "price_cross_above_kalman", label: "Price Cross Above Kalman" },
  { category: "kalman", type: "price_cross_below_kalman", label: "Price Cross Below Kalman" },
  // VWAP
  { category: "vwap", type: "price_above_vwap",       label: "Price Above VWAP" },
  { category: "vwap", type: "price_below_vwap",       label: "Price Below VWAP" },
  { category: "vwap", type: "price_cross_above_vwap", label: "Price Cross Above VWAP" },
  { category: "vwap", type: "price_cross_below_vwap", label: "Price Cross Below VWAP" },
  // Keltner Channel
  { category: "keltner", type: "price_above_upper", label: "Price Above Upper Band" },
  { category: "keltner", type: "price_below_lower", label: "Price Below Lower Band" },
  { category: "keltner", type: "breakout_upper",    label: "Upper Band Breakout" },
  { category: "keltner", type: "breakout_lower",    label: "Lower Band Breakout" },
  { category: "keltner", type: "inside_channel",    label: "Inside Channel" },
  // TRIX
  { category: "trix", type: "above_zero",       label: "TRIX Above Zero" },
  { category: "trix", type: "below_zero",       label: "TRIX Below Zero" },
  { category: "trix", type: "cross_above_zero", label: "TRIX Cross Above Zero" },
  { category: "trix", type: "cross_below_zero", label: "TRIX Cross Below Zero" },
  { category: "trix", type: "trix_level",       label: "TRIX vs Level" },
  // PPO
  { category: "ppo", type: "above_zero",       label: "PPO Above Zero" },
  { category: "ppo", type: "below_zero",       label: "PPO Below Zero" },
  { category: "ppo", type: "cross_above_zero", label: "PPO Cross Above Zero" },
  { category: "ppo", type: "cross_below_zero", label: "PPO Cross Below Zero" },
  { category: "ppo", type: "ppo_level",        label: "PPO vs Level" },
  // Ultimate Oscillator
  { category: "ult_osc", type: "overbought", label: "Overbought (> 70)" },
  { category: "ult_osc", type: "oversold",   label: "Oversold (< 30)" },
  { category: "ult_osc", type: "ult_level",  label: "Ult Osc vs Level" },
  // Chaikin Money Flow
  { category: "cmf", type: "positive_flow",    label: "Positive Flow (> 0)" },
  { category: "cmf", type: "negative_flow",    label: "Negative Flow (< 0)" },
  { category: "cmf", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "cmf", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "cmf", type: "cmf_level",        label: "CMF vs Level" },
  // Chaikin Oscillator
  { category: "chaikin_osc", type: "above_zero",       label: "Above Zero" },
  { category: "chaikin_osc", type: "below_zero",       label: "Below Zero" },
  { category: "chaikin_osc", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "chaikin_osc", type: "cross_below_zero", label: "Cross Below Zero" },
  // Vortex
  { category: "vortex", type: "bullish_cross",    label: "Bullish Cross (VI+ over VI−)" },
  { category: "vortex", type: "bearish_cross",    label: "Bearish Cross (VI+ under VI−)" },
  { category: "vortex", type: "plus_above_minus", label: "VI+ Above VI−" },
  { category: "vortex", type: "minus_above_plus", label: "VI− Above VI+" },
  // Choppiness Index
  { category: "choppiness", type: "trending",   label: "Trending (< 38.2)" },
  { category: "choppiness", type: "choppy",     label: "Choppy (> 61.8)" },
  { category: "choppiness", type: "chop_level", label: "Choppiness vs Level" },
  // Fisher Transform
  { category: "fisher", type: "above_zero",          label: "Above Zero" },
  { category: "fisher", type: "below_zero",          label: "Below Zero" },
  { category: "fisher", type: "cross_above_zero",    label: "Cross Above Zero" },
  { category: "fisher", type: "cross_below_zero",    label: "Cross Below Zero" },
  { category: "fisher", type: "cross_above_trigger", label: "Cross Above Trigger" },
  { category: "fisher", type: "cross_below_trigger", label: "Cross Below Trigger" },
  { category: "fisher", type: "fisher_level",        label: "Fisher vs Level" },
  { category: "fisher", type: "cross_above_trigger_expected", label: "Close to crossing above trigger" },
  { category: "fisher", type: "cross_below_trigger_expected", label: "Close to crossing below trigger" },
  // Connors RSI
  { category: "connors_rsi", type: "overbought",    label: "Overbought (> 90)" },
  { category: "connors_rsi", type: "oversold",      label: "Oversold (< 10)" },
  { category: "connors_rsi", type: "connors_level", label: "Connors RSI vs Level" },
  // ADX / Directional Movement
  { category: "adx", type: "strong_trend",     label: "Strong Trend (ADX > 25)" },
  { category: "adx", type: "weak_trend",       label: "Weak Trend (ADX < 20)" },
  { category: "adx", type: "adx_level",        label: "ADX vs Level" },
  { category: "adx", type: "di_bullish_cross", label: "+DI Crosses Above −DI" },
  { category: "adx", type: "di_bearish_cross", label: "+DI Crosses Below −DI" },
  { category: "adx", type: "plus_above_minus", label: "+DI Above −DI" },
  // Stochastic (%K / %D)
  { category: "stochastic", type: "overbought",      label: "Overbought (%K > 80)" },
  { category: "stochastic", type: "oversold",        label: "Oversold (%K < 20)" },
  { category: "stochastic", type: "k_cross_above_d", label: "%K Crosses Above %D" },
  { category: "stochastic", type: "k_cross_below_d", label: "%K Crosses Below %D" },
  { category: "stochastic", type: "k_level",         label: "%K vs Level" },
  // Money Flow Index
  { category: "mfi", type: "overbought",        label: "Overbought (> 80)" },
  { category: "mfi", type: "oversold",          label: "Oversold (< 20)" },
  { category: "mfi", type: "mfi_level",         label: "MFI vs Level" },
  { category: "mfi", type: "cross_above_level", label: "Crosses Above Level" },
  { category: "mfi", type: "cross_below_level", label: "Crosses Below Level" },
  // Chande Momentum Oscillator
  { category: "cmo", type: "overbought",       label: "Overbought (> 50)" },
  { category: "cmo", type: "oversold",         label: "Oversold (< −50)" },
  { category: "cmo", type: "above_zero",       label: "Above Zero" },
  { category: "cmo", type: "below_zero",       label: "Below Zero" },
  { category: "cmo", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "cmo", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "cmo", type: "cmo_level",        label: "CMO vs Level" },
  // Momentum
  { category: "momentum", type: "above_zero",       label: "Above Zero" },
  { category: "momentum", type: "below_zero",       label: "Below Zero" },
  { category: "momentum", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "momentum", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "momentum", type: "mom_level",        label: "Momentum vs Level" },
  // Aroon Oscillator
  { category: "aroon", type: "above_zero",       label: "Oscillator Above Zero" },
  { category: "aroon", type: "below_zero",       label: "Oscillator Below Zero" },
  { category: "aroon", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "aroon", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "aroon", type: "strong_up",        label: "Strong Up (> 50)" },
  { category: "aroon", type: "strong_down",      label: "Strong Down (< −50)" },
  { category: "aroon", type: "aroon_level",      label: "Oscillator vs Level" },
  // Z-Score (standalone: rolling z-score of a chosen source vs a level)
  { category: "zscore", type: "zscore_compare",     label: "Z-Score vs Level" },
  { category: "zscore", type: "zscore_cross_above", label: "Z-Score Cross Above" },
  { category: "zscore", type: "zscore_cross_below", label: "Z-Score Cross Below" },
  // Percent Rank (where the current value sits vs its own history, 0–100)
  { category: "percent_rank", type: "pr_overbought",        label: "Overbought (> 80)" },
  { category: "percent_rank", type: "pr_oversold",          label: "Oversold (< 20)" },
  { category: "percent_rank", type: "pr_level",             label: "Percent Rank vs Level" },
  { category: "percent_rank", type: "pr_cross_above_level", label: "Crosses Above Level" },
  { category: "percent_rank", type: "pr_cross_below_level", label: "Crosses Below Level" },
  // Percentile Bands (value marking the Nth percentile of the window, source units)
  { category: "percentile", type: "pctl_price_above_upper",       label: "Source Above Upper Band" },
  { category: "percentile", type: "pctl_price_below_lower",       label: "Source Below Lower Band" },
  { category: "percentile", type: "pctl_price_cross_above_upper", label: "Source Crosses Above Upper Band" },
  { category: "percentile", type: "pctl_price_cross_below_lower", label: "Source Crosses Below Lower Band" },
  // Rolling Median (robust location: source vs its own median)
  { category: "rolling_median", type: "rmed_above",       label: "Source Above Median" },
  { category: "rolling_median", type: "rmed_below",       label: "Source Below Median" },
  { category: "rolling_median", type: "rmed_cross_above", label: "Source Crosses Above Median" },
  { category: "rolling_median", type: "rmed_cross_below", label: "Source Crosses Below Median" },
  // MAD (median absolute deviation — robust dispersion)
  { category: "mad", type: "mad_compare", label: "MAD vs Level" },
  // Robust Z-Score ((x − median) / 1.4826·MAD)
  { category: "robust_zscore", type: "rz_compare",     label: "Robust Z vs Level" },
  { category: "robust_zscore", type: "rz_cross_above", label: "Robust Z Cross Above" },
  { category: "robust_zscore", type: "rz_cross_below", label: "Robust Z Cross Below" },
  // Skewness (distribution asymmetry)
  { category: "skew", type: "skew_positive", label: "Positive Skew (> 0)" },
  { category: "skew", type: "skew_negative", label: "Negative Skew (< 0)" },
  { category: "skew", type: "skew_level",    label: "Skew vs Level" },
  // Kurtosis (excess: 0 = normal, > 0 = fat tails)
  { category: "kurtosis", type: "kurt_high",  label: "Fat Tails (> 1)" },
  { category: "kurtosis", type: "kurt_low",   label: "Thin Tails (< 0)" },
  { category: "kurtosis", type: "kurt_level", label: "Kurtosis vs Level" },
  // Winsorized Z-Score (z after clipping the window's tails)
  { category: "winsor_zscore", type: "wz_compare",     label: "Winsor Z vs Level" },
  { category: "winsor_zscore", type: "wz_cross_above", label: "Winsor Z Cross Above" },
  { category: "winsor_zscore", type: "wz_cross_below", label: "Winsor Z Cross Below" },
  // Entropy (normalized disorder, 0..1)
  { category: "entropy", type: "ent_high",  label: "High Disorder (> 0.8)" },
  { category: "entropy", type: "ent_low",   label: "Low Disorder (< 0.2)" },
  { category: "entropy", type: "ent_level", label: "Entropy vs Level" },
  // Coppock Curve
  { category: "coppock", type: "above_zero",       label: "Above Zero" },
  { category: "coppock", type: "below_zero",       label: "Below Zero" },
  { category: "coppock", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "coppock", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "coppock", type: "rising",           label: "Turning Up" },
  { category: "coppock", type: "falling",          label: "Turning Down" },
  // Elder Ray (Bull / Bear Power)
  { category: "elder_ray", type: "bull_positive", label: "Bull Power > 0" },
  { category: "elder_ray", type: "bull_negative", label: "Bull Power < 0" },
  { category: "elder_ray", type: "bear_positive", label: "Bear Power > 0" },
  { category: "elder_ray", type: "bear_negative", label: "Bear Power < 0" },
  { category: "elder_ray", type: "bull_rising",   label: "Bull Power Rising" },
  { category: "elder_ray", type: "bear_rising",   label: "Bear Power Rising" },
  { category: "elder_ray", type: "buy_setup",     label: "Buy Setup (Bear<0 rising)" },
  { category: "elder_ray", type: "sell_setup",    label: "Sell Setup (Bull>0 falling)" },
  // Klinger Volume Oscillator
  { category: "klinger", type: "above_zero",       label: "Above Zero" },
  { category: "klinger", type: "below_zero",       label: "Below Zero" },
  { category: "klinger", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "klinger", type: "cross_below_zero", label: "Cross Below Zero" },
  { category: "klinger", type: "signal_bullish",   label: "Cross Above Signal" },
  { category: "klinger", type: "signal_bearish",   label: "Cross Below Signal" },
  // Historical Volatility
  { category: "hist_vol", type: "hv_level",   label: "HV vs Level" },
  { category: "hist_vol", type: "hv_rising",  label: "HV Rising" },
  { category: "hist_vol", type: "hv_falling", label: "HV Falling" },
  // Ported from Charts (indicator-set-parity-plan.md step 8): the same numbers as Charts' indicators of the same name
  { category: "bb_pctb", type: "pctb_below_lower", label: "Below Lower Band (%B < 0)" },
  { category: "bb_pctb", type: "pctb_above_upper", label: "Above Upper Band (%B > 1)" },
  { category: "bb_pctb", type: "pctb_level",       label: "%B vs Level" },
  { category: "bb_width", type: "bbw_level",   label: "Bandwidth vs Level" },
  { category: "bb_width", type: "bbw_rising",  label: "Bandwidth Rising" },
  { category: "bb_width", type: "bbw_falling", label: "Bandwidth Falling" },
  { category: "drawdown", type: "dd_level",   label: "Drawdown vs Level" },
  { category: "drawdown", type: "dd_at_high", label: "At Window High" },
  { category: "eff_ratio", type: "er_trending", label: "Trending (ER > 0.3)" },
  { category: "eff_ratio", type: "er_level",    label: "ER vs Level" },
  { category: "vhf", type: "vhf_trending", label: "Trending (> 0.35)" },
  { category: "vhf", type: "vhf_ranging",  label: "Ranging (< 0.35)" },
  { category: "vhf", type: "vhf_level",    label: "VHF vs Level" },
  { category: "minmax", type: "mm_high",  label: "Near Window High (≥ 80)" },
  { category: "minmax", type: "mm_low",   label: "Near Window Low (≤ 20)" },
  { category: "minmax", type: "mm_level", label: "Position vs Level" },
  { category: "iqr_pos", type: "iqr_above_q3", label: "Above Q3 (> 100)" },
  { category: "iqr_pos", type: "iqr_below_q1", label: "Below Q1 (< 0)" },
  { category: "iqr_pos", type: "iqr_level",    label: "IQR Position vs Level" },
  { category: "rank_roc", type: "rr_rising",  label: "Rank Rising (> 0)" },
  { category: "rank_roc", type: "rr_falling", label: "Rank Falling (< 0)" },
  { category: "rank_roc", type: "rr_level",   label: "Rank Change vs Level" },
  { category: "pctl_disp", type: "pd_level",   label: "Dispersion vs Level" },
  { category: "pctl_disp", type: "pd_rising",  label: "Dispersion Rising" },
  { category: "pctl_disp", type: "pd_falling", label: "Dispersion Falling" },
  { category: "persistence", type: "ps_high",  label: "In Top Band 5+ Bars" },
  { category: "persistence", type: "ps_low",   label: "In Bottom Band 5+ Bars" },
  { category: "persistence", type: "ps_level", label: "Run vs Level" },
  { category: "reg_slope", type: "rsl_up",    label: "Uptrend (Slope > 0)" },
  { category: "reg_slope", type: "rsl_down",  label: "Downtrend (Slope < 0)" },
  { category: "reg_slope", type: "rsl_level", label: "Slope vs Level" },
  { category: "reg_slope", type: "rsl_fit",   label: "Clean Trend (R² ≥ 0.7)" },
  { category: "reg_resid", type: "res_above", label: "Above Trend Line (> 0)" },
  { category: "reg_resid", type: "res_below", label: "Below Trend Line (< 0)" },
  { category: "reg_resid", type: "res_level", label: "Residual vs Level" },
  { category: "hurst", type: "hurst_trending",  label: "Trending (H > 0.5)" },
  { category: "hurst", type: "hurst_reverting", label: "Mean-Reverting (H < 0.5)" },
  { category: "hurst", type: "hurst_level",     label: "Hurst vs Level" },
  { category: "half_life", type: "hlf_fast",  label: "Reverting Fast (< 20 Bars)" },
  { category: "half_life", type: "hlf_level", label: "Half-Life vs Level" },
  { category: "autocorr", type: "ac_reversal", label: "Below the 95% Band (Reversal)" },
  { category: "autocorr", type: "ac_momentum", label: "Above the 95% Band (Momentum)" },
  { category: "autocorr", type: "ac_level",    label: "Autocorrelation vs Level" },
  { category: "trend_template", type: "tt_all",     label: "All 7 Price Criteria Pass" },
  { category: "trend_template", type: "tt_reached", label: "Just Reached All 7" },
  { category: "trend_template", type: "tt_level",   label: "Criteria Passing vs Level" },
  { category: "frac_diff", type: "fd_rising",  label: "Rising (Above N Bars Ago)" },
  { category: "frac_diff", type: "fd_falling", label: "Falling (Below N Bars Ago)" },
  { category: "frac_diff", type: "fd_level",      label: "Fractional Difference vs Level" },
  // Charts' Heikin-Ashi candles and Fibonacci swing, as numbers (indicator-gaps-plan.md step 4)
  { category: "heikin_ashi", type: "ha_green",        label: "Candle Green" },
  { category: "heikin_ashi", type: "ha_red",          label: "Candle Red" },
  { category: "heikin_ashi", type: "ha_turned_green", label: "Turned Green (Red Before)" },
  { category: "heikin_ashi", type: "ha_turned_red",   label: "Turned Red (Green Before)" },
  { category: "heikin_ashi", type: "ha_streak_green", label: "Green N Candles in a Row" },
  { category: "heikin_ashi", type: "ha_streak_red",   label: "Red N Candles in a Row" },
  { category: "fibonacci", type: "fib_up",          label: "Swing Up (Low Before High)" },
  { category: "fibonacci", type: "fib_down",        label: "Swing Down (High Before Low)" },
  { category: "fibonacci", type: "fib_golden",      label: "In the Golden Zone (50–61.8% Back)" },
  { category: "fibonacci", type: "fib_depth_level", label: "Retracement Depth vs Level" },
  { category: "fibonacci", type: "fib_nearest",     label: "Nearest Level Is" },
  // Charts' Change Points (CUSUM): an alarm on this bar (indicator-gaps-plan.md step 5)
  { category: "cusum", type: "cusum_mean_up",   label: "Mean Shift Up (μ+)" },
  { category: "cusum", type: "cusum_mean_down", label: "Mean Shift Down (μ−)" },
  { category: "cusum", type: "cusum_vol_up",    label: "Volatility Up (σ+)" },
  { category: "cusum", type: "cusum_vol_down",  label: "Volatility Down (σ−)" },
  // Charts' Bases, read as known on each bar (indicator-gaps-plan.md step 5)
  { category: "bases", type: "base_in",          label: "In a Base" },
  { category: "bases", type: "base_long",        label: "In a Base for at Least N Bars" },
  { category: "bases", type: "base_near_top",    label: "In a Base, Close Near Its Top" },
  { category: "bases", type: "base_near_bottom", label: "In a Base, Close Near Its Bottom" },
  { category: "bases", type: "base_break_up",    label: "Breaks Out of a Base Up" },
  { category: "bases", type: "base_break_down",  label: "Breaks Out of a Base Down" },
  // Charts' HARSI MTF Deciles, own history (indicator-gaps-plan.md step 5)
  { category: "harsi_mtf", type: "harsi_decile_high", label: "Decile at Least" },
  { category: "harsi_mtf", type: "harsi_decile_low",  label: "Decile at Most" },
  // Charts' Major Levels on each bar (indicator-gaps-plan.md step 5)
  { category: "major_levels", type: "major_near_support",    label: "Close Near Support" },
  { category: "major_levels", type: "major_near_resistance", label: "Close Near Resistance" },
  { category: "major_levels", type: "major_room_up",         label: "More Room Up Than Down" },
  // Charts' Kalman Trend, its noise known at each bar (indicator-gaps-plan.md step 6)
  { category: "kalman_trend", type: "kt_above_trend", label: "Close Above the Trend by %" },
  { category: "kalman_trend", type: "kt_below_trend", label: "Close Below the Trend by %" },
  { category: "kalman_trend", type: "kt_above_upper", label: "Close Above the Upper Band" },
  { category: "kalman_trend", type: "kt_below_lower", label: "Close Below the Lower Band" },
  { category: "kalman_trend", type: "kt_rising",      label: "Trend Rising" },
  { category: "kalman_trend", type: "kt_falling",     label: "Trend Falling" },
  // Charts' Trendlines v2 on each bar (indicator-gaps-plan.md step 6)
  { category: "trendlines_v2", type: "tl2_break_up",        label: "Breaks a Falling Resistance Line Up" },
  { category: "trendlines_v2", type: "tl2_break_down",      label: "Breaks a Rising Support Line Down" },
  { category: "trendlines_v2", type: "tl2_near_support",    label: "Close Near a Support Line" },
  { category: "trendlines_v2", type: "tl2_near_resistance", label: "Close Near a Resistance Line" },
  // A workbook name's valuation series (valuation-alerts-and-lists-plan.md V3)
  { category: "valuation", type: "val_above",        label: "Above a Value" },
  { category: "valuation", type: "val_below",        label: "Below a Value" },
  { category: "valuation", type: "val_cross_above",  label: "Crosses Above a Value" },
  { category: "valuation", type: "val_cross_below",  label: "Crosses Below a Value" },
  { category: "valuation", type: "val_above_avg",    label: "Above Its Own Average" },
  { category: "valuation", type: "val_below_avg",    label: "Below Its Own Average" },
  { category: "valuation", type: "val_z_above",      label: "Z-score in Its Own History Above" },
  { category: "valuation", type: "val_z_below",      label: "Z-score in Its Own History Below" },
  { category: "valuation", type: "val_pctile_above", label: "Percentile in Its Own History Above" },
  { category: "valuation", type: "val_pctile_below", label: "Percentile in Its Own History Below" },
  { category: "valuation", type: "val_change_above", label: "% Change Over N Bars Above" },
  { category: "valuation", type: "val_change_below", label: "% Change Over N Bars Below" },
  // TTM Squeeze
  { category: "squeeze", type: "squeeze_on",         label: "Squeeze On (compressed)" },
  { category: "squeeze", type: "squeeze_off",        label: "Squeeze Off (expanded)" },
  { category: "squeeze", type: "squeeze_fired",      label: "Squeeze Fired (on→off)" },
  { category: "squeeze", type: "momentum_positive",  label: "Momentum Positive" },
  { category: "squeeze", type: "momentum_negative",  label: "Momentum Negative" },
  { category: "squeeze", type: "momentum_rising",    label: "Momentum Rising" },
  { category: "squeeze", type: "momentum_falling",   label: "Momentum Falling" },
  // Indicator Crossover (generic: any indicator vs another / a level)
  { category: "indicator_cross", type: "cross_above", label: "Crosses Above" },
  { category: "indicator_cross", type: "cross_below", label: "Crosses Below" },
  { category: "indicator_cross", type: "cross_any",   label: "Crosses (Either Way)" },
  { category: "converging", type: "converging_up",   label: "A approaching B from below (cross up expected)" },
  { category: "converging", type: "converging_down", label: "A approaching B from above (cross down expected)" },
  { category: "converging", type: "converging_any",  label: "A approaching B (either side)" },
  { category: "converging", type: "approaching_up", label: "A close to B from below (distance)" },
  { category: "converging", type: "approaching_down", label: "A close to B from above (distance)" },
  { category: "converging", type: "approaching_any", label: "A close to B, either side (distance)" },
  // Rolling High / Low (generic rolling extreme of any indicator)
  { category: "rolling_extreme", type: "at_high",       label: "At N-bar High" },
  { category: "rolling_extreme", type: "at_low",        label: "At N-bar Low" },
  { category: "rolling_extreme", type: "breakout_high", label: "Breaks Prior N-bar High" },
  { category: "rolling_extreme", type: "breakdown_low", label: "Breaks Prior N-bar Low" },
  // Indicator Trend (rising / falling / slope / change of any indicator)
  { category: "indicator_trend", type: "rising",       label: "Rising N bars" },
  { category: "indicator_trend", type: "falling",      label: "Falling N bars" },
  { category: "indicator_trend", type: "slope_up",     label: "Slope Up" },
  { category: "indicator_trend", type: "slope_down",   label: "Slope Down" },
  { category: "indicator_trend", type: "change_level", label: "Change vs Level" },
  // Indicator Arithmetic (spread / ratio of two operands vs a level)
  { category: "arithmetic", type: "spread_compare", label: "A ∘ B vs Level" },
  // Event Timing (bars since a cross / consecutive-bar streak)
  { category: "event_timing", type: "bars_since_cross_above", label: "Bars Since Cross Above" },
  { category: "event_timing", type: "bars_since_cross_below", label: "Bars Since Cross Below" },
  { category: "event_timing", type: "streak_rising",          label: "Consecutive Up Bars" },
  { category: "event_timing", type: "streak_falling",         label: "Consecutive Down Bars" },
  // Indicator Response (price response to the indicator's current leg vs the stock's own past legs)
  { category: "indicator_response", type: "response_pctile", label: "Price Response Percentile" },
  { category: "indicator_response", type: "response_ratio",  label: "Price Response Ratio" },
  { category: "indicator_response", type: "leg_price_pct",   label: "Price Move This Leg (%)" },
  { category: "indicator_response", type: "leg_move",        label: "Indicator Move This Leg" },
  { category: "indicator_response", type: "leg_analogs",     label: "Analog Legs Found" },
  { category: "indicator_response", type: "leg_up",          label: "Indicator Leg Is Up" },
  { category: "indicator_response", type: "leg_down",        label: "Indicator Leg Is Down" },
  // Tom DeMark — DeMarker oscillator (0..1)
  { category: "td_demarker", type: "overbought", label: "Overbought" },
  { category: "td_demarker", type: "oversold",   label: "Oversold" },
  { category: "td_demarker", type: "cross_up",   label: "Crosses Up out of Oversold" },
  { category: "td_demarker", type: "cross_down", label: "Crosses Down out of Overbought" },
  // Tom DeMark — Range Expansion Index (-100..100)
  { category: "td_rei", type: "overbought",       label: "Overbought" },
  { category: "td_rei", type: "oversold",         label: "Oversold" },
  { category: "td_rei", type: "cross_above_zero", label: "Cross Above Zero" },
  { category: "td_rei", type: "cross_below_zero", label: "Cross Below Zero" },
  // Tom DeMark — TD Sequential (setup + countdown state machine)
  { category: "td_sequential", type: "buy_setup",                 label: "Buy Setup Completed (9)" },
  { category: "td_sequential", type: "sell_setup",                label: "Sell Setup Completed (9)" },
  { category: "td_sequential", type: "buy_setup_perfected",       label: "Buy Setup Perfected" },
  { category: "td_sequential", type: "sell_setup_perfected",      label: "Sell Setup Perfected" },
  { category: "td_sequential", type: "bearish_flip",              label: "Bearish Price Flip (buy setup begins)" },
  { category: "td_sequential", type: "bullish_flip",              label: "Bullish Price Flip (sell setup begins)" },
  { category: "td_sequential", type: "buy_countdown",             label: "Buy Countdown Completed (13)" },
  { category: "td_sequential", type: "sell_countdown",            label: "Sell Countdown Completed (13)" },
  { category: "td_sequential", type: "buy_countdown_aggressive",  label: "Buy Countdown Completed (13, Aggressive)" },
  { category: "td_sequential", type: "sell_countdown_aggressive", label: "Sell Countdown Completed (13, Aggressive)" },
  { category: "td_sequential", type: "buy_setup_reaches",         label: "Buy Setup Reaches N" },
  { category: "td_sequential", type: "sell_setup_reaches",        label: "Sell Setup Reaches N" },
  { category: "td_sequential", type: "buy_countdown_reaches",     label: "Buy Countdown Reaches N" },
  { category: "td_sequential", type: "sell_countdown_reaches",    label: "Sell Countdown Reaches N" },
  // Tom DeMark — TDST (setup-derived support / resistance)
  { category: "td_tdst", type: "break_resistance", label: "Close Breaks Above Resistance" },
  { category: "td_tdst", type: "break_support",    label: "Close Breaks Below Support" },
  { category: "td_tdst", type: "above_resistance", label: "Close Above Resistance" },
  { category: "td_tdst", type: "below_support",    label: "Close Below Support" },
  // Tom DeMark — TD Combo (stricter countdown variant)
  { category: "td_combo", type: "buy_combo",          label: "Buy Combo Completed (13)" },
  { category: "td_combo", type: "sell_combo",         label: "Sell Combo Completed (13)" },
  { category: "td_combo", type: "buy_combo_reaches",  label: "Buy Combo Reaches N" },
  { category: "td_combo", type: "sell_combo_reaches", label: "Sell Combo Reaches N" },
];

export const ALL_CONDITIONS: SearchableEntry[] = CONDITION_ROWS.map((r) => ({ ...r, categoryLabel: categoryName(r.category) }));

export interface CategoryOption {
  value: ConditionCategory;
  label: string;
  /** Group heading from `conditionGroups.ts`. */
  group: IndicatorGroupName;
  /** Lower-cased search text: the label plus every signal label in the category. */
  keywords: string;
}

export interface CategoryGroup {
  group: IndicatorGroupName;
  options: CategoryOption[];
}

// Distinct indicator categories, ordered by group (see INDICATOR_GROUP_ORDER)
// and then alphabetically by label, for the "Indicator type" dropdown.
export const CATEGORY_OPTIONS: CategoryOption[] = (() => {
  const byCat = new Map<ConditionCategory, CategoryOption>();
  for (const e of ALL_CONDITIONS) {
    const opt = byCat.get(e.category);
    if (opt) {
      opt.keywords += ` ${e.label.toLowerCase()}`;
    } else {
      byCat.set(e.category, {
        value: e.category,
        label: e.categoryLabel,
        group: categoryGroup(e.category),
        // The id too, so the short names still find it ("ewo", "bb_width", "slow_stoch").
        keywords: `${e.categoryLabel} ${e.category} ${e.category.replace(/_/g, " ")} ${e.label}`.toLowerCase(),
      });
    }
  }
  return [...byCat.values()].sort(
    (a, b) =>
      groupRank(a.group) - groupRank(b.group) || a.label.localeCompare(b.label)
  );
})();

// The same options bucketed by group, in display order; empty groups omitted. "Other" holds a category the
// list doesn't place yet (its test fails), so it never drops out of the menu.
export const GROUPED_CATEGORY_OPTIONS: CategoryGroup[] = [...INDICATOR_GROUP_ORDER, OTHER_GROUP]
  .map((group) => ({
    group,
    options: CATEGORY_OPTIONS.filter((o) => o.group === group),
  }))
  .filter((g) => g.options.length > 0);
