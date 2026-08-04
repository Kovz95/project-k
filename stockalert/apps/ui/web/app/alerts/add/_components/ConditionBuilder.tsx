"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldContent,
  FieldLegend,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type ConditionEntry,
  type ConditionCategory,
  type ConditionParams,
} from "./types";
import { INDICATOR_NAMES } from "./indicatorList";

// ─── Searchable condition list ────────────────────────────────────────────────

interface SearchableEntry {
  category: ConditionCategory;
  type: string;
  label: string;
  categoryLabel: string;
}

const ALL_CONDITIONS: SearchableEntry[] = [
  // Price
  { category: "price", type: "price_above",  label: "Price Above",  categoryLabel: "Price" },
  { category: "price", type: "price_below",  label: "Price Below",  categoryLabel: "Price" },
  { category: "price", type: "price_equals", label: "Price Equals", categoryLabel: "Price" },
  { category: "price", type: "price_between", label: "Price Between", categoryLabel: "Price" },
  // Moving Average
  { category: "moving_average", type: "price_above_ma",       label: "Price Above MA",         categoryLabel: "MA" },
  { category: "moving_average", type: "price_below_ma",       label: "Price Below MA",         categoryLabel: "MA" },
  { category: "moving_average", type: "price_cross_above_ma", label: "Price Cross Above MA",   categoryLabel: "MA" },
  { category: "moving_average", type: "price_cross_below_ma", label: "Price Cross Below MA",   categoryLabel: "MA" },
  { category: "moving_average", type: "price_near_ma",        label: "Price Near MA (±%)",     categoryLabel: "MA" },
  { category: "moving_average", type: "ma_crossover",         label: "MA Crossover",           categoryLabel: "MA" },
  // RSI
  { category: "rsi", type: "rsi_oversold",  label: "RSI Oversold",  categoryLabel: "RSI" },
  { category: "rsi", type: "rsi_overbought",label: "RSI Overbought", categoryLabel: "RSI" },
  { category: "rsi", type: "rsi_level",     label: "RSI Level",     categoryLabel: "RSI" },
  // MACD
  { category: "macd", type: "macd_bullish_crossover",  label: "MACD Bullish Crossover",  categoryLabel: "MACD" },
  { category: "macd", type: "macd_bearish_crossover",  label: "MACD Bearish Crossover",  categoryLabel: "MACD" },
  { category: "macd", type: "macd_histogram_positive", label: "MACD Histogram Positive", categoryLabel: "MACD" },
  // Bollinger
  { category: "bollinger", type: "price_above_upper_band", label: "Price Above Upper Band", categoryLabel: "Bollinger" },
  { category: "bollinger", type: "price_below_lower_band", label: "Price Below Lower Band", categoryLabel: "Bollinger" },
  // Volume
  { category: "volume", type: "volume_above_average", label: "Volume Above Average", categoryLabel: "Volume" },
  { category: "volume", type: "volume_spike",         label: "Volume Spike",         categoryLabel: "Volume" },
  // MA Slope + Curvature
  { category: "ma_slope_curve", type: "slope_positive",  label: "Slope Positive",           categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "slope_negative",  label: "Slope Negative",           categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "slope_turn_up",   label: "Slope Turn Up",            categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "slope_turn_dn",   label: "Slope Turn Down",          categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "curve_positive",  label: "Curvature Positive",       categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "curve_negative",  label: "Curvature Negative",       categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "bend_up",         label: "Curvature Bend Up",        categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "bend_dn",         label: "Curvature Bend Down",      categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "early_bend_up",   label: "Early Bend Up",            categoryLabel: "MA Slope" },
  { category: "ma_slope_curve", type: "early_bend_dn",   label: "Early Bend Down",          categoryLabel: "MA Slope" },
  // Donchian
  { category: "donchian", type: "donchian_upper_value",          label: "Donchian Upper Value",         categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_lower_value",          label: "Donchian Lower Value",         categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_basis_value",          label: "Donchian Basis Value",         categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_price_vs_upper",       label: "Price Above Upper Band",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_price_vs_lower",       label: "Price Below Lower Band",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_price_vs_basis",       label: "Price Above Basis",            categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_breakout_upper",       label: "Upper Band Breakout",          categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_breakout_lower",       label: "Lower Band Breakout",          categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_basis_cross_up",       label: "Basis Cross Up",               categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_basis_cross_down",     label: "Basis Cross Down",             categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_value",       label: "Position Value (0–1)",         categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_above",       label: "Near Upper Band (>0.8)",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_below",       label: "Near Lower Band (<0.2)",       categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_position_near_middle", label: "Near Middle (0.4–0.6)",        categoryLabel: "Donchian" },
  { category: "donchian", type: "donchian_width_value",          label: "Width Value",                  categoryLabel: "Donchian" },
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
  // SAR
  { category: "sar", type: "sar_value",       label: "SAR Value",                  categoryLabel: "SAR" },
  { category: "sar", type: "sar_price_above", label: "Price Above SAR",            categoryLabel: "SAR" },
  { category: "sar", type: "sar_price_below", label: "Price Below SAR",            categoryLabel: "SAR" },
  { category: "sar", type: "sar_cross_above", label: "Price Crossed Above SAR",    categoryLabel: "SAR" },
  { category: "sar", type: "sar_cross_below", label: "Price Crossed Below SAR",    categoryLabel: "SAR" },
  // OBV MACD
  { category: "obv_macd", type: "obv_macd_value",          label: "OBV MACD Raw Value",    categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_positive",       label: "OBV MACD > 0",          categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_negative",       label: "OBV MACD < 0",          categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_signal_bullish", label: "Signal Bullish",         categoryLabel: "OBV MACD" },
  { category: "obv_macd", type: "obv_macd_signal_bearish", label: "Signal Bearish",         categoryLabel: "OBV MACD" },
  // HARSI
  { category: "harsi", type: "harsi_value",    label: "HARSI Raw Value",         categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_bullish",  label: "HARSI > 0 (Bullish)",     categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_bearish",  label: "HARSI < 0 (Bearish)",     categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_flip_buy", label: "Red to Green (Buy flip)", categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_flip_sell",label: "Green to Red (Sell flip)",categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_flip_any", label: "Any Flip",                categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_ma_compare", label: "MA of HARSI (level)",    categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_above_ma",   label: "HARSI Above its MA",     categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_below_ma",   label: "HARSI Below its MA",     categoryLabel: "HARSI" },
  { category: "harsi", type: "harsi_rsi_level",  label: "HARSI RSI (level/band)", categoryLabel: "HARSI" },
  // MA Z-Score
  { category: "ma_zscore", type: "ma_zscore_compare", label: "Z-Score vs Threshold", categoryLabel: "MA Z-Score" },
  { category: "ma_zscore", type: "ma_zscore_value",   label: "Z-Score Raw Value",    categoryLabel: "MA Z-Score" },
  // EWO
  { category: "ewo", type: "ewo_above_zero",      label: "EWO Above Zero",          categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_below_zero",      label: "EWO Below Zero",          categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_cross_above_zero",label: "EWO Crossover Above Zero",categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_cross_below_zero",label: "EWO Crossover Below Zero",categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_compare",         label: "EWO Custom Comparison",   categoryLabel: "EWO" },
  { category: "ewo", type: "ewo_value",            label: "EWO Raw Value",           categoryLabel: "EWO" },
  // ROC
  { category: "roc", type: "roc_above_zero",      label: "ROC Above Zero",          categoryLabel: "ROC" },
  { category: "roc", type: "roc_below_zero",      label: "ROC Below Zero",          categoryLabel: "ROC" },
  { category: "roc", type: "roc_cross_above_zero",label: "ROC Crossover Above Zero",categoryLabel: "ROC" },
  { category: "roc", type: "roc_cross_below_zero",label: "ROC Crossover Below Zero",categoryLabel: "ROC" },
  { category: "roc", type: "roc_compare",         label: "ROC Custom Comparison",   categoryLabel: "ROC" },
  { category: "roc", type: "roc_value",            label: "ROC Raw Value",           categoryLabel: "ROC" },
  // Williams %R
  { category: "willr", type: "willr_oversold",  label: "Williams %R Oversold",  categoryLabel: "Williams %R" },
  { category: "willr", type: "willr_overbought",label: "Williams %R Overbought", categoryLabel: "Williams %R" },
  // CCI
  { category: "cci", type: "cci_compare", label: "CCI vs Level",  categoryLabel: "CCI" },
  { category: "cci", type: "cci_value",   label: "CCI Raw Value", categoryLabel: "CCI" },
  // ATR
  { category: "atr", type: "atr_compare", label: "ATR vs Value",  categoryLabel: "ATR" },
  { category: "atr", type: "atr_value",   label: "ATR Raw Value", categoryLabel: "ATR" },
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
  { category: "kalman_roc_stoch", type: "krs_value",       label: "KRS Raw Value",            categoryLabel: "Kalman ROC" },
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
  // Special / free-form
  { category: "indicator", type: "indicator_compare", label: "Any Indicator (free-form)", categoryLabel: "Indicator" },
  { category: "custom",    type: "custom_expr",        label: "Custom Expression",         categoryLabel: "Custom" },
];

// Distinct indicator categories in first-seen order, for the type dropdown.
const CATEGORY_OPTIONS: { value: ConditionCategory; label: string }[] = (() => {
  const seen = new Set<string>();
  const out: { value: ConditionCategory; label: string }[] = [];
  for (const e of ALL_CONDITIONS) {
    if (!seen.has(e.category)) {
      seen.add(e.category);
      out.push({ value: e.category, label: e.categoryLabel });
    }
  }
  return out;
})();

// ─── Helpers ──────────────────────────────────────────────────────────────────

const INDICATOR_OPERATORS: { value: string; label: string }[] = [
  { value: ">", label: "> (greater than)" },
  { value: "<", label: "< (less than)" },
  { value: ">=", label: "≥ (at least)" },
  { value: "<=", label: "≤ (at most)" },
  { value: "==", label: "= (equals)" },
  { value: "!=", label: "≠ (not equals)" },
  { value: "between", label: "between (range)" },
];

function generateId(): string {
  return `cond_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Resolve params with the same defaults the UI displays, so "Add condition" saves what the user sees. */
function resolveParamsForAdd(
  category: ConditionCategory,
  type: string,
  params: ConditionParams
): ConditionParams {
  const p = { ...params };
  if (category === "rsi") {
    p.rsiPeriod = p.rsiPeriod ?? 14;
    if (type === "rsi_oversold") p.oversoldLevel = p.oversoldLevel ?? 30;
    if (type === "rsi_overbought") p.overboughtLevel = p.overboughtLevel ?? 70;
    if (type === "rsi_level") {
      p.rsiLevel = p.rsiLevel ?? 50;
      p.rsiLevelOperator = p.rsiLevelOperator ?? ">";
      if (p.rsiLevelOperator === "between") p.rsiLevel2 = p.rsiLevel2 ?? 70;
    }
  }
  if (category === "moving_average") {
    if (type === "price_above_ma" || type === "price_below_ma" || type === "price_cross_above_ma" || type === "price_cross_below_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
    }
    if (type === "price_near_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
      p.maTolerancePct = p.maTolerancePct ?? 2;
    }
    if (type === "ma_crossover") {
      p.fastPeriod = p.fastPeriod ?? 10;
      p.slowPeriod = p.slowPeriod ?? 20;
    }
  }
  if (category === "volume") {
    p.volumeMultiplier = p.volumeMultiplier ?? 1.5;
  }
  if (category === "bollinger") {
    p.bbPeriod = p.bbPeriod ?? 20;
    p.bbStd = p.bbStd ?? 2;
  }
  if (category === "ma_slope_curve") {
    p.maLen = p.maLen ?? 200;
    p.maType = p.maType ?? "HMA";
    p.slopeLookback = p.slopeLookback ?? 3;
    p.smoothType = p.smoothType ?? "EMA";
    p.smoothLen = p.smoothLen ?? 2;
    p.normMode = p.normMode ?? "ATR";
    p.atrLen = p.atrLen ?? 14;
    p.slopeThr = p.slopeThr ?? 0;
    p.curveThr = p.curveThr ?? 0;
  }
  if (category === "indicator") {
    p.indicatorOperator = p.indicatorOperator ?? ">";
    p.indicatorValue = p.indicatorValue ?? 0;
    if (p.indicatorOperator === "between") p.indicatorValue2 = p.indicatorValue2 ?? 0;
  }
  if (category === "donchian") {
    p.donchianLength = p.donchianLength ?? 20;
    p.donchianOffset = p.donchianOffset ?? 0;
  }
  if (category === "ichimoku") {
    p.ichConversion = p.ichConversion ?? 9;
    p.ichBase = p.ichBase ?? 26;
    p.ichSpanB = p.ichSpanB ?? 52;
    p.ichDisplacement = p.ichDisplacement ?? 26;
  }
  if (category === "pivot_sr") {
    p.pivotLeftBars = p.pivotLeftBars ?? 5;
    p.pivotRightBars = p.pivotRightBars ?? 5;
    p.pivotProximity = p.pivotProximity ?? 1.0;
    p.pivotBuffer = p.pivotBuffer ?? 0.5;
  }
  if (category === "trend_magic") {
    p.tmCciPeriod = p.tmCciPeriod ?? 20;
    p.tmAtrMult = p.tmAtrMult ?? 1.0;
    p.tmAtrPeriod = p.tmAtrPeriod ?? 5;
  }
  if (category === "supertrend") {
    p.supertrendPeriod = p.supertrendPeriod ?? 10;
    p.supertrendMultiplier = p.supertrendMultiplier ?? 3;
    p.supertrendUseHl2 = p.supertrendUseHl2 ?? true;
    p.supertrendUseAtr = p.supertrendUseAtr ?? true;
  }
  if (category === "obv_macd") {
    p.obvWindowLen = p.obvWindowLen ?? 28;
    p.obvVLen = p.obvVLen ?? 14;
    p.obvLen = p.obvLen ?? 1;
    p.obvMaType = p.obvMaType ?? "DEMA";
    p.obvMaLen = p.obvMaLen ?? 9;
    p.obvSlowLen = p.obvSlowLen ?? 26;
    p.obvSlopeLen = p.obvSlopeLen ?? 2;
    p.obvP = p.obvP ?? 1.0;
  }
  if (category === "sar") {
    p.sarAcceleration = p.sarAcceleration ?? 0.02;
    p.sarMaxAcceleration = p.sarMaxAcceleration ?? 0.2;
  }
  if (category === "harsi") {
    p.harsiPeriod = p.harsiPeriod ?? 14;
    p.harsiSmoothing = p.harsiSmoothing ?? 1;
    if (type === "harsi_ma_compare" || type === "harsi_above_ma" || type === "harsi_below_ma") {
      p.harsiMaType = p.harsiMaType ?? "EMA";
      p.harsiMaPeriod = p.harsiMaPeriod ?? 9;
    }
    if (type === "harsi_ma_compare") {
      p.harsiMaOperator = p.harsiMaOperator ?? ">";
      p.harsiMaValue = p.harsiMaValue ?? 0;
    }
    if (type === "harsi_rsi_level") {
      p.harsiRsiOperator = p.harsiRsiOperator ?? "between";
      p.harsiRsiLevel = p.harsiRsiLevel ?? -20;
      p.harsiRsiLevel2 = p.harsiRsiLevel2 ?? 20;
    }
  }
  if (category === "ma_zscore") {
    p.maZScoreThreshold = p.maZScoreThreshold ?? 2;
    p.maZScoreMaLength = p.maZScoreMaLength ?? 20;
    p.maZScoreMaType = p.maZScoreMaType ?? "SMA";
    p.maZScoreMeanWindow = p.maZScoreMeanWindow ?? (p.maZScoreMaLength ?? 20);
    p.maZScoreStdWindow = p.maZScoreStdWindow ?? (p.maZScoreMeanWindow ?? p.maZScoreMaLength ?? 20);
    p.maZScorePriceCol = p.maZScorePriceCol ?? "Close";
    p.maZScoreUsePercent = p.maZScoreUsePercent ?? true;
    p.maZScoreOperator = p.maZScoreOperator ?? ">";
    if (p.maZScoreOperator === "between") p.maZScoreThreshold2 = p.maZScoreThreshold2 ?? 2;
  }
  if (category === "ewo") {
    p.ewoSma1Length = p.ewoSma1Length ?? 5;
    p.ewoSma2Length = p.ewoSma2Length ?? 35;
    p.ewoSource = p.ewoSource ?? "Close";
    p.ewoUsePercent = p.ewoUsePercent ?? true;
    p.ewoOperator = p.ewoOperator ?? ">";
    p.ewoValue = p.ewoValue ?? 0;
    if (p.ewoOperator === "between") p.ewoValue2 = p.ewoValue2 ?? 0;
  }
  if (category === "roc") {
    p.rocPeriod = p.rocPeriod ?? 12;
    p.rocLevel = p.rocLevel ?? 0;
    p.rocOperator = p.rocOperator ?? ">";
    if (p.rocOperator === "between") p.rocLevel2 = p.rocLevel2 ?? 0;
  }
  if (category === "willr") p.willrPeriod = p.willrPeriod ?? 14;
  if (category === "cci") {
    p.cciPeriod = p.cciPeriod ?? 20;
    p.cciOperator = p.cciOperator ?? ">";
    p.cciLevel = p.cciLevel ?? 100;
    if (p.cciOperator === "between") p.cciLevel2 = p.cciLevel2 ?? 100;
  }
  if (category === "atr") {
    p.atrPeriod = p.atrPeriod ?? 14;
    p.atrValue = p.atrValue ?? 2;
    p.atrOperator = p.atrOperator ?? ">";
    if (p.atrOperator === "between") p.atrValue2 = p.atrValue2 ?? 2;
  }
  if (category === "slow_stoch") {
    p.slowStochSmoothK = p.slowStochSmoothK ?? 14;
    p.slowStochSmoothD = p.slowStochSmoothD ?? 3;
    if (type === "slow_stoch_k_compare" || type === "slow_stoch_d_compare") {
      p.slowStochOperator = p.slowStochOperator ?? "<";
      p.slowStochLevel = p.slowStochLevel ?? 20;
    }
    if (
      type.includes("cross_above_oversold") ||
      type.includes("cross_below_oversold")
    ) {
      p.slowStochOversoldLevel = p.slowStochOversoldLevel ?? 20;
    }
    if (
      type.includes("cross_above_overbought") ||
      type.includes("cross_below_overbought")
    ) {
      p.slowStochOverboughtLevel = p.slowStochOverboughtLevel ?? 80;
    }
  }
  if (category === "kalman_roc_stoch") {
    p.krsMaType = p.krsMaType ?? "TEMA";
    p.krsSmoothLen = p.krsSmoothLen ?? 12;
    p.krsLsmaOff = p.krsLsmaOff ?? 0;
    p.krsKalSrc = p.krsKalSrc ?? "Close";
    p.krsSharp = p.krsSharp ?? 25.0;
    p.krsKPeriod = p.krsKPeriod ?? 1.0;
    p.krsRocLen = p.krsRocLen ?? 9;
    p.krsStochLen = p.krsStochLen ?? 14;
    p.krsSmoothK = p.krsSmoothK ?? 1;
    p.krsSmoothD = p.krsSmoothD ?? 3;
  }
  if (category === "auto_trendline") {
    p.autoTrendlineLength = p.autoTrendlineLength ?? 8;
  }
  return p;
}

// ─── Component ────────────────────────────────────────────────────────────────

export interface ConditionBuilderProps {
  onAdd: (entry: ConditionEntry) => void;
}

export function ConditionBuilder({ onAdd }: ConditionBuilderProps) {
  const [category, setCategory] = useState<ConditionCategory>("price");
  const [type, setType] = useState<string>("price_above");
  const [params, setParams] = useState<ConditionParams>({});
  const [selectedEntry, setSelectedEntry] = useState<SearchableEntry | null>(null);

  const isMaSlopeCurve = category === "ma_slope_curve";
  const signalsForCategory = useMemo(
    () => ALL_CONDITIONS.filter((e) => e.category === category),
    [category]
  );

  function selectCategory(newCategory: ConditionCategory) {
    setCategory(newCategory);
    setType("");
    setParams({});
    setSelectedEntry(null);
  }

  function selectSignal(newType: string) {
    const entry =
      ALL_CONDITIONS.find((e) => e.category === category && e.type === newType) ??
      null;
    setType(newType);
    setParams({});
    setSelectedEntry(entry);
  }

  const handleAdd = () => {
    const resolved = resolveParamsForAdd(category, type, params);
    const entry: ConditionEntry = {
      id: generateId(),
      category,
      type,
      params: resolved,
    };
    onAdd(entry);
    // Reset for next condition
    setParams({});
    setSelectedEntry(null);
    setCategory("price");
    setType("");
  };

  return (
    <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
      <FieldLegend>Add condition</FieldLegend>
      <FieldGroup>
        {/* ── Indicator type → Signal (stacked dropdowns) ── */}
        <Field>
          <FieldLabel>Indicator type</FieldLabel>
          <FieldContent>
            <Select
              value={category}
              onValueChange={(v) => selectCategory(v as ConditionCategory)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select indicator type" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORY_OPTIONS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldContent>
        </Field>

        <Field>
          <FieldLabel>Signal</FieldLabel>
          <FieldContent>
            <Select value={selectedEntry?.type ?? ""} onValueChange={selectSignal}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select a signal" />
              </SelectTrigger>
              <SelectContent>
                {signalsForCategory.map((e) => (
                  <SelectItem key={e.type} value={e.type}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldContent>
        </Field>

        {/* ── Parameter fields (unchanged logic, gated on selectedEntry) ── */}
        {selectedEntry && (
          <>
            {category === "price" && (
              <>
                <Field>
                  <FieldLabel>{type === "price_between" ? "Lower bound" : "Price value"}</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="e.g. 150"
                      value={params.priceValue ?? ""}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          priceValue: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "price_between" && (
                  <Field>
                    <FieldLabel>Upper bound</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="e.g. 200"
                        value={params.priceValue2 ?? ""}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            priceValue2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {(category === "moving_average" &&
              (type === "price_above_ma" || type === "price_below_ma" || type === "price_cross_above_ma" || type === "price_cross_below_ma")) && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SMA">SMA</SelectItem>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="HMA">HMA</SelectItem>
                        <SelectItem value="FRAMA">FRAMA</SelectItem>
                        <SelectItem value="KAMA">KAMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {params.maType === "FRAMA" && (
                  <>
                    <Field>
                      <FieldLabel>FC (fast constant)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={300}
                          value={params.framaFc ?? 1}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              framaFc: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>SC (slow constant)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={500}
                          value={params.framaSc ?? 198}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              framaSc: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {params.maType === "KAMA" && (
                  <>
                    <Field>
                      <FieldLabel>Fast end</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.001"
                          min={0.001}
                          max={1}
                          value={params.kamaFastEnd ?? 0.666}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              kamaFastEnd: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Slow end</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.0001"
                          min={0.001}
                          max={1}
                          value={params.kamaSlowEnd ?? 0.0645}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              kamaSlowEnd: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                <Field>
                  <FieldLabel>Input source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maInputSource ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, maInputSource: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Close">Close</SelectItem>
                        <SelectItem value="Open">Open</SelectItem>
                        <SelectItem value="High">High</SelectItem>
                        <SelectItem value="Low">Low</SelectItem>
                        <SelectItem value="RSI">RSI</SelectItem>
                        <SelectItem value="EWO">EWO</SelectItem>
                        <SelectItem value="MACD_Line">MACD (Line)</SelectItem>
                        <SelectItem value="MACD_Signal">MACD (Signal)</SelectItem>
                        <SelectItem value="MACD_Histogram">MACD (Histogram)</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                {params.maInputSource === "RSI" && (
                  <Field>
                    <FieldLabel>RSI period</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={2}
                        max={100}
                        value={params.maInputRsiPeriod ?? 14}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            maInputRsiPeriod: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {params.maInputSource === "EWO" && (
                  <>
                    <Field>
                      <FieldLabel>EWO fast SMA</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={100}
                          value={params.maInputEwoSma1 ?? 5}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maInputEwoSma1: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>EWO slow SMA</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={200}
                          value={params.maInputEwoSma2 ?? 35}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maInputEwoSma2: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {(params.maInputSource === "MACD_Line" ||
                  params.maInputSource === "MACD_Signal" ||
                  params.maInputSource === "MACD_Histogram") && (
                  <>
                    <Field>
                      <FieldLabel>MACD fast</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={100}
                          value={params.maInputMacdFast ?? 12}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maInputMacdFast: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>MACD slow</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={200}
                          value={params.maInputMacdSlow ?? 26}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maInputMacdSlow: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>MACD signal</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={100}
                          value={params.maInputMacdSignal ?? 9}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maInputMacdSignal: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
              </>
            )}

            {category === "moving_average" && type === "price_near_ma" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SMA">SMA</SelectItem>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="HMA">HMA</SelectItem>
                        <SelectItem value="WMA">WMA</SelectItem>
                        <SelectItem value="RMA">RMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Tolerance (± %)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      value={params.maTolerancePct ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maTolerancePct: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "moving_average" && type === "ma_crossover" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.fastPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          fastPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.slowPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "rsi" && (
              <>
                <Field>
                  <FieldLabel>RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.rsiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rsiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "rsi_oversold" || type === "rsi_overbought") && (
                  <Field>
                    <FieldLabel>{type === "rsi_oversold" ? "Oversold level" : "Overbought level"}</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={
                          type === "rsi_oversold"
                            ? (params.oversoldLevel ?? 30)
                            : (params.overboughtLevel ?? 70)
                        }
                        onChange={(e) => {
                          const n = e.target.value ? Number(e.target.value) : undefined;
                          if (type === "rsi_oversold")
                            setParams({ ...params, oversoldLevel: n });
                          else setParams({ ...params, overboughtLevel: n });
                        }}
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "rsi_level" && (
                  <>
                    <Field>
                      <FieldLabel>Comparison</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.rsiLevelOperator ?? ">"}
                          onValueChange={(v) =>
                            setParams({ ...params, rsiLevelOperator: v })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{"≥"} (at or above)</SelectItem>
                            <SelectItem value="<=">{"≤"} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.rsiLevelOperator ?? ">") === "between"
                          ? "Lower bound (0–100)"
                          : "RSI level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.rsiLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              rsiLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.rsiLevelOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.rsiLevel2 ?? 70}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                rsiLevel2: e.target.value
                                  ? Number(e.target.value)
                                  : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "volume" && (
              <Field>
                <FieldLabel>Volume multiplier (e.g. 1.5 for 1.5x)</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    step="0.1"
                    min={0}
                    value={params.volumeMultiplier ?? 1.5}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        volumeMultiplier: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "bollinger" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.bbPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          bbPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Std dev</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.bbStd ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          bbStd: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "donchian" && (
              <>
                <Field>
                  <FieldLabel>Channel length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={200}
                      value={params.donchianLength ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          donchianLength: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Offset</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={-50}
                      max={50}
                      value={params.donchianOffset ?? 0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          donchianOffset: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "auto_trendline" && (
              <Field>
                <FieldLabel>Pivot length</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={2}
                    max={100}
                    value={params.autoTrendlineLength ?? 8}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        autoTrendlineLength: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "ichimoku" && (
              <>
                <Field>
                  <FieldLabel>Conversion line period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichConversion ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichConversion: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Base line period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichBase ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichBase: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Span B period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ichSpanB ?? 52}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichSpanB: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Displacement</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichDisplacement ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichDisplacement: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "pivot_sr" && (
              <>
                <Field>
                  <FieldLabel>Left bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={120}
                      value={params.pivotLeftBars ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotLeftBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Right bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={120}
                      value={params.pivotRightBars ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotRightBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Proximity threshold (%)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.pivotProximity ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotProximity: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Buffer between levels (%)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.pivotBuffer ?? 0.5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotBuffer: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "trend_magic" && (
              <>
                <Field>
                  <FieldLabel>CCI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.tmCciPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmCciPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR multiplier</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.tmAtrMult ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmAtrMult: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.tmAtrPeriod ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmAtrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "supertrend" && (
              <>
                <Field>
                  <FieldLabel>ATR period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.supertrendPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          supertrendPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR multiplier</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.supertrendMultiplier ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          supertrendMultiplier: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="st-use-hl2"
                        checked={params.supertrendUseHl2 ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, supertrendUseHl2: !!checked })
                        }
                      />
                      <Label htmlFor="st-use-hl2">Use (H+L)/2 as source</Label>
                    </div>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="st-use-atr"
                        checked={params.supertrendUseAtr ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, supertrendUseAtr: !!checked })
                        }
                      />
                      <Label htmlFor="st-use-atr">Use built-in ATR</Label>
                    </div>
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "obv_macd" && (
              <>
                <Field>
                  <FieldLabel>Window length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.obvWindowLen ?? 28}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvWindowLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Volume smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={50}
                      value={params.obvVLen ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvVLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>OBV EMA length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.obvLen ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.obvMaType ?? "DEMA"}
                      onValueChange={(v) => setParams({ ...params, obvMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["DEMA", "EMA", "TEMA", "TDEMA", "TTEMA", "AVG", "THMA", "ZLEMA", "ZLDEMA", "ZLTEMA", "DZLEMA", "TZLEMA", "LLEMA", "NMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.obvMaLen ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvMaLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MACD slow length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={10}
                      max={100}
                      value={params.obvSlowLen ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvSlowLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slope length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.obvSlopeLen ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvSlopeLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "obv_macd_signal_bullish" || type === "obv_macd_signal_bearish") && (
                  <Field>
                    <FieldLabel>Channel sensitivity (p)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={10}
                        value={params.obvP ?? 1.0}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            obvP: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "sar" && (
              <>
                <Field>
                  <FieldLabel>Acceleration</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      value={params.sarAcceleration ?? 0.02}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          sarAcceleration: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Max acceleration</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      value={params.sarMaxAcceleration ?? 0.2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          sarMaxAcceleration: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "harsi" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.harsiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.harsiSmoothing ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiSmoothing: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "harsi_ma_compare" || type === "harsi_above_ma" || type === "harsi_below_ma") && (
                  <>
                    <Field>
                      <FieldLabel>MA type</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiMaType ?? "EMA"}
                          onValueChange={(v) => setParams({ ...params, harsiMaType: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {["SMA", "EMA", "HMA", "WMA", "RMA"].map((ma) => (
                              <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>MA period</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={200}
                          value={params.harsiMaPeriod ?? 9}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiMaPeriod: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {type === "harsi_ma_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiMaOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, harsiMaOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.harsiMaOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.harsiMaValue ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiMaValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.harsiMaOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.harsiMaValue2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                harsiMaValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
                {type === "harsi_rsi_level" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiRsiOperator ?? "between"}
                          onValueChange={(v) => setParams({ ...params, harsiRsiOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="between">between (range)</SelectItem>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.harsiRsiOperator ?? "between") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="1"
                          min={-50}
                          max={50}
                          value={params.harsiRsiLevel ?? -20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiRsiLevel: e.target.value !== "" ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.harsiRsiOperator ?? "between") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="1"
                            min={-50}
                            max={50}
                            value={params.harsiRsiLevel2 ?? 20}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                harsiRsiLevel2: e.target.value !== "" ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Centered at zero: +20 ≈ RSI 70, −20 ≈ RSI 30.
                    </p>
                  </>
                )}
              </>
            )}

            {category === "ma_zscore" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maZScoreMaType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maZScoreMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["SMA", "EMA", "HMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreMaLength ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreMaLength: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Spread mean window</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreMeanWindow ?? (params.maZScoreMaLength ?? 20)}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreMeanWindow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Spread std dev window</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreStdWindow ?? (params.maZScoreMeanWindow ?? params.maZScoreMaLength ?? 20)}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreStdWindow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Price column</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maZScorePriceCol ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, maZScorePriceCol: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low"].map((col) => (
                          <SelectItem key={col} value={col}>{col}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="zs-use-percent"
                        checked={params.maZScoreUsePercent ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, maZScoreUsePercent: !!checked })
                        }
                      />
                      <Label htmlFor="zs-use-percent">Use percent spread</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "ma_zscore_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.maZScoreOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, maZScoreOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.maZScoreOperator ?? ">") === "between"
                          ? "Lower bound"
                          : "Z-Score threshold"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.maZScoreThreshold ?? 2}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maZScoreThreshold: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.maZScoreOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.maZScoreThreshold2 ?? 2}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                maZScoreThreshold2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "ewo" && (
              <>
                <Field>
                  <FieldLabel>Fast SMA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ewoSma1Length ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ewoSma1Length: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow SMA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ewoSma2Length ?? 35}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ewoSma2Length: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.ewoSource ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, ewoSource: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low"].map((src) => (
                          <SelectItem key={src} value={src}>{src}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="ewo-use-percent"
                        checked={params.ewoUsePercent ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, ewoUsePercent: !!checked })
                        }
                      />
                      <Label htmlFor="ewo-use-percent">Show as percentage of price</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "ewo_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ewoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ewoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="==">{"=="} (equal)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ewoOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.ewoValue ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ewoValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ewoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.ewoValue2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ewoValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "roc" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.rocPeriod ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rocPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "roc_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.rocOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, rocOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.rocOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.rocLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              rocLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.rocOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.rocLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                rocLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "willr" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    value={params.willrPeriod ?? 14}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        willrPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "cci" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.cciPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cciPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cci_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cciOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cciOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cciOperator ?? ">") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="1"
                          value={params.cciLevel ?? 100}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cciLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cciOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="1"
                            value={params.cciLevel2 ?? 100}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cciLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "atr" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.atrPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          atrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "atr_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.atrOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, atrOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.atrOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.atrValue ?? 2}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              atrValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.atrOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.atrValue2 ?? 2}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                atrValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "slow_stoch" && (
              <>
                <Field>
                  <FieldLabel>%K period (smoothK)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.slowStochSmoothK ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowStochSmoothK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D period (smoothD)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.slowStochSmoothD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowStochSmoothD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type.includes("cross_above_oversold") ||
                  type.includes("cross_below_oversold") ||
                  type.includes("cross_above_overbought") ||
                  type.includes("cross_below_overbought")) && (
                  <>
                    <Field>
                      <FieldLabel>Oversold level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochOversoldLevel ?? 20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochOversoldLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Overbought level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochOverboughtLevel ?? 80}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochOverboughtLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {(type === "slow_stoch_k_compare" || type === "slow_stoch_d_compare") && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.slowStochOperator ?? "<"}
                          onValueChange={(v) => setParams({ ...params, slowStochOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochLevel ?? 20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
              </>
            )}

            {category === "kalman_roc_stoch" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.krsMaType ?? "TEMA"}
                      onValueChange={(v) => setParams({ ...params, krsMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["TEMA", "EMA", "DEMA", "WMA", "VWMA", "SMA", "SMMA", "HMA", "LSMA", "PEMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smoothing length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsSmoothLen ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(params.krsMaType ?? "TEMA") === "LSMA" && (
                  <Field>
                    <FieldLabel>LSMA offset</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        value={params.krsLsmaOff ?? 0}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            krsLsmaOff: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>Kalman source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.krsKalSrc ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, krsKalSrc: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low", "HL2", "HLC3", "OHLC4"].map((src) => (
                          <SelectItem key={src} value={src}>{src}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Sharpness</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={1}
                      max={100}
                      value={params.krsSharp ?? 25.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSharp: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Filter period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.krsKPeriod ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsKPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ROC length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsRocLen ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsRocLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Stoch %K length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsStochLen ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsStochLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%K smooth</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.krsSmoothK ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D smooth</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.krsSmoothD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {isMaSlopeCurve && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maType ?? "HMA"}
                      onValueChange={(v) => setParams({ ...params, maType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="HMA">HMA</SelectItem>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="SMA">SMA</SelectItem>
                        <SelectItem value="WMA">WMA</SelectItem>
                        <SelectItem value="RMA">RMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maLen ?? 200}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slope lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.slopeLookback ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slopeLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smoothing</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.smoothType ?? "EMA"}
                      onValueChange={(v) => setParams({ ...params, smoothType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="None">None</SelectItem>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="SMA">SMA</SelectItem>
                        <SelectItem value="RMA">RMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smooth length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.smoothLen ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          smoothLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Normalize by</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.normMode ?? "ATR"}
                      onValueChange={(v) => setParams({ ...params, normMode: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="None">None</SelectItem>
                        <SelectItem value="ATR">ATR</SelectItem>
                        <SelectItem value="Percent">Percent</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                {(params.normMode ?? "ATR") === "ATR" && (
                  <Field>
                    <FieldLabel>ATR length</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={1}
                        value={params.atrLen ?? 14}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            atrLen: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>Slope threshold (optional)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.0001"
                      value={params.slopeThr ?? 0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slopeThr: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Curvature threshold (optional)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.0001"
                      value={params.curveThr ?? 0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          curveThr: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "indicator" && (
              <>
                <Field>
                  <FieldLabel>Indicator</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.indicatorName ?? ""}
                      onValueChange={(v) =>
                        setParams({ ...params, indicatorName: v })
                      }
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select indicator" />
                      </SelectTrigger>
                      <SelectContent>
                        {INDICATOR_NAMES.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Parameters (optional)</FieldLabel>
                  <FieldContent>
                    <Input
                      placeholder="e.g. 14 or 20, 2 or timeperiod=14"
                      value={params.indicatorParams ?? ""}
                      onChange={(e) =>
                        setParams({ ...params, indicatorParams: e.target.value })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Compare</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.indicatorOperator ?? ">"}
                      onValueChange={(v) =>
                        setParams({ ...params, indicatorOperator: v })
                      }
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {INDICATOR_OPERATORS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>
                    {(params.indicatorOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="any"
                      placeholder="e.g. 0 or 30"
                      value={
                        params.indicatorValue !== undefined &&
                        params.indicatorValue !== null
                          ? params.indicatorValue
                          : ""
                      }
                      onChange={(e) =>
                        setParams({
                          ...params,
                          indicatorValue: e.target.value
                            ? Number(e.target.value)
                            : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(params.indicatorOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="any"
                        placeholder="e.g. 70"
                        value={
                          params.indicatorValue2 !== undefined &&
                          params.indicatorValue2 !== null
                            ? params.indicatorValue2
                            : ""
                        }
                        onChange={(e) =>
                          setParams({
                            ...params,
                            indicatorValue2: e.target.value
                              ? Number(e.target.value)
                              : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "custom" && (
              <Field>
                <FieldLabel>Expression</FieldLabel>
                <FieldContent>
                  <Input
                    placeholder="e.g. close[-1] > 100"
                    value={params.customExpression ?? ""}
                    onChange={(e) =>
                      setParams({ ...params, customExpression: e.target.value })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {/* Z-Score transformation toggle */}
            {category !== "price" && category !== "custom" && (
              <Field>
                <FieldContent>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="use-zscore"
                      checked={params.useZScore ?? false}
                      onCheckedChange={(checked) =>
                        setParams({ ...params, useZScore: !!checked })
                      }
                    />
                    <Label htmlFor="use-zscore">Transform to Z-score (rolling)</Label>
                  </div>
                </FieldContent>
                {params.useZScore && (
                  <FieldContent className="mt-2">
                    <FieldLabel>Lookback period</FieldLabel>
                    <Input
                      type="number"
                      min={5}
                      max={500}
                      value={params.zScoreLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          zScoreLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                )}
              </Field>
            )}
          </>
        )}
      </FieldGroup>

      {selectedEntry && (
        <Button
          type="button"
          onClick={handleAdd}
          size="sm"
          disabled={
            category === "indicator" &&
            !params.indicatorName?.trim()
          }
        >
          Add condition
        </Button>
      )}
    </div>
  );
}
