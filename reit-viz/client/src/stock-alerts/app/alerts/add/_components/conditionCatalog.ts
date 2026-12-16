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
  CATEGORY_GROUP,
  INDICATOR_GROUP_ORDER,
  groupRank,
  type IndicatorGroupName,
} from "@/stock-alerts/app/alerts/add/_components/conditionGroups";

export interface SearchableEntry {
  category: ConditionCategory;
  type: string;
  label: string;
  categoryLabel: string;
}

export const ALL_CONDITIONS: SearchableEntry[] = [
  // Price
  { category: "price", type: "price_above",  label: "Price Above",  categoryLabel: "Price" },
  { category: "price", type: "price_below",  label: "Price Below",  categoryLabel: "Price" },
  { category: "price", type: "price_equals", label: "Price Equals", categoryLabel: "Price" },
  { category: "price", type: "price_between", label: "Price Between", categoryLabel: "Price" },
  { category: "price", type: "approaching_from_below", label: "Approaching price level from below", categoryLabel: "Price" },
  { category: "price", type: "approaching_from_above", label: "Approaching price level from above", categoryLabel: "Price" },
  // Moving Average
  { category: "moving_average", type: "price_above_ma",       label: "Price Above MA",         categoryLabel: "MA" },
  { category: "moving_average", type: "price_below_ma",       label: "Price Below MA",         categoryLabel: "MA" },
  { category: "moving_average", type: "price_cross_above_ma", label: "Price Cross Above MA",   categoryLabel: "MA" },
  { category: "moving_average", type: "price_cross_below_ma", label: "Price Cross Below MA",   categoryLabel: "MA" },
  { category: "moving_average", type: "price_near_ma",        label: "Price Near MA (±%)",     categoryLabel: "MA" },
  { category: "moving_average", type: "ma_crossover",         label: "MA Crossover",           categoryLabel: "MA" },
  { category: "moving_average", type: "converging_up",        label: "Price approaching MA from below", categoryLabel: "MA" },
  { category: "moving_average", type: "converging_down",      label: "Price approaching MA from above", categoryLabel: "MA" },
  { category: "moving_average", type: "converging_any",       label: "Price approaching MA (either side)", categoryLabel: "MA" },
  // RSI
  { category: "rsi", type: "rsi_oversold",  label: "RSI Oversold",  categoryLabel: "RSI" },
  { category: "rsi", type: "rsi_overbought",label: "RSI Overbought", categoryLabel: "RSI" },
  { category: "rsi", type: "rsi_level",     label: "RSI Level",     categoryLabel: "RSI" },
  // MACD
  { category: "macd", type: "macd_bullish_crossover",  label: "MACD Bullish Crossover",  categoryLabel: "MACD" },
  { category: "macd", type: "macd_bearish_crossover",  label: "MACD Bearish Crossover",  categoryLabel: "MACD" },
  { category: "macd", type: "macd_histogram_positive", label: "MACD Histogram Positive", categoryLabel: "MACD" },
  { category: "macd", type: "converging_up",   label: "Bullish cross expected (line converging up)",   categoryLabel: "MACD" },
  { category: "macd", type: "converging_down", label: "Bearish cross expected (line converging down)", categoryLabel: "MACD" },
  // Bollinger
  { category: "bollinger", type: "price_above_upper_band", label: "Price Above Upper Band", categoryLabel: "Bollinger" },
  { category: "bollinger", type: "price_below_lower_band", label: "Price Below Lower Band", categoryLabel: "Bollinger" },
  // Volume
  { category: "volume", type: "volume_above_average", label: "Volume Above Average", categoryLabel: "Volume" },
  { category: "volume", type: "volume_spike",         label: "Volume Spike",         categoryLabel: "Volume" },
  // MA Slope + Curvature
  { category: "ma_slope_curve", type: "slope_positive",  label: "Slope Positive",           categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "slope_negative",  label: "Slope Negative",           categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "slope_level",     label: "Slope Level",              categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "slope_turn_up",   label: "Slope Turn Up",            categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "slope_turn_down", label: "Slope Turn Down",          categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "curve_positive",  label: "Curvature Positive",       categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "curve_negative",  label: "Curvature Negative",       categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "bend_up",         label: "Curvature Bend Up",        categoryLabel: "MA Slope + Curvature" },
  { category: "ma_slope_curve", type: "bend_down",       label: "Curvature Bend Down",      categoryLabel: "MA Slope + Curvature" },
  // Donchian
  { category: "donchian", type: "donchian_price_vs_upper",       label: "Price Above Upper Band",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_price_vs_lower",       label: "Price Below Lower Band",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_price_vs_basis",       label: "Price Above Basis",            categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_breakout_upper",       label: "Upper Band Breakout",          categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_breakout_lower",       label: "Lower Band Breakout",          categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_basis_cross_up",       label: "Basis Cross Up",               categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_basis_cross_down",     label: "Basis Cross Down",             categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_above",       label: "Near Upper Band (>0.8)",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_below",       label: "Near Lower Band (<0.2)",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_near_middle", label: "Near Middle (0.4–0.6)",        categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_width_expanding",      label: "Width Expanding",              categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_width_contracting",    label: "Width Contracting",            categoryLabel: "Donchian" },
  // Pivot S/R
  { category: "pivot_sr", type: "pivot_sr_any_signal",             label: "Any Signal",               categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_near_support",           label: "Near Support",             categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_near_resistance",        label: "Near Resistance",          categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_near_any",               label: "Near Any Level",           categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_crossover_bullish",      label: "Bullish Crossover",        categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_crossover_bearish",      label: "Bearish Crossover",        categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_any_crossover",          label: "Any Crossover",            categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_broke_strong_resistance",label: "Broke Strong Resistance",  categoryLabel: "Pivot S/R" },
  { category: "pivot_sr", type: "pivot_sr_broke_strong_support",   label: "Broke Strong Support",     categoryLabel: "Pivot S/R" },
  // Ichimoku
  { category: "ichimoku", type: "ichimoku_price_above_cloud",          label: "Price Above Cloud",           categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_below_cloud",          label: "Price Below Cloud",           categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_in_cloud",             label: "Price In Cloud",              categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_above",  label: "Entered Cloud (from Above)",  categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_below",  label: "Entered Cloud (from Below)",  categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_entered_cloud_any",    label: "Entered Cloud (Any)",         categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_crossed_above_cloud",  label: "Crossed Above Cloud",         categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_crossed_below_cloud",  label: "Crossed Below Cloud",         categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_tk_cross_bull",              label: "TK Cross Bullish",            categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_tk_cross_bear",              label: "TK Cross Bearish",            categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_cross_above_conversion",label: "Price Crosses Above Conversion", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_cross_below_conversion",label: "Price Crosses Below Conversion", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_cross_above_base",     label: "Price Crosses Above Base",    categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_cross_below_base",     label: "Price Crosses Below Base",    categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_cloud_bullish",              label: "Cloud Bullish (Green)",       categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_cloud_bearish",              label: "Cloud Bearish (Red)",         categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_cloud_turned_bullish",       label: "Cloud Turned Bullish",        categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_cloud_turned_bearish",       label: "Cloud Turned Bearish",        categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_above_conversion",     label: "Price Above Conversion Line", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_below_conversion",     label: "Price Below Conversion Line", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_above_base",           label: "Price Above Base Line",       categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_price_below_base",           label: "Price Below Base Line",       categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_conversion_above_base",      label: "Conversion Above Base",       categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_conversion_below_base",      label: "Conversion Below Base",       categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_lagging_above_price",        label: "Lagging Span Above Price",    categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_lagging_below_price",        label: "Lagging Span Below Price",    categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_lagging_crossed_above",      label: "Lagging Span Crossed Above",  categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "ichimoku_lagging_crossed_below",      label: "Lagging Span Crossed Below",  categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "tk_cross_up_expected",      label: "Bullish TK cross expected (Tenkan converging up on Kijun)",   categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "tk_cross_down_expected",    label: "Bearish TK cross expected (Tenkan converging down on Kijun)", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "approaching_kijun_from_below", label: "Price approaching Kijun from below", categoryLabel: "Ichimoku" },
  { category: "ichimoku", type: "approaching_kijun_from_above", label: "Price approaching Kijun from above", categoryLabel: "Ichimoku" },
  // Trend Magic
  { category: "trend_magic", type: "tm_bullish",     label: "Bullish (CCI >= 0)",              categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_bearish",     label: "Bearish (CCI < 0)",               categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_price_above", label: "Price Above Trend Magic",         categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_price_below", label: "Price Below Trend Magic",         categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_price_crossed",label: "Price Crossed Trend Magic",      categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_buy_signal",  label: "Buy Signal (Low crosses above)",  categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_sell_signal", label: "Sell Signal (High crosses below)",categoryLabel: "Trend Magic" },
  { category: "trend_magic", type: "tm_any_cross",   label: "Any Cross",                       categoryLabel: "Trend Magic" },
  // SuperTrend
  { category: "supertrend", type: "st_uptrend",           label: "Uptrend",               categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_downtrend",         label: "Downtrend",             categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_price_above",       label: "Price Above SuperTrend",categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_price_below",       label: "Price Below SuperTrend",categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_changed_uptrend",   label: "Changed to Uptrend",    categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_changed_downtrend", label: "Changed to Downtrend",  categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "st_any_change",        label: "Any Trend Change",       categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "flip_up_expected",     label: "Price close to the line from below (flip up possible)",   categoryLabel: "SuperTrend" },
  { category: "supertrend", type: "flip_down_expected",   label: "Price close to the line from above (flip down possible)", categoryLabel: "SuperTrend" },
  // SAR
  { category: "sar", type: "sar_price_above", label: "Price Above SAR",            categoryLabel: "SAR" },
  { category: "sar", type: "sar_price_below", label: "Price Below SAR",            categoryLabel: "SAR" },
  { category: "sar", type: "sar_cross_above", label: "Price Crossed Above SAR",    categoryLabel: "SAR" },
  { category: "sar", type: "sar_cross_below", label: "Price Crossed Below SAR",    categoryLabel: "SAR" },
  { category: "sar", type: "flip_up_expected",   label: "Price close to SAR from below (flip up possible)",   categoryLabel: "SAR" },
  { category: "sar", type: "flip_down_expected", label: "Price close to SAR from above (flip down possible)", categoryLabel: "SAR" },
  // OBV MACD
  { category: "obv_macd", type: "obv_macd_positive",       label: "OBV MACD > 0",          categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_negative",       label: "OBV MACD < 0",          categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_signal_bullish", label: "Signal Bullish",         categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_signal_bearish", label: "Signal Bearish",         categoryLabel: "OBV MACD" },
  // HARSI
  { category: "harsi", type: "harsi_bullish",  label: "HARSI > 0 (Bullish)",     categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_bearish",  label: "HARSI < 0 (Bearish)",     categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_flip_buy", label: "Red to Green (Buy flip)", categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_flip_sell",label: "Green to Red (Sell flip)",categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_flip_any", label: "Any Flip",                categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_ma_compare", label: "MA of HARSI (level)",    categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_above_ma",   label: "HARSI Above its MA",     categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_below_ma",   label: "HARSI Below its MA",     categoryLabel: "HARSI (alert version)" },
  { category: "harsi", type: "harsi_rsi_level",  label: "HARSI RSI (level/band)", categoryLabel: "HARSI (alert version)" },
  // HARSI as viz's Charts draws it (RSI of the Heikin-Ashi close, ±80 scale)
  { category: "harsi_charts", type: "harsi_charts_level",     label: "HARSI RSI line (level/band)", categoryLabel: "HARSI (Charts version)" },
  { category: "harsi_charts", type: "harsi_charts_green",     label: "Candle is Green",             categoryLabel: "HARSI (Charts version)" },
  { category: "harsi_charts", type: "harsi_charts_red",       label: "Candle is Red",               categoryLabel: "HARSI (Charts version)" },
  { category: "harsi_charts", type: "harsi_charts_flip_buy",  label: "Red to Green (Buy flip)",     categoryLabel: "HARSI (Charts version)" },
  { category: "harsi_charts", type: "harsi_charts_flip_sell", label: "Green to Red (Sell flip)",    categoryLabel: "HARSI (Charts version)" },
  { category: "harsi_charts", type: "harsi_charts_flip_any",  label: "Any Flip",                    categoryLabel: "HARSI (Charts version)" },
  // MA Z-Score
  { category: "ma_zscore", type: "ma_zscore_compare", label: "Z-Score vs Threshold", categoryLabel: "MA Z-Score" },
  // EWO
  { category: "ewo", type: "ewo_above_zero",      label: "EWO Above Zero",          categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_below_zero",      label: "EWO Below Zero",          categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_cross_above_zero",label: "EWO Crossover Above Zero",categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_cross_below_zero",label: "EWO Crossover Below Zero",categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_compare",         label: "EWO Custom Comparison",   categoryLabel: "EWO" },
  // ROC
  { category: "roc", type: "roc_above_zero",      label: "ROC Above Zero",          categoryLabel: "ROC" },
  { category: "roc", type: "roc_below_zero",      label: "ROC Below Zero",          categoryLabel: "ROC" },
  { category: "roc", type: "roc_cross_above_zero",label: "ROC Crossover Above Zero",categoryLabel: "ROC" },
  { category: "roc", type: "roc_cross_below_zero",label: "ROC Crossover Below Zero",categoryLabel: "ROC" },
  { category: "roc", type: "roc_compare",         label: "ROC Custom Comparison",   categoryLabel: "ROC" },
  // Williams %R
  { category: "willr", type: "willr_oversold",  label: "Williams %R Oversold",  categoryLabel: "Williams %R" },
  { category: "willr", type: "willr_overbought",label: "Williams %R Overbought", categoryLabel: "Williams %R" },
  // CCI
  { category: "cci", type: "cci_compare", label: "CCI vs Level",  categoryLabel: "CCI" },
  // ATR
  { category: "atr", type: "atr_compare", label: "ATR vs Value",  categoryLabel: "ATR" },
  // Slow Stochastic
  { category: "slow_stoch", type: "slow_stoch_k_oversold",             label: "%K Oversold (< 20)",          categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_overbought",           label: "%K Overbought (> 80)",         categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_compare",              label: "%K Custom Comparison",         categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_oversold",             label: "%D Oversold (< 20)",           categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_overbought",           label: "%D Overbought (> 80)",         categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_compare",              label: "%D Custom Comparison",         categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_d",        label: "%K Crosses Above %D (Bullish)",categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_d",        label: "%K Crosses Below %D (Bearish)",categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_oversold", label: "%K Crosses Above Oversold",    categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_oversold", label: "%K Crosses Below Oversold",    categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_above_overbought",label: "%K Crosses Above Overbought", categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_k_cross_below_overbought",label: "%K Crosses Below Overbought", categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_above_oversold", label: "%D Crosses Above Oversold",    categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_below_oversold", label: "%D Crosses Below Oversold",    categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_above_overbought",label: "%D Crosses Above Overbought", categoryLabel: "Slow Stoch" },
  { category: "slow_stoch", type: "slow_stoch_d_cross_below_overbought",label: "%D Crosses Below Overbought", categoryLabel: "Slow Stoch" },
  // Kalman ROC Stoch
  { category: "kalman_roc_stoch", type: "krs_uptrend",     label: "KRS Uptrend",              categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_downtrend",   label: "KRS Downtrend",            categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_cross_bullish",label: "KRS Bullish Crossover",   categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_cross_bearish",label: "KRS Bearish Crossunder",  categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_cross_any",   label: "KRS Any Cross",            categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_above_60",    label: "KRS Above 60 (Overbought)",categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_below_10",    label: "KRS Below 10 (Oversold)",  categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_above_50",    label: "KRS Above 50",             categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_below_50",    label: "KRS Below 50",             categoryLabel: "Kalman ROC" },
  { category: "kalman_roc_stoch", type: "krs_between_10_60",label: "KRS Between 10 and 60",   categoryLabel: "Kalman ROC" },
  // Auto Trendline
  { category: "auto_trendline", type: "break_resistance",   label: "Close breaks above resistance",   categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "break_support",      label: "Close breaks below support",      categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "cross_resistance",   label: "Close crosses resistance (either way)", categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "cross_support",      label: "Close crosses support (either way)",    categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "cross_any",          label: "Close crosses either trendline",  categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "above_resistance",   label: "Price above resistance line",     categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "below_support",      label: "Price below support line",        categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "resistance_changed", label: "Resistance line changed",         categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "support_changed",    label: "Support line changed",            categoryLabel: "Auto Trendline" },
  { category: "auto_trendline", type: "new_trendline",      label: "Any trendline changed",           categoryLabel: "Auto Trendline" },
  // MACD Support & Resistance
  { category: "macd_sr", type: "break_support", label: "Price breaks below a support level", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "break_resistance", label: "Price breaks above a resistance level", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "new_support", label: "New support level (MACD bullish cross)", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "new_resistance", label: "New resistance level (MACD bearish cross)", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "new_level", label: "New level, either direction (any MACD cross)", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "near_support", label: "Close within % of nearest support", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "near_resistance", label: "Close within % of nearest resistance", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "has_support", label: "At least N live support levels", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "has_resistance", label: "At least N live resistance levels", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "flip_to_blue_expected", label: "Flip to blue expected (orange→blue within N bars)", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "flip_to_orange_expected", label: "Flip to orange expected (blue→orange within N bars)", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "approaching_support", label: "Price approaching nearest support", categoryLabel: "MACD S/R" },
  { category: "macd_sr", type: "approaching_resistance", label: "Price approaching nearest resistance", categoryLabel: "MACD S/R" },
  // Kalman MA
  { category: "kalman", type: "price_above_kalman",       label: "Price Above Kalman",       categoryLabel: "Kalman MA" },
  { category: "kalman", type: "price_below_kalman",       label: "Price Below Kalman",       categoryLabel: "Kalman MA" },
  { category: "kalman", type: "price_cross_above_kalman", label: "Price Cross Above Kalman", categoryLabel: "Kalman MA" },
  { category: "kalman", type: "price_cross_below_kalman", label: "Price Cross Below Kalman", categoryLabel: "Kalman MA" },
  // VWAP
  { category: "vwap", type: "price_above_vwap",       label: "Price Above VWAP",       categoryLabel: "VWAP" },
  { category: "vwap", type: "price_below_vwap",       label: "Price Below VWAP",       categoryLabel: "VWAP" },
  { category: "vwap", type: "price_cross_above_vwap", label: "Price Cross Above VWAP", categoryLabel: "VWAP" },
  { category: "vwap", type: "price_cross_below_vwap", label: "Price Cross Below VWAP", categoryLabel: "VWAP" },
  // Keltner Channel
  { category: "keltner", type: "price_above_upper", label: "Price Above Upper Band", categoryLabel: "Keltner" },
  { category: "keltner", type: "price_below_lower", label: "Price Below Lower Band", categoryLabel: "Keltner" },
  { category: "keltner", type: "breakout_upper",    label: "Upper Band Breakout",    categoryLabel: "Keltner" },
  { category: "keltner", type: "breakout_lower",    label: "Lower Band Breakout",    categoryLabel: "Keltner" },
  { category: "keltner", type: "inside_channel",    label: "Inside Channel",         categoryLabel: "Keltner" },
  // TRIX
  { category: "trix", type: "above_zero",       label: "TRIX Above Zero",           categoryLabel: "TRIX" },
  { category: "trix", type: "below_zero",       label: "TRIX Below Zero",           categoryLabel: "TRIX" },
  { category: "trix", type: "cross_above_zero", label: "TRIX Cross Above Zero",     categoryLabel: "TRIX" },
  { category: "trix", type: "cross_below_zero", label: "TRIX Cross Below Zero",     categoryLabel: "TRIX" },
  { category: "trix", type: "trix_level",       label: "TRIX vs Level",             categoryLabel: "TRIX" },
  // PPO
  { category: "ppo", type: "above_zero",       label: "PPO Above Zero",       categoryLabel: "PPO" },
  { category: "ppo", type: "below_zero",       label: "PPO Below Zero",       categoryLabel: "PPO" },
  { category: "ppo", type: "cross_above_zero", label: "PPO Cross Above Zero", categoryLabel: "PPO" },
  { category: "ppo", type: "cross_below_zero", label: "PPO Cross Below Zero", categoryLabel: "PPO" },
  { category: "ppo", type: "ppo_level",        label: "PPO vs Level",         categoryLabel: "PPO" },
  // Ultimate Oscillator
  { category: "ult_osc", type: "overbought", label: "Overbought (> 70)", categoryLabel: "Ultimate Osc" },
  { category: "ult_osc", type: "oversold",   label: "Oversold (< 30)",   categoryLabel: "Ultimate Osc" },
  { category: "ult_osc", type: "ult_level",  label: "Ult Osc vs Level",  categoryLabel: "Ultimate Osc" },
  // Chaikin Money Flow
  { category: "cmf", type: "positive_flow",    label: "Positive Flow (> 0)", categoryLabel: "CMF" },
  { category: "cmf", type: "negative_flow",    label: "Negative Flow (< 0)", categoryLabel: "CMF" },
  { category: "cmf", type: "cross_above_zero", label: "Cross Above Zero",    categoryLabel: "CMF" },
  { category: "cmf", type: "cross_below_zero", label: "Cross Below Zero",    categoryLabel: "CMF" },
  { category: "cmf", type: "cmf_level",        label: "CMF vs Level",        categoryLabel: "CMF" },
  // Chaikin Oscillator
  { category: "chaikin_osc", type: "above_zero",       label: "Above Zero",       categoryLabel: "Chaikin Osc" },
  { category: "chaikin_osc", type: "below_zero",       label: "Below Zero",       categoryLabel: "Chaikin Osc" },
  { category: "chaikin_osc", type: "cross_above_zero", label: "Cross Above Zero", categoryLabel: "Chaikin Osc" },
  { category: "chaikin_osc", type: "cross_below_zero", label: "Cross Below Zero", categoryLabel: "Chaikin Osc" },
  // Vortex
  { category: "vortex", type: "bullish_cross",    label: "Bullish Cross (VI+ over VI−)", categoryLabel: "Vortex" },
  { category: "vortex", type: "bearish_cross",    label: "Bearish Cross (VI+ under VI−)",categoryLabel: "Vortex" },
  { category: "vortex", type: "plus_above_minus", label: "VI+ Above VI−",                categoryLabel: "Vortex" },
  { category: "vortex", type: "minus_above_plus", label: "VI− Above VI+",                categoryLabel: "Vortex" },
  // Choppiness Index
  { category: "choppiness", type: "trending",   label: "Trending (< 38.2)", categoryLabel: "Choppiness" },
  { category: "choppiness", type: "choppy",     label: "Choppy (> 61.8)",   categoryLabel: "Choppiness" },
  { category: "choppiness", type: "chop_level", label: "Choppiness vs Level", categoryLabel: "Choppiness" },
  // Fisher Transform
  { category: "fisher", type: "above_zero",          label: "Above Zero",           categoryLabel: "Fisher" },
  { category: "fisher", type: "below_zero",          label: "Below Zero",           categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_above_zero",    label: "Cross Above Zero",     categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_below_zero",    label: "Cross Below Zero",     categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_above_trigger", label: "Cross Above Trigger",  categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_below_trigger", label: "Cross Below Trigger",  categoryLabel: "Fisher" },
  { category: "fisher", type: "fisher_level",        label: "Fisher vs Level",      categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_above_trigger_expected", label: "Close to crossing above trigger", categoryLabel: "Fisher" },
  { category: "fisher", type: "cross_below_trigger_expected", label: "Close to crossing below trigger", categoryLabel: "Fisher" },
  // Connors RSI
  { category: "connors_rsi", type: "overbought",    label: "Overbought (> 90)", categoryLabel: "Connors RSI" },
  { category: "connors_rsi", type: "oversold",      label: "Oversold (< 10)",   categoryLabel: "Connors RSI" },
  { category: "connors_rsi", type: "connors_level", label: "Connors RSI vs Level", categoryLabel: "Connors RSI" },
  // ADX / Directional Movement
  { category: "adx", type: "strong_trend",     label: "Strong Trend (ADX > 25)", categoryLabel: "ADX" },
  { category: "adx", type: "weak_trend",       label: "Weak Trend (ADX < 20)",   categoryLabel: "ADX" },
  { category: "adx", type: "adx_level",        label: "ADX vs Level",            categoryLabel: "ADX" },
  { category: "adx", type: "di_bullish_cross", label: "+DI Crosses Above −DI",   categoryLabel: "ADX" },
  { category: "adx", type: "di_bearish_cross", label: "+DI Crosses Below −DI",   categoryLabel: "ADX" },
  { category: "adx", type: "plus_above_minus", label: "+DI Above −DI",           categoryLabel: "ADX" },
  // Stochastic (%K / %D)
  { category: "stochastic", type: "overbought",      label: "Overbought (%K > 80)", categoryLabel: "Stochastic" },
  { category: "stochastic", type: "oversold",        label: "Oversold (%K < 20)",   categoryLabel: "Stochastic" },
  { category: "stochastic", type: "k_cross_above_d", label: "%K Crosses Above %D",  categoryLabel: "Stochastic" },
  { category: "stochastic", type: "k_cross_below_d", label: "%K Crosses Below %D",  categoryLabel: "Stochastic" },
  { category: "stochastic", type: "k_level",         label: "%K vs Level",          categoryLabel: "Stochastic" },
  // Money Flow Index
  { category: "mfi", type: "overbought",        label: "Overbought (> 80)",   categoryLabel: "MFI" },
  { category: "mfi", type: "oversold",          label: "Oversold (< 20)",     categoryLabel: "MFI" },
  { category: "mfi", type: "mfi_level",         label: "MFI vs Level",        categoryLabel: "MFI" },
  { category: "mfi", type: "cross_above_level", label: "Crosses Above Level", categoryLabel: "MFI" },
  { category: "mfi", type: "cross_below_level", label: "Crosses Below Level", categoryLabel: "MFI" },
  // Chande Momentum Oscillator
  { category: "cmo", type: "overbought",       label: "Overbought (> 50)",  categoryLabel: "CMO" },
  { category: "cmo", type: "oversold",         label: "Oversold (< −50)",   categoryLabel: "CMO" },
  { category: "cmo", type: "above_zero",       label: "Above Zero",         categoryLabel: "CMO" },
  { category: "cmo", type: "below_zero",       label: "Below Zero",         categoryLabel: "CMO" },
  { category: "cmo", type: "cross_above_zero", label: "Cross Above Zero",   categoryLabel: "CMO" },
  { category: "cmo", type: "cross_below_zero", label: "Cross Below Zero",   categoryLabel: "CMO" },
  { category: "cmo", type: "cmo_level",        label: "CMO vs Level",       categoryLabel: "CMO" },
  // Momentum
  { category: "momentum", type: "above_zero",       label: "Above Zero",        categoryLabel: "Momentum" },
  { category: "momentum", type: "below_zero",       label: "Below Zero",        categoryLabel: "Momentum" },
  { category: "momentum", type: "cross_above_zero", label: "Cross Above Zero",  categoryLabel: "Momentum" },
  { category: "momentum", type: "cross_below_zero", label: "Cross Below Zero",  categoryLabel: "Momentum" },
  { category: "momentum", type: "mom_level",        label: "Momentum vs Level", categoryLabel: "Momentum" },
  // Aroon Oscillator
  { category: "aroon", type: "above_zero",       label: "Oscillator Above Zero", categoryLabel: "Aroon" },
  { category: "aroon", type: "below_zero",       label: "Oscillator Below Zero", categoryLabel: "Aroon" },
  { category: "aroon", type: "cross_above_zero", label: "Cross Above Zero",      categoryLabel: "Aroon" },
  { category: "aroon", type: "cross_below_zero", label: "Cross Below Zero",      categoryLabel: "Aroon" },
  { category: "aroon", type: "strong_up",        label: "Strong Up (> 50)",      categoryLabel: "Aroon" },
  { category: "aroon", type: "strong_down",      label: "Strong Down (< −50)",   categoryLabel: "Aroon" },
  { category: "aroon", type: "aroon_level",      label: "Oscillator vs Level",   categoryLabel: "Aroon" },
  // Z-Score (standalone: rolling z-score of a chosen source vs a level)
  { category: "zscore", type: "zscore_compare",     label: "Z-Score vs Level",    categoryLabel: "Z-Score" },
  { category: "zscore", type: "zscore_cross_above", label: "Z-Score Cross Above", categoryLabel: "Z-Score" },
  { category: "zscore", type: "zscore_cross_below", label: "Z-Score Cross Below", categoryLabel: "Z-Score" },
  // Percent Rank (where the current value sits vs its own history, 0–100)
  { category: "percent_rank", type: "pr_overbought",        label: "Overbought (> 80)",       categoryLabel: "Percent Rank" },
  { category: "percent_rank", type: "pr_oversold",          label: "Oversold (< 20)",         categoryLabel: "Percent Rank" },
  { category: "percent_rank", type: "pr_level",             label: "Percent Rank vs Level",   categoryLabel: "Percent Rank" },
  { category: "percent_rank", type: "pr_cross_above_level", label: "Crosses Above Level",     categoryLabel: "Percent Rank" },
  { category: "percent_rank", type: "pr_cross_below_level", label: "Crosses Below Level",     categoryLabel: "Percent Rank" },
  // Percentile Bands (value marking the Nth percentile of the window, source units)
  { category: "percentile", type: "pctl_price_above_upper",       label: "Source Above Upper Band",         categoryLabel: "Percentile Bands" },
  { category: "percentile", type: "pctl_price_below_lower",       label: "Source Below Lower Band",         categoryLabel: "Percentile Bands" },
  { category: "percentile", type: "pctl_price_cross_above_upper", label: "Source Crosses Above Upper Band", categoryLabel: "Percentile Bands" },
  { category: "percentile", type: "pctl_price_cross_below_lower", label: "Source Crosses Below Lower Band", categoryLabel: "Percentile Bands" },
  // Rolling Median (robust location: source vs its own median)
  { category: "rolling_median", type: "rmed_above",       label: "Source Above Median",         categoryLabel: "Rolling Median" },
  { category: "rolling_median", type: "rmed_below",       label: "Source Below Median",         categoryLabel: "Rolling Median" },
  { category: "rolling_median", type: "rmed_cross_above", label: "Source Crosses Above Median", categoryLabel: "Rolling Median" },
  { category: "rolling_median", type: "rmed_cross_below", label: "Source Crosses Below Median", categoryLabel: "Rolling Median" },
  // MAD (median absolute deviation — robust dispersion)
  { category: "mad", type: "mad_compare", label: "MAD vs Level",   categoryLabel: "MAD" },
  // Robust Z-Score ((x − median) / 1.4826·MAD)
  { category: "robust_zscore", type: "rz_compare",     label: "Robust Z vs Level",    categoryLabel: "Robust Z-Score" },
  { category: "robust_zscore", type: "rz_cross_above", label: "Robust Z Cross Above", categoryLabel: "Robust Z-Score" },
  { category: "robust_zscore", type: "rz_cross_below", label: "Robust Z Cross Below", categoryLabel: "Robust Z-Score" },
  // Skewness (distribution asymmetry)
  { category: "skew", type: "skew_positive", label: "Positive Skew (> 0)", categoryLabel: "Skewness" },
  { category: "skew", type: "skew_negative", label: "Negative Skew (< 0)", categoryLabel: "Skewness" },
  { category: "skew", type: "skew_level",    label: "Skew vs Level",       categoryLabel: "Skewness" },
  // Kurtosis (excess: 0 = normal, > 0 = fat tails)
  { category: "kurtosis", type: "kurt_high",  label: "Fat Tails (> 1)",    categoryLabel: "Kurtosis" },
  { category: "kurtosis", type: "kurt_low",   label: "Thin Tails (< 0)",   categoryLabel: "Kurtosis" },
  { category: "kurtosis", type: "kurt_level", label: "Kurtosis vs Level",  categoryLabel: "Kurtosis" },
  // Winsorized Z-Score (z after clipping the window's tails)
  { category: "winsor_zscore", type: "wz_compare",     label: "Winsor Z vs Level",    categoryLabel: "Winsorized Z-Score" },
  { category: "winsor_zscore", type: "wz_cross_above", label: "Winsor Z Cross Above", categoryLabel: "Winsorized Z-Score" },
  { category: "winsor_zscore", type: "wz_cross_below", label: "Winsor Z Cross Below", categoryLabel: "Winsorized Z-Score" },
  // Entropy (normalized disorder, 0..1)
  { category: "entropy", type: "ent_high",  label: "High Disorder (> 0.8)",  categoryLabel: "Entropy" },
  { category: "entropy", type: "ent_low",   label: "Low Disorder (< 0.2)",   categoryLabel: "Entropy" },
  { category: "entropy", type: "ent_level", label: "Entropy vs Level",       categoryLabel: "Entropy" },
  // Coppock Curve
  { category: "coppock", type: "above_zero",       label: "Above Zero",        categoryLabel: "Coppock" },
  { category: "coppock", type: "below_zero",       label: "Below Zero",        categoryLabel: "Coppock" },
  { category: "coppock", type: "cross_above_zero", label: "Cross Above Zero",  categoryLabel: "Coppock" },
  { category: "coppock", type: "cross_below_zero", label: "Cross Below Zero",  categoryLabel: "Coppock" },
  { category: "coppock", type: "rising",           label: "Turning Up",        categoryLabel: "Coppock" },
  { category: "coppock", type: "falling",          label: "Turning Down",      categoryLabel: "Coppock" },
  // Elder Ray (Bull / Bear Power)
  { category: "elder_ray", type: "bull_positive", label: "Bull Power > 0",           categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "bull_negative", label: "Bull Power < 0",           categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "bear_positive", label: "Bear Power > 0",           categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "bear_negative", label: "Bear Power < 0",           categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "bull_rising",   label: "Bull Power Rising",        categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "bear_rising",   label: "Bear Power Rising",        categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "buy_setup",     label: "Buy Setup (Bear<0 rising)",categoryLabel: "Elder Ray" },
  { category: "elder_ray", type: "sell_setup",    label: "Sell Setup (Bull>0 falling)",categoryLabel: "Elder Ray" },
  // Klinger Volume Oscillator
  { category: "klinger", type: "above_zero",       label: "Above Zero",         categoryLabel: "Klinger" },
  { category: "klinger", type: "below_zero",       label: "Below Zero",         categoryLabel: "Klinger" },
  { category: "klinger", type: "cross_above_zero", label: "Cross Above Zero",   categoryLabel: "Klinger" },
  { category: "klinger", type: "cross_below_zero", label: "Cross Below Zero",   categoryLabel: "Klinger" },
  { category: "klinger", type: "signal_bullish",   label: "Cross Above Signal", categoryLabel: "Klinger" },
  { category: "klinger", type: "signal_bearish",   label: "Cross Below Signal", categoryLabel: "Klinger" },
  // Historical Volatility
  { category: "hist_vol", type: "hv_level",   label: "HV vs Level", categoryLabel: "Hist Volatility" },
  { category: "hist_vol", type: "hv_rising",  label: "HV Rising",   categoryLabel: "Hist Volatility" },
  { category: "hist_vol", type: "hv_falling", label: "HV Falling",  categoryLabel: "Hist Volatility" },
  // Ported from Charts (indicator-set-parity-plan.md step 8): the same numbers as Charts' indicators of the same name
  { category: "bb_pctb", type: "pctb_below_lower", label: "Below Lower Band (%B < 0)", categoryLabel: "Bollinger %B" },
  { category: "bb_pctb", type: "pctb_above_upper", label: "Above Upper Band (%B > 1)", categoryLabel: "Bollinger %B" },
  { category: "bb_pctb", type: "pctb_level",       label: "%B vs Level",               categoryLabel: "Bollinger %B" },
  { category: "bb_width", type: "bbw_level",   label: "Bandwidth vs Level", categoryLabel: "BB Bandwidth" },
  { category: "bb_width", type: "bbw_rising",  label: "Bandwidth Rising",   categoryLabel: "BB Bandwidth" },
  { category: "bb_width", type: "bbw_falling", label: "Bandwidth Falling",  categoryLabel: "BB Bandwidth" },
  { category: "drawdown", type: "dd_level",   label: "Drawdown vs Level", categoryLabel: "Drawdown" },
  { category: "drawdown", type: "dd_at_high", label: "At Window High",    categoryLabel: "Drawdown" },
  { category: "eff_ratio", type: "er_trending", label: "Trending (ER > 0.3)", categoryLabel: "Efficiency Ratio" },
  { category: "eff_ratio", type: "er_level",    label: "ER vs Level",         categoryLabel: "Efficiency Ratio" },
  { category: "vhf", type: "vhf_trending", label: "Trending (> 0.35)", categoryLabel: "VHF" },
  { category: "vhf", type: "vhf_ranging",  label: "Ranging (< 0.35)",  categoryLabel: "VHF" },
  { category: "vhf", type: "vhf_level",    label: "VHF vs Level",      categoryLabel: "VHF" },
  { category: "minmax", type: "mm_high",  label: "Near Window High (≥ 80)", categoryLabel: "Min-Max Position" },
  { category: "minmax", type: "mm_low",   label: "Near Window Low (≤ 20)",  categoryLabel: "Min-Max Position" },
  { category: "minmax", type: "mm_level", label: "Position vs Level",       categoryLabel: "Min-Max Position" },
  { category: "iqr_pos", type: "iqr_above_q3", label: "Above Q3 (> 100)", categoryLabel: "IQR Position" },
  { category: "iqr_pos", type: "iqr_below_q1", label: "Below Q1 (< 0)",   categoryLabel: "IQR Position" },
  { category: "iqr_pos", type: "iqr_level",    label: "IQR Position vs Level", categoryLabel: "IQR Position" },
  { category: "rank_roc", type: "rr_rising",  label: "Rank Rising (> 0)",  categoryLabel: "Rank Rate of Change" },
  { category: "rank_roc", type: "rr_falling", label: "Rank Falling (< 0)", categoryLabel: "Rank Rate of Change" },
  { category: "rank_roc", type: "rr_level",   label: "Rank Change vs Level", categoryLabel: "Rank Rate of Change" },
  { category: "pctl_disp", type: "pd_level",   label: "Dispersion vs Level", categoryLabel: "Percentile Dispersion" },
  { category: "pctl_disp", type: "pd_rising",  label: "Dispersion Rising",   categoryLabel: "Percentile Dispersion" },
  { category: "pctl_disp", type: "pd_falling", label: "Dispersion Falling",  categoryLabel: "Percentile Dispersion" },
  { category: "persistence", type: "ps_high",  label: "In Top Band 5+ Bars",    categoryLabel: "Band Persistence" },
  { category: "persistence", type: "ps_low",   label: "In Bottom Band 5+ Bars", categoryLabel: "Band Persistence" },
  { category: "persistence", type: "ps_level", label: "Run vs Level",           categoryLabel: "Band Persistence" },
  { category: "reg_slope", type: "rsl_up",    label: "Uptrend (Slope > 0)",      categoryLabel: "Regression Slope" },
  { category: "reg_slope", type: "rsl_down",  label: "Downtrend (Slope < 0)",    categoryLabel: "Regression Slope" },
  { category: "reg_slope", type: "rsl_level", label: "Slope vs Level",           categoryLabel: "Regression Slope" },
  { category: "reg_slope", type: "rsl_fit",   label: "Clean Trend (R² ≥ 0.7)",   categoryLabel: "Regression Slope" },
  { category: "reg_resid", type: "res_above", label: "Above Trend Line (> 0)",   categoryLabel: "Regression Residual" },
  { category: "reg_resid", type: "res_below", label: "Below Trend Line (< 0)",   categoryLabel: "Regression Residual" },
  { category: "reg_resid", type: "res_level", label: "Residual vs Level",        categoryLabel: "Regression Residual" },
  { category: "hurst", type: "hurst_trending",  label: "Trending (H > 0.5)",       categoryLabel: "Hurst Exponent" },
  { category: "hurst", type: "hurst_reverting", label: "Mean-Reverting (H < 0.5)", categoryLabel: "Hurst Exponent" },
  { category: "hurst", type: "hurst_level",     label: "Hurst vs Level",           categoryLabel: "Hurst Exponent" },
  { category: "half_life", type: "hlf_fast",  label: "Reverting Fast (< 20 Bars)", categoryLabel: "Half-Life" },
  { category: "half_life", type: "hlf_level", label: "Half-Life vs Level",         categoryLabel: "Half-Life" },
  { category: "autocorr", type: "ac_reversal", label: "Below the 95% Band (Reversal)", categoryLabel: "Autocorrelation" },
  { category: "autocorr", type: "ac_momentum", label: "Above the 95% Band (Momentum)", categoryLabel: "Autocorrelation" },
  { category: "autocorr", type: "ac_level",    label: "Autocorrelation vs Level",      categoryLabel: "Autocorrelation" },
  { category: "trend_template", type: "tt_all",     label: "All 7 Price Criteria Pass",    categoryLabel: "Trend Template" },
  { category: "trend_template", type: "tt_reached", label: "Just Reached All 7",           categoryLabel: "Trend Template" },
  { category: "trend_template", type: "tt_level",   label: "Criteria Passing vs Level",    categoryLabel: "Trend Template" },
  { category: "frac_diff", type: "fd_rising",  label: "Rising (Above N Bars Ago)",  categoryLabel: "Fractional Difference" },
  { category: "frac_diff", type: "fd_falling", label: "Falling (Below N Bars Ago)", categoryLabel: "Fractional Difference" },
  { category: "frac_diff", type: "fd_level",      label: "Fractional Difference vs Level", categoryLabel: "Fractional Difference" },
  // TTM Squeeze
  { category: "squeeze", type: "squeeze_on",         label: "Squeeze On (compressed)",  categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "squeeze_off",        label: "Squeeze Off (expanded)",   categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "squeeze_fired",      label: "Squeeze Fired (on→off)",   categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "momentum_positive",  label: "Momentum Positive",        categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "momentum_negative",  label: "Momentum Negative",        categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "momentum_rising",    label: "Momentum Rising",          categoryLabel: "TTM Squeeze" },
  { category: "squeeze", type: "momentum_falling",   label: "Momentum Falling",         categoryLabel: "TTM Squeeze" },
  // Indicator Crossover (generic: any indicator vs another / a level)
  { category: "indicator_cross", type: "cross_above", label: "Crosses Above",         categoryLabel: "Crossover" },
  { category: "indicator_cross", type: "cross_below", label: "Crosses Below",         categoryLabel: "Crossover" },
  { category: "indicator_cross", type: "cross_any",   label: "Crosses (Either Way)",  categoryLabel: "Crossover" },
  { category: "converging", type: "converging_up",   label: "A approaching B from below (cross up expected)",   categoryLabel: "Converging" },
  { category: "converging", type: "converging_down", label: "A approaching B from above (cross down expected)", categoryLabel: "Converging" },
  { category: "converging", type: "converging_any",  label: "A approaching B (either side)",                   categoryLabel: "Converging" },
  { category: "converging", type: "approaching_up", label: "A close to B from below (distance)", categoryLabel: "Converging" },
  { category: "converging", type: "approaching_down", label: "A close to B from above (distance)", categoryLabel: "Converging" },
  { category: "converging", type: "approaching_any", label: "A close to B, either side (distance)", categoryLabel: "Converging" },
  // Rolling High / Low (generic rolling extreme of any indicator)
  { category: "rolling_extreme", type: "at_high",       label: "At N-bar High",        categoryLabel: "Rolling High/Low" },
  { category: "rolling_extreme", type: "at_low",        label: "At N-bar Low",         categoryLabel: "Rolling High/Low" },
  { category: "rolling_extreme", type: "breakout_high", label: "Breaks Prior N-bar High", categoryLabel: "Rolling High/Low" },
  { category: "rolling_extreme", type: "breakdown_low", label: "Breaks Prior N-bar Low",  categoryLabel: "Rolling High/Low" },
  // Indicator Trend (rising / falling / slope / change of any indicator)
  { category: "indicator_trend", type: "rising",       label: "Rising N bars",   categoryLabel: "Indicator Trend" },
  { category: "indicator_trend", type: "falling",      label: "Falling N bars",  categoryLabel: "Indicator Trend" },
  { category: "indicator_trend", type: "slope_up",     label: "Slope Up",        categoryLabel: "Indicator Trend" },
  { category: "indicator_trend", type: "slope_down",   label: "Slope Down",      categoryLabel: "Indicator Trend" },
  { category: "indicator_trend", type: "change_level", label: "Change vs Level", categoryLabel: "Indicator Trend" },
  // Indicator Arithmetic (spread / ratio of two operands vs a level)
  { category: "arithmetic", type: "spread_compare", label: "A ∘ B vs Level", categoryLabel: "Arithmetic" },
  // Event Timing (bars since a cross / consecutive-bar streak)
  { category: "event_timing", type: "bars_since_cross_above", label: "Bars Since Cross Above", categoryLabel: "Event Timing" },
  { category: "event_timing", type: "bars_since_cross_below", label: "Bars Since Cross Below", categoryLabel: "Event Timing" },
  { category: "event_timing", type: "streak_rising",          label: "Consecutive Up Bars",    categoryLabel: "Event Timing" },
  { category: "event_timing", type: "streak_falling",         label: "Consecutive Down Bars",  categoryLabel: "Event Timing" },
  // Indicator Response (price response to the indicator's current leg vs the stock's own past legs)
  { category: "indicator_response", type: "response_pctile", label: "Price Response Percentile", categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "response_ratio",  label: "Price Response Ratio",      categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "leg_price_pct",   label: "Price Move This Leg (%)",   categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "leg_move",        label: "Indicator Move This Leg",   categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "leg_analogs",     label: "Analog Legs Found",         categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "leg_up",          label: "Indicator Leg Is Up",       categoryLabel: "Indicator Response" },
  { category: "indicator_response", type: "leg_down",        label: "Indicator Leg Is Down",     categoryLabel: "Indicator Response" },
  // Tom DeMark — DeMarker oscillator (0..1)
  { category: "td_demarker", type: "overbought", label: "Overbought",                  categoryLabel: "TD DeMarker" },
  { category: "td_demarker", type: "oversold",   label: "Oversold",                    categoryLabel: "TD DeMarker" },
  { category: "td_demarker", type: "cross_up",   label: "Crosses Up out of Oversold",  categoryLabel: "TD DeMarker" },
  { category: "td_demarker", type: "cross_down", label: "Crosses Down out of Overbought", categoryLabel: "TD DeMarker" },
  // Tom DeMark — Range Expansion Index (-100..100)
  { category: "td_rei", type: "overbought",       label: "Overbought",       categoryLabel: "TD REI" },
  { category: "td_rei", type: "oversold",         label: "Oversold",         categoryLabel: "TD REI" },
  { category: "td_rei", type: "cross_above_zero", label: "Cross Above Zero", categoryLabel: "TD REI" },
  { category: "td_rei", type: "cross_below_zero", label: "Cross Below Zero", categoryLabel: "TD REI" },
  // Tom DeMark — TD Sequential (setup + countdown state machine)
  { category: "td_sequential", type: "buy_setup",                 label: "Buy Setup Completed (9)",                categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_setup",                label: "Sell Setup Completed (9)",               categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "buy_setup_perfected",       label: "Buy Setup Perfected",                    categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_setup_perfected",      label: "Sell Setup Perfected",                   categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "bearish_flip",              label: "Bearish Price Flip (buy setup begins)",  categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "bullish_flip",              label: "Bullish Price Flip (sell setup begins)", categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "buy_countdown",             label: "Buy Countdown Completed (13)",           categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_countdown",            label: "Sell Countdown Completed (13)",          categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "buy_countdown_aggressive",  label: "Buy Countdown Completed (13, Aggressive)",  categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_countdown_aggressive", label: "Sell Countdown Completed (13, Aggressive)", categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "buy_setup_reaches",         label: "Buy Setup Reaches N",                    categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_setup_reaches",        label: "Sell Setup Reaches N",                   categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "buy_countdown_reaches",     label: "Buy Countdown Reaches N",                categoryLabel: "TD Sequential" },
  { category: "td_sequential", type: "sell_countdown_reaches",    label: "Sell Countdown Reaches N",               categoryLabel: "TD Sequential" },
  // Tom DeMark — TDST (setup-derived support / resistance)
  { category: "td_tdst", type: "break_resistance", label: "Close Breaks Above Resistance", categoryLabel: "TDST" },
  { category: "td_tdst", type: "break_support",    label: "Close Breaks Below Support",    categoryLabel: "TDST" },
  { category: "td_tdst", type: "above_resistance", label: "Close Above Resistance",        categoryLabel: "TDST" },
  { category: "td_tdst", type: "below_support",    label: "Close Below Support",           categoryLabel: "TDST" },
  // Tom DeMark — TD Combo (stricter countdown variant)
  { category: "td_combo", type: "buy_combo",          label: "Buy Combo Completed (13)",  categoryLabel: "TD Combo" },
  { category: "td_combo", type: "sell_combo",         label: "Sell Combo Completed (13)", categoryLabel: "TD Combo" },
  { category: "td_combo", type: "buy_combo_reaches",  label: "Buy Combo Reaches N",       categoryLabel: "TD Combo" },
  { category: "td_combo", type: "sell_combo_reaches", label: "Sell Combo Reaches N",      categoryLabel: "TD Combo" },
];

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
        group: CATEGORY_GROUP[e.category],
        keywords: `${e.categoryLabel} ${e.label}`.toLowerCase(),
      });
    }
  }
  return [...byCat.values()].sort(
    (a, b) =>
      groupRank(a.group) - groupRank(b.group) || a.label.localeCompare(b.label)
  );
})();

// The same options bucketed by group, in display order; empty groups omitted.
export const GROUPED_CATEGORY_OPTIONS: CategoryGroup[] = INDICATOR_GROUP_ORDER
  .map((group) => ({
    group,
    options: CATEGORY_OPTIONS.filter((o) => o.group === group),
  }))
  .filter((g) => g.options.length > 0);
