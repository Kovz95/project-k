package indicator

import (
	"fmt"
	"strings"
)

// IndicatorFunc computes an indicator from OHLCV data and returns a float64
// series. The params map holds parsed keyword arguments from the alert
// expression (e.g. {"timeperiod": 14, "input": "Close"}).
//
// The returned slice must have the same length as the OHLCV input. Leading
// values that cannot be computed should be math.NaN().
type IndicatorFunc func(data *OHLCV, params map[string]interface{}) ([]float64, error)

// Registry maps lowercase indicator names to their compute functions.
type Registry struct {
	funcs map[string]IndicatorFunc
}

// NewRegistry creates an empty Registry.
func NewRegistry() *Registry {
	return &Registry{funcs: make(map[string]IndicatorFunc)}
}

// Register adds an indicator function under the given name (stored lowercase).
func (r *Registry) Register(name string, fn IndicatorFunc) {
	r.funcs[strings.ToLower(name)] = fn
}

// Get looks up an indicator by name (case-insensitive).
func (r *Registry) Get(name string) (IndicatorFunc, bool) {
	fn, ok := r.funcs[strings.ToLower(name)]
	return fn, ok
}

// MustGet looks up an indicator by name and panics if not found.
func (r *Registry) MustGet(name string) IndicatorFunc {
	fn, ok := r.Get(name)
	if !ok {
		panic(fmt.Sprintf("indicator %q not registered", name))
	}
	return fn
}

// Names returns all registered indicator names (lowercase, sorted).
func (r *Registry) Names() []string {
	names := make([]string, 0, len(r.funcs))
	for k := range r.funcs {
		names = append(names, k)
	}
	return names
}

// NewDefaultRegistry creates a Registry pre-populated with all available indicators.
func NewDefaultRegistry() *Registry {
	r := newBaseRegistry()
	// A frozen price has no reading in a function that divides one movement by another (frozen.go).
	r.wrapFrozen()
	return r
}

// newBaseRegistry is every indicator as its function computes it, before the frozen-price rule.
func newBaseRegistry() *Registry {
	r := NewRegistry()

	// Basic indicators (go-talib wrappers)
	r.Register("sma", SMA)
	r.Register("ema", EMA)
	r.Register("rsi", RSI)
	r.Register("volume_ratio", VolumeRatio)
	r.Register("roc", ROC)
	r.Register("atr", ATR)
	r.Register("cci", CCI)
	r.Register("willr", WILLR)
	r.Register("ma_distance_pct", MADistancePct)

	// Additional TA-Lib (talib_ext.go)
	r.Register("adx", emptyWarmup(ADX))
	r.Register("stoch_k", StochK)
	r.Register("stoch_d", StochD)
	r.Register("slow_stoch_k", SlowStochK)
	r.Register("slow_stoch_d", SlowStochD)
	r.Register("stoch_rsi_k", StochRsiK)
	r.Register("stoch_rsi_d", StochRsiD)
	r.Register("obv", OBV)
	r.Register("mfi", MFI)
	r.Register("mom", Mom)
	r.Register("ad", Ad)
	// Medium priority: trend / volatility / slope
	r.Register("plus_di", PlusDI)
	r.Register("minus_di", MinusDI)
	r.Register("natr", emptyWarmup(Natr))
	r.Register("linear_reg_slope", emptyWarmup(LinearRegSlope))
	r.Register("linear_reg", emptyWarmup(LinearReg))
	r.Register("lsma", emptyWarmup(LSMA))
	r.Register("t3", T3)
	r.Register("slsma", SLSMA)
	r.Register("stddev", emptyWarmup(StdDev))
	r.Register("aroon_osc", AroonOsc)
	r.Register("aroon_up", AroonUp)
	r.Register("aroon_down", AroonDown)
	r.Register("cmo", Cmo)

	// Multi-output indicators
	r.Register("macd", emptyWarmup(MACD))
	r.Register("macd_line", emptyWarmup(MACDLine))
	r.Register("macd_signal", emptyWarmup(MACDSignal))
	r.Register("macd_histogram", emptyWarmup(MACDHistogram))
	r.Register("bbands", emptyWarmup(BBANDS))
	r.Register("sar", emptyWarmup(SAR))
	r.Register("sar_trend", SARTrend)

	// Advanced indicators
	r.Register("hma", HMA)
	r.Register("frama", FRAMA)
	r.Register("kama", KAMA)
	r.Register("ewo", EWO)
	r.Register("ma_spread_zscore", MASpreadZscore)
	r.Register("zscore", ZScore)
	r.Register("harsi_flip", HARSIFlip)
	r.Register("harsi_close", HARSIClose)
	r.Register("harsi_rsi", HARSIRsi)
	r.Register("harsi_ma", HARSIMa)
	r.Register("harsi_open", HARSIOpen)
	r.Register("harsi_high", HARSIHigh)
	r.Register("harsi_low", HARSILow)
	// Charts' HARSI (harsi_charts.go): the RSI of the Heikin-Ashi close
	r.Register("harsi_charts_rsi", HARSIChartsRsi)
	r.Register("harsi_charts_color", HARSIChartsColor)
	r.Register("harsi_charts_flip", HARSIChartsFlip)
	r.Register("harsi_charts_k", HARSIChartsK)
	r.Register("harsi_charts_d", HARSIChartsD)

	// Slope indicators
	r.Register("slope_sma", SlopeSMA)
	r.Register("slope_ema", SlopeEMA)
	r.Register("slope_hma", SlopeHMA)

	// Supertrend
	r.Register("supertrend", Supertrend)
	r.Register("supertrend_upper", SupertrendUpper)
	r.Register("supertrend_lower", SupertrendLower)
	r.Register("supertrend_line", SupertrendLine)

	// Ichimoku
	r.Register("ichimoku_conversion", IchimokuConversion)
	r.Register("ichimoku_base", IchimokuBase)
	r.Register("ichimoku_span_a", IchimokuSpanA)
	r.Register("ichimoku_span_b", IchimokuSpanB)
	r.Register("ichimoku_lagging", IchimokuLagging)
	r.Register("ichimoku_cloud_top", IchimokuCloudTop)
	r.Register("ichimoku_cloud_bottom", IchimokuCloudBottom)
	r.Register("ichimoku_cloud_signal", IchimokuCloudSignal)

	// Donchian
	r.Register("donchian_upper", DonchianUpper)
	r.Register("donchian_lower", DonchianLower)
	r.Register("donchian_basis", DonchianBasis)
	r.Register("donchian_width", DonchianWidth)
	r.Register("donchian_position", DonchianPosition)

	// Trend Magic
	r.Register("trend_magic", TrendMagic)
	r.Register("trend_magic_signal", TrendMagicSignal)

	// Kalman
	r.Register("kalman_roc_stoch", KalmanROCStoch)
	r.Register("kalman_roc_stoch_signal", KalmanROCStochSignal)
	r.Register("kalman_roc_stoch_crossover", KalmanROCStochCrossover)

	// OBV MACD
	r.Register("obv_macd", emptyWarmup(OBVMACD))
	r.Register("obv_macd_signal", OBVMACDSignal)

	// Pivot S/R
	r.Register("pivot_sr", PivotSR)
	r.Register("pivot_sr_crossover", PivotSRCrossover)
	r.Register("pivot_sr_proximity", PivotSRProximity)

	// MACD Support & Resistance (macd_sr.go)
	r.Register("macd_sr_line", MACDSRLine)
	r.Register("macd_sr_signal", MACDSRSignal)
	r.Register("macd_sr_support", MACDSRSupport)
	r.Register("macd_sr_resistance", MACDSRResistance)
	r.Register("macd_sr_support_dist", MACDSRSupportDist)
	r.Register("macd_sr_resistance_dist", MACDSRResistanceDist)
	r.Register("macd_sr_break_down", MACDSRBreakDown)
	r.Register("macd_sr_break_up", MACDSRBreakUp)
	r.Register("macd_sr_new_support", MACDSRNewSupport)
	r.Register("macd_sr_new_resistance", MACDSRNewResistance)
	r.Register("macd_sr_new_level", MACDSRNewLevel)
	r.Register("macd_sr_support_count", MACDSRSupportCount)
	r.Register("macd_sr_resistance_count", MACDSRResistanceCount)

	// Auto Trendline
	r.Register("auto_trendline_upper", AutoTrendlineUpper)
	r.Register("auto_trendline_lower", AutoTrendlineLower)
	r.Register("auto_trendline_break_up", AutoTrendlineBreakUp)
	r.Register("auto_trendline_break_down", AutoTrendlineBreakDown)
	r.Register("auto_trendline_cross_upper", AutoTrendlineCrossUpper)
	r.Register("auto_trendline_cross_lower", AutoTrendlineCrossLower)
	r.Register("auto_trendline_cross_any", AutoTrendlineCrossAny)
	r.Register("auto_trendline_resistance_changed", AutoTrendlineResistanceChanged)
	r.Register("auto_trendline_support_changed", AutoTrendlineSupportChanged)
	r.Register("auto_trendline_new", AutoTrendlineNew)

	// Custom (e.g. from TradingView / Pine Script — add more in indicator/custom.go)
	r.Register("my_smoothed_rsi", emptyWarmup(MySmoothedRSI))

	// MA Slope + Curvature
	r.Register("ma_slope_curve_ma", MaSlopeCurveMA)
	r.Register("ma_slope_curve_slope", MaSlopeCurveSlope)
	r.Register("ma_slope_curve_curve", MaSlopeCurveCurve)
	r.Register("ma_slope_curve_turn_up", MaSlopeCurveTurnUp)
	r.Register("ma_slope_curve_turn_dn", MaSlopeCurveTurnDn)
	r.Register("ma_slope_curve_bend_up", MaSlopeCurveBendUp)
	r.Register("ma_slope_curve_bend_dn", MaSlopeCurveBendDn)
	r.Register("ma_slope_curve_early_up", MaSlopeCurveEarlyUp)
	r.Register("ma_slope_curve_early_dn", MaSlopeCurveEarlyDn)

	// New moving averages (moving_averages_ext.go)
	r.Register("kalman", Kalman)
	r.Register("vwma", VWMA)
	r.Register("alma", ALMA)
	r.Register("zlema", ZLEMA)
	r.Register("vidya", VIDYA)
	r.Register("mcginley", McGinley)
	r.Register("dema", DEMA)
	r.Register("tema", TEMA)
	r.Register("wma", WMAIndicator) // WMA (the *OHLCV indicator); WMA name is a slice helper in types.go
	r.Register("trima", TRIMA)
	r.Register("rma", RMAIndicator)

	// New oscillators / volume-flow (oscillators_ext.go)
	r.Register("trix", TRIX)
	r.Register("ppo", PPO)
	r.Register("ult_osc", UltOsc)
	r.Register("cmf", CMF)
	r.Register("chaikin_osc", ChaikinOsc)
	r.Register("vortex_plus", VortexPlus)
	r.Register("vortex_minus", VortexMinus)
	r.Register("choppiness", Choppiness)
	r.Register("fisher", Fisher)
	r.Register("connors_rsi", ConnorsRSI)

	// New channels / VWAP (channels_ext.go)
	r.Register("vwap", VWAP)
	r.Register("anchored_vwap", AnchoredVWAP)
	r.Register("keltner_upper", KeltnerUpper)
	r.Register("keltner_middle", KeltnerMiddle)
	r.Register("keltner_lower", KeltnerLower)

	// Percent Rank + Percentile Bands (percentile_rank.go)
	r.Register("percent_rank", PercentRank)
	r.Register("percentile", Percentile)

	// Robust location/dispersion + distribution shape (rolling_stats.go)
	r.Register("rolling_median", RollingMedian)
	r.Register("mad", MAD)
	r.Register("robust_zscore", RobustZScore)
	r.Register("skew", Skewness)
	r.Register("kurtosis", Kurtosis)
	r.Register("winsor_zscore", WinsorZScore)
	r.Register("entropy", Entropy)

	// Ported from Charts, its numbers (charts_ports.go; reit-viz/docs/indicator-set-parity-plan.md step 8)
	r.Register("bb_percent_b", BBPercentB)
	r.Register("bb_width", BBWidth)
	r.Register("drawdown", Drawdown)
	r.Register("efficiency_ratio", EfficiencyRatio)
	r.Register("vhf", VHF)
	r.Register("minmax_norm", MinMaxNorm)
	r.Register("iqr_position", IQRPosition)
	r.Register("rank_roc", RankROC)
	r.Register("pctl_dispersion", PctlDispersion)
	r.Register("band_persistence", BandPersistence)
	r.Register("reg_slope", RegSlope)
	r.Register("reg_r2", RegR2)
	r.Register("reg_residual", RegResidual)
	r.Register("hurst", Hurst)
	r.Register("half_life", HalfLife)
	r.Register("autocorr", Autocorr)
	r.Register("trend_template", TrendTemplate)
	r.Register("frac_diff", FracDiff)

	// Charts' honest readings of its drawings (reit-viz/docs/indicator-gaps-plan.md step 4): Heikin-Ashi's candle
	// colour, flips and streak (heikin_ashi.go), and the Fibonacci swing's direction, depth and nearest level (fib.go)
	r.Register("ha_color", HAColor)
	r.Register("ha_flip", HAFlip)
	r.Register("ha_streak", HAStreak)
	r.Register("fib_direction", FibDirection)
	r.Register("fib_depth", FibDepth)
	r.Register("fib_nearest", FibNearest)
	// Charts' start-dependent tools (step 5): the CUSUM change points' alarms (cusum.go)
	r.Register("cusum_mean", CusumMean)
	r.Register("cusum_vol", CusumVol)
	// Bases, read as known on each bar (bases.go)
	r.Register("base_open", BaseOpen)
	r.Register("base_bars", BaseBars)
	r.Register("base_top_pct", BaseTopPct)
	r.Register("base_bottom_pct", BaseBottomPct)
	r.Register("base_break", BaseBreak)
	// HARSI MTF's own-history deciles (harsi_decile.go)
	r.Register("harsi_decile", HARSIDecile)
	r.Register("harsi_week_decile", HARSIWeekDecile)
	// Charts' Major Levels on each bar (major_levels.go)
	r.Register("major_support_pct", MajorSupportPct)
	r.Register("major_resistance_pct", MajorResistancePct)
	r.Register("major_updown", MajorUpDown)
	// Charts' Kalman Trend with a trailing noise estimate (kalman_trend.go)
	r.Register("kalman_trend", KalmanTrend)
	r.Register("kalman_trend_upper", KalmanTrendUpper)
	r.Register("kalman_trend_lower", KalmanTrendLower)
	r.Register("kalman_trend_slope", KalmanTrendSlope)
	// Charts' Trendlines v2 on each bar (trendlines_v2.go)
	r.Register("trendlines_v2_break_up", TrendlinesV2BreakUp)
	r.Register("trendlines_v2_break_down", TrendlinesV2BreakDown)
	r.Register("trendlines_v2_support", TrendlinesV2Support)
	r.Register("trendlines_v2_resistance", TrendlinesV2Resistance)
	r.Register("trendlines_v2_support_pct", TrendlinesV2SupportPct)
	r.Register("trendlines_v2_resistance_pct", TrendlinesV2ResistancePct)

	// Generic transforms (transforms.go) — operate on any nested indicator/column
	r.Register("crossover", Crossover)
	r.Register("crossunder", Crossunder)
	r.Register("cross", Cross)
	r.Register("rising", Rising)
	r.Register("falling", Falling)
	r.Register("change", Change)
	r.Register("highest", Highest)
	r.Register("lowest", Lowest)
	r.Register("slope", Slope)
	r.Register("bars_since", BarsSince)
	r.Register("streak", Streak)
	r.Register("abs", Abs)
	// Convergence family (converge.go): is A approaching B, and how soon?
	r.Register("gap", Gap)
	r.Register("gap_pct", GapPct)
	r.Register("converging", Converging)
	r.Register("bars_to_cross", BarsToCross)
	r.Register("relative_gap", RelativeGap)

	// Price response vs the stock's own history (response_analog.go)
	r.Register("ind_response_pctile", IndResponsePctile)
	r.Register("ind_response_ratio", IndResponseRatio)
	r.Register("ind_leg_price_pct", IndLegPricePct)
	r.Register("ind_leg_move", IndLegMove)
	r.Register("ind_leg_bars", IndLegBars)
	r.Register("ind_leg_dir", IndLegDir)
	r.Register("ind_leg_analogs", IndLegAnalogs)

	// Tier-3 base indicators (tier3_indicators.go)
	r.Register("coppock", Coppock)
	r.Register("elder_bull", ElderBull)
	r.Register("elder_bear", ElderBear)
	r.Register("klinger", Klinger)
	r.Register("klinger_signal", KlingerSignal)
	r.Register("hist_vol", HistVol)
	r.Register("squeeze_on", SqueezeOn)
	r.Register("squeeze_off", SqueezeOff)
	r.Register("squeeze_momentum", SqueezeMomentum)

	// Tom DeMark oscillators (tom_demark.go)
	r.Register("td_demarker", TDDeMarker)
	r.Register("td_rei", TDREI)

	// Tom DeMark Sequential + TDST (tom_demark_sequential.go)
	r.Register("td_setup", TDSetup)
	r.Register("td_countdown", TDCountdown)
	r.Register("td_perfection", TDPerfection)
	r.Register("tdst_resistance", TDSTResistance)
	r.Register("tdst_support", TDSTSupport)

	// Tom DeMark Combo (tom_demark_combo.go)
	r.Register("td_combo", TDCombo)

	// A workbook name's valuation on the bars, from what viz sends (valuation.go)
	r.Register("valuation", Valuation)

	return r
}

// --- Parameter helpers ---

// paramInt extracts an int parameter with a default value.
func paramInt(params map[string]interface{}, key string, def int) int {
	if v, ok := params[key]; ok {
		switch val := v.(type) {
		case int:
			return val
		case float64:
			return int(val)
		case int64:
			return int(val)
		}
	}
	return def
}

// paramFloat extracts a float64 parameter with a default value.
func paramFloat(params map[string]interface{}, key string, def float64) float64 {
	if v, ok := params[key]; ok {
		switch val := v.(type) {
		case float64:
			return val
		case int:
			return float64(val)
		case int64:
			return float64(val)
		}
	}
	return def
}

// paramString extracts a string parameter with a default value.
func paramString(params map[string]interface{}, key string, def string) string {
	if v, ok := params[key]; ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return def
}

// paramChoice reads a keyword that takes one of a few words (`filter='off'`), case ignored. Unlike paramString, a
// value of another kind (a number, or a bare True / False, which the parser reads as a bool) is an error, not the
// default: the keyword was given and would otherwise be dropped without a word.
func paramChoice(params map[string]interface{}, key, def string, allowed ...string) (string, error) {
	v, ok := params[key]
	if !ok {
		return def, nil
	}
	s, isString := v.(string)
	s = strings.ToLower(strings.TrimSpace(s))
	for _, a := range allowed {
		if isString && s == a {
			return s, nil
		}
	}
	return "", fmt.Errorf("%s must be '%s', got %v", key, strings.Join(allowed, "' or '"), v)
}

// paramBool extracts a bool parameter with a default value.
func paramBool(params map[string]interface{}, key string, def bool) bool {
	if v, ok := params[key]; ok {
		if b, ok := v.(bool); ok {
			return b
		}
	}
	return def
}

// resolveInput returns the price series to use based on the "input" parameter.
// If a pre-computed series was injected under "_computed_input" (from a nested
// indicator expression like sma(period=20, input=rsi(14))), that is returned first.
// Otherwise "input" is treated as a column name (Close, Open, High, Low, Volume).
func resolveInput(data *OHLCV, params map[string]interface{}) []float64 {
	if computed, ok := params["_computed_input"]; ok {
		if s, ok := computed.([]float64); ok {
			return s
		}
	}
	input := paramString(params, "input", "Close")
	col, err := data.Column(input)
	if err != nil {
		return data.Close
	}
	return col
}
