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

// Operators offered by the generic "indicator" category. Extends the base set
// with crossover-vs-value modes so every registered indicator gets a
// "crosses above/below a threshold" signal (serialized in types.ts).
const INDICATOR_CATEGORY_OPERATORS: { value: string; label: string }[] = [
  ...INDICATOR_OPERATORS,
  { value: "cross_above", label: "crosses above value" },
  { value: "cross_below", label: "crosses below value" },
];

// Full set of moving-average types supported by the backend maIndicator /
// fMa dispatchers (catalog + input= path). Used by every MA-type picker
// (moving_average price_above/below/cross/near, ma_slope_curve). KALMAN and
// VWAP have their own dedicated categories and are intentionally excluded here.
const MA_TYPE_OPTIONS: string[] = [
  "SMA", "EMA", "WMA", "RMA", "HMA", "DEMA", "TEMA", "TRIMA", "KAMA", "FRAMA",
  "LSMA", "T3", "VWMA", "ALMA", "ZLEMA", "VIDYA", "MCGINLEY",
];

// MA types offered by the ma_slope_curve category (matches the backend engine's
// supported set).
const MA_SLOPE_MA_TYPE_OPTIONS: string[] = [
  "SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "RMA",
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
    p.maSlopeMaType = p.maSlopeMaType ?? "EMA";
    p.maSlopePeriod = p.maSlopePeriod ?? 50;
    p.maSlopeLookback = p.maSlopeLookback ?? 3;
    p.maSlopeMeasure = p.maSlopeMeasure ?? "diff";
    p.maSlopeNormalization = p.maSlopeNormalization ?? "ma";
    p.maSlopeThresholdMode = p.maSlopeThresholdMode ?? "mad";
    p.maSlopeThresholdK = p.maSlopeThresholdK ?? 0.3;
    p.maSlopeTCrit = p.maSlopeTCrit ?? 2;
    p.maSlopeConfirmBars = p.maSlopeConfirmBars ?? 1;
    p.maSlopeMinBarsBetween = p.maSlopeMinBarsBetween ?? 5;
    p.maSlopeDetectCurvature = p.maSlopeDetectCurvature ?? true;
    p.maSlopeTrendFilter = p.maSlopeTrendFilter ?? "off";
    if (type === "slope_level") {
      p.maSlopeOperator = p.maSlopeOperator ?? ">";
      p.maSlopeLevel = p.maSlopeLevel ?? 0;
      if (p.maSlopeOperator === "between") p.maSlopeLevel2 = p.maSlopeLevel2 ?? 0;
    }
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
  if (category === "kalman") {
    p.kalmanSharp = p.kalmanSharp ?? 25;
    p.kalmanKPeriod = p.kalmanKPeriod ?? 1;
  }
  if (category === "vwap") {
    p.vwapPeriod = p.vwapPeriod ?? 20;
  }
  if (category === "keltner") {
    p.keltnerPeriod = p.keltnerPeriod ?? 20;
    p.keltnerMult = p.keltnerMult ?? 2;
    p.keltnerAtrPeriod = p.keltnerAtrPeriod ?? 10;
  }
  if (category === "trix") {
    p.trixPeriod = p.trixPeriod ?? 15;
    if (type === "trix_level") {
      p.trixOperator = p.trixOperator ?? ">";
      p.trixLevel = p.trixLevel ?? 0;
      if (p.trixOperator === "between") p.trixLevel2 = p.trixLevel2 ?? 0;
    }
  }
  if (category === "ppo") {
    p.ppoFast = p.ppoFast ?? 12;
    p.ppoSlow = p.ppoSlow ?? 26;
    if (type === "ppo_level") {
      p.ppoOperator = p.ppoOperator ?? ">";
      p.ppoLevel = p.ppoLevel ?? 0;
      if (p.ppoOperator === "between") p.ppoLevel2 = p.ppoLevel2 ?? 0;
    }
  }
  if (category === "ult_osc") {
    p.ultP1 = p.ultP1 ?? 7;
    p.ultP2 = p.ultP2 ?? 14;
    p.ultP3 = p.ultP3 ?? 28;
    if (type === "ult_level") {
      p.ultOperator = p.ultOperator ?? ">";
      p.ultLevel = p.ultLevel ?? 50;
      if (p.ultOperator === "between") p.ultLevel2 = p.ultLevel2 ?? 50;
    }
  }
  if (category === "cmf") {
    p.cmfPeriod = p.cmfPeriod ?? 20;
    if (type === "cmf_level") {
      p.cmfOperator = p.cmfOperator ?? ">";
      p.cmfLevel = p.cmfLevel ?? 0.1;
      if (p.cmfOperator === "between") p.cmfLevel2 = p.cmfLevel2 ?? 0.1;
    }
  }
  if (category === "chaikin_osc") {
    p.chaikinFast = p.chaikinFast ?? 3;
    p.chaikinSlow = p.chaikinSlow ?? 10;
  }
  if (category === "vortex") {
    p.vortexPeriod = p.vortexPeriod ?? 14;
  }
  if (category === "choppiness") {
    p.choppinessPeriod = p.choppinessPeriod ?? 14;
    if (type === "chop_level") {
      p.chopOperator = p.chopOperator ?? ">";
      p.chopLevel = p.chopLevel ?? 50;
      if (p.chopOperator === "between") p.chopLevel2 = p.chopLevel2 ?? 50;
    }
  }
  if (category === "fisher") {
    p.fisherPeriod = p.fisherPeriod ?? 9;
    if (type === "fisher_level") {
      p.fisherOperator = p.fisherOperator ?? ">";
      p.fisherLevel = p.fisherLevel ?? 0;
      if (p.fisherOperator === "between") p.fisherLevel2 = p.fisherLevel2 ?? 0;
    }
  }
  if (category === "connors_rsi") {
    p.connorsRsiP = p.connorsRsiP ?? 3;
    p.connorsStreakP = p.connorsStreakP ?? 2;
    p.connorsRankP = p.connorsRankP ?? 100;
    if (type === "connors_level") {
      p.connorsOperator = p.connorsOperator ?? ">";
      p.connorsLevel = p.connorsLevel ?? 50;
      if (p.connorsOperator === "between") p.connorsLevel2 = p.connorsLevel2 ?? 50;
    }
  }
  if (category === "adx") {
    p.adxPeriod = p.adxPeriod ?? 14;
    if (type === "adx_level") {
      p.adxOperator = p.adxOperator ?? ">";
      p.adxLevel = p.adxLevel ?? 25;
      if (p.adxOperator === "between") p.adxLevel2 = p.adxLevel2 ?? 25;
    }
  }
  if (category === "stochastic") {
    p.stochFastK = p.stochFastK ?? 5;
    p.stochSlowK = p.stochSlowK ?? 3;
    p.stochSlowD = p.stochSlowD ?? 3;
    if (type === "k_level") {
      p.stochOperator = p.stochOperator ?? ">";
      p.stochLevel = p.stochLevel ?? 80;
      if (p.stochOperator === "between") p.stochLevel2 = p.stochLevel2 ?? 80;
    }
  }
  if (category === "mfi") {
    p.mfiPeriod = p.mfiPeriod ?? 14;
    if (type === "mfi_level" || type === "cross_above_level" || type === "cross_below_level") {
      p.mfiLevel = p.mfiLevel ?? 80;
    }
    if (type === "mfi_level") {
      p.mfiOperator = p.mfiOperator ?? ">";
      if (p.mfiOperator === "between") p.mfiLevel2 = p.mfiLevel2 ?? 80;
    }
  }
  if (category === "cmo") {
    p.cmoPeriod = p.cmoPeriod ?? 14;
    if (type === "cmo_level") {
      p.cmoOperator = p.cmoOperator ?? ">";
      p.cmoLevel = p.cmoLevel ?? 50;
      if (p.cmoOperator === "between") p.cmoLevel2 = p.cmoLevel2 ?? 50;
    }
  }
  if (category === "momentum") {
    p.momPeriod = p.momPeriod ?? 10;
    if (type === "mom_level") {
      p.momOperator = p.momOperator ?? ">";
      p.momLevel = p.momLevel ?? 0;
      if (p.momOperator === "between") p.momLevel2 = p.momLevel2 ?? 0;
    }
  }
  if (category === "aroon") {
    p.aroonPeriod = p.aroonPeriod ?? 14;
    if (type === "aroon_level") {
      p.aroonOperator = p.aroonOperator ?? ">";
      p.aroonLevel = p.aroonLevel ?? 0;
      if (p.aroonOperator === "between") p.aroonLevel2 = p.aroonLevel2 ?? 0;
    }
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
                        {MA_TYPE_OPTIONS.map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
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
                        {MA_TYPE_OPTIONS.map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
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
                      value={params.maSlopeMaType ?? "EMA"}
                      onValueChange={(v) => setParams({ ...params, maSlopeMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MA_SLOPE_MA_TYPE_OPTIONS.map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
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
                      value={params.maSlopePeriod ?? 50}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopePeriod: e.target.value ? Number(e.target.value) : undefined,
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
                      value={params.maSlopeLookback ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Measure</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeMeasure ?? "diff"}
                      onValueChange={(v) => setParams({ ...params, maSlopeMeasure: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="diff">diff</SelectItem>
                        <SelectItem value="regress">regress</SelectItem>
                        <SelectItem value="kalman">kalman</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Normalization</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeNormalization ?? "ma"}
                      onValueChange={(v) => setParams({ ...params, maSlopeNormalization: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ma">ma</SelectItem>
                        <SelectItem value="atr">atr</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Threshold mode</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeThresholdMode ?? "mad"}
                      onValueChange={(v) => setParams({ ...params, maSlopeThresholdMode: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mad">mad</SelectItem>
                        <SelectItem value="tstat">tstat</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Threshold K</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.maSlopeThresholdK ?? 0.3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeThresholdK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(params.maSlopeThresholdMode ?? "mad") === "tstat" && (
                  <Field>
                    <FieldLabel>t-crit</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.maSlopeTCrit ?? 2}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            maSlopeTCrit: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>Confirm bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={0}
                      value={params.maSlopeConfirmBars ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeConfirmBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Min bars between</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={0}
                      value={params.maSlopeMinBarsBetween ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeMinBarsBetween: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Trend filter</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeTrendFilter ?? "off"}
                      onValueChange={(v) => setParams({ ...params, maSlopeTrendFilter: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">off</SelectItem>
                        <SelectItem value="counter">counter</SelectItem>
                        <SelectItem value="with">with</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="ma-slope-detect-curvature"
                        checked={params.maSlopeDetectCurvature ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, maSlopeDetectCurvature: !!checked })
                        }
                      />
                      <Label htmlFor="ma-slope-detect-curvature">Detect curvature</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "slope_level" && (
                  <>
                    <Field>
                      <FieldLabel>Comparison</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.maSlopeOperator ?? ">"}
                          onValueChange={(v) =>
                            setParams({ ...params, maSlopeOperator: v })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((op) => (
                              <SelectItem key={op.value} value={op.value}>
                                {op.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.maSlopeOperator ?? ">") === "between"
                          ? "Lower bound (bps)"
                          : "Slope level (bps)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.maSlopeLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maSlopeLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.maSlopeOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (bps)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.maSlopeLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                maSlopeLevel2: e.target.value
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

            {category === "kalman" && (
              <>
                <Field>
                  <FieldLabel>Sharpness</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={1}
                      max={100}
                      value={params.kalmanSharp ?? 25}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          kalmanSharp: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Filter period (K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.kalmanKPeriod ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          kalmanKPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "vwap" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    value={params.vwapPeriod ?? 20}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        vwapPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "keltner" && (
              <>
                <Field>
                  <FieldLabel>MA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.keltnerPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerPeriod: e.target.value ? Number(e.target.value) : undefined,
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
                      value={params.keltnerMult ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerMult: e.target.value ? Number(e.target.value) : undefined,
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
                      max={100}
                      value={params.keltnerAtrPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerAtrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "trix" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.trixPeriod ?? 15}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          trixPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "trix_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.trixOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, trixOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.trixOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.001"
                          value={params.trixLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              trixLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.trixOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.001"
                            value={params.trixLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                trixLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "ppo" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ppoFast ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ppoFast: e.target.value ? Number(e.target.value) : undefined,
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
                      max={200}
                      value={params.ppoSlow ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ppoSlow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "ppo_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ppoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ppoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ppoOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.ppoLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ppoLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ppoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.ppoLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ppoLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "ult_osc" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ultP1 ?? 7}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP1: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Medium period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ultP2 ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP2: e.target.value ? Number(e.target.value) : undefined,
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
                      max={200}
                      value={params.ultP3 ?? 28}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP3: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "ult_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ultOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ultOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ultOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.ultLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ultLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ultOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.ultLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ultLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "cmf" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.cmfPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cmfPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cmf_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cmfOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cmfOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cmfOperator ?? ">") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.cmfLevel ?? 0.1}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cmfLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cmfOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.cmfLevel2 ?? 0.1}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cmfLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "chaikin_osc" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.chaikinFast ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          chaikinFast: e.target.value ? Number(e.target.value) : undefined,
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
                      max={200}
                      value={params.chaikinSlow ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          chaikinSlow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "vortex" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={params.vortexPeriod ?? 14}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        vortexPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "choppiness" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.choppinessPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          choppinessPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "chop_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.chopOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, chopOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.chopOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.chopLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              chopLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.chopOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.chopLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                chopLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "fisher" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.fisherPeriod ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          fisherPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "fisher_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.fisherOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, fisherOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.fisherOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.fisherLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              fisherLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.fisherOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.fisherLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                fisherLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "connors_rsi" && (
              <>
                <Field>
                  <FieldLabel>RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.connorsRsiP ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsRsiP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Streak RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.connorsStreakP ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsStreakP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Rank period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.connorsRankP ?? 100}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsRankP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "connors_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.connorsOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, connorsOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.connorsOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.connorsLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              connorsLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.connorsOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.connorsLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                connorsLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "adx" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.adxPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          adxPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "adx_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.adxOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, adxOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.adxOperator ?? ">") === "between" ? "Lower bound (0–100)" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.adxLevel ?? 25}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              adxLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.adxOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.adxLevel2 ?? 25}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                adxLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "stochastic" && (
              <>
                <Field>
                  <FieldLabel>%K period (fast K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.stochFastK ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochFastK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%K smoothing (slow K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.stochSlowK ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochSlowK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D smoothing (slow D)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.stochSlowD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochSlowD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "k_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.stochOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, stochOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.stochOperator ?? ">") === "between" ? "Lower bound (0–100)" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.stochLevel ?? 80}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              stochLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.stochOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.stochLevel2 ?? 80}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                stochLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "mfi" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.mfiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          mfiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "mfi_level" && (
                  <Field>
                    <FieldLabel>Operator</FieldLabel>
                    <FieldContent>
                      <Select
                        value={params.mfiOperator ?? ">"}
                        onValueChange={(v) => setParams({ ...params, mfiOperator: v })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INDICATOR_OPERATORS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldContent>
                  </Field>
                )}
                {(type === "mfi_level" || type === "cross_above_level" || type === "cross_below_level") && (
                  <Field>
                    <FieldLabel>
                      {type === "mfi_level" && (params.mfiOperator ?? ">") === "between"
                        ? "Lower bound (0–100)"
                        : "Level (0–100)"}
                    </FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={params.mfiLevel ?? 80}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            mfiLevel: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "mfi_level" && (params.mfiOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound (0–100)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={params.mfiLevel2 ?? 80}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            mfiLevel2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "cmo" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.cmoPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cmoPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cmo_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cmoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cmoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cmoOperator ?? ">") === "between" ? "Lower bound (−100–100)" : "Level (−100–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={-100}
                          max={100}
                          value={params.cmoLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cmoLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cmoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (−100–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={-100}
                            max={100}
                            value={params.cmoLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cmoLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "momentum" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.momPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          momPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "mom_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.momOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, momOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.momOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.momLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              momLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.momOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.momLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                momLevel2: e.target.value ? Number(e.target.value) : undefined,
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

            {category === "aroon" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.aroonPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          aroonPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "aroon_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.aroonOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, aroonOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.aroonOperator ?? ">") === "between" ? "Lower bound (−100–100)" : "Level (−100–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={-100}
                          max={100}
                          value={params.aroonLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              aroonLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.aroonOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (−100–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={-100}
                            max={100}
                            value={params.aroonLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                aroonLevel2: e.target.value ? Number(e.target.value) : undefined,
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
                        {INDICATOR_CATEGORY_OPERATORS.map((opt) => (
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
