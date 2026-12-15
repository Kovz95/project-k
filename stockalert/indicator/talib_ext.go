// Package indicator: additional go-talib wrappers (ADX, Stoch, StochRSI, OBV, MFI, Mom, Ad).
// See docs/TALIB_INDICATORS_ROADMAP.md for the full list of TA-Lib functions to expose.

package indicator

import (
	"math"

	"github.com/markcheno/go-talib"
)

// ADX computes Average Directional Index (trend strength, 0–100).
// Params: timeperiod (int, default 14).
func ADX(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return talib.Adx(data.High, data.Low, data.Close, period), nil
}

// These oscillators sit at exactly 0 often (Stochastic and StochRSI at the bottom of their range, Aroon with up and
// down level, MFI with no buying, momentum and CMO on an unchanged close, a DI with no move its way), so their
// warm-up is blanked to TA-Lib's lookback exactly, not up to their first non-zero value (warmup.go).

// stochLookback is TA-Lib's lookback for STOCH with SMA smoothing: the %K window, then each average's.
func stochLookback(fastK, slowK, slowD int) int {
	return (fastK - 1) + (slowK - 1) + (slowD - 1)
}

// StochK returns the Stochastic %K line.
// Params: fast_k_period (int, default 5), slow_k_period (int, default 3), slow_d_period (int, default 3).
func StochK(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	fastK := paramInt(params, "fast_k_period", 5)
	slowK := paramInt(params, "slow_k_period", 3)
	slowD := paramInt(params, "slow_d_period", 3)
	k, _ := talib.Stoch(data.High, data.Low, data.Close, fastK, slowK, talib.SMA, slowD, talib.SMA)
	return blankFirst(k, stochLookback(fastK, slowK, slowD)), nil
}

// StochD returns the Stochastic %D line (signal).
// Params: fast_k_period (int, default 5), slow_k_period (int, default 3), slow_d_period (int, default 3).
func StochD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	fastK := paramInt(params, "fast_k_period", 5)
	slowK := paramInt(params, "slow_k_period", 3)
	slowD := paramInt(params, "slow_d_period", 3)
	_, d := talib.Stoch(data.High, data.Low, data.Close, fastK, slowK, talib.SMA, slowD, talib.SMA)
	return blankFirst(d, stochLookback(fastK, slowK, slowD)), nil
}

// SlowStochK returns the Slow Stochastic %K line, matching Pine Script's Slow Stochastic study:
//
//	k = sma(stoch(close, high, low, smoothK), 3)
//
// Params: smooth_k (int, default 14) — stochastic lookback period; smooth_d (int, default 3) — %D signal period.
// The inner K smoothing is fixed at 3 to match the standard slow stochastic definition.
func SlowStochK(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	smoothK := paramInt(params, "smooth_k", 14)
	smoothD := paramInt(params, "smooth_d", 3)
	k, _ := talib.Stoch(data.High, data.Low, data.Close, smoothK, 3, talib.SMA, smoothD, talib.SMA)
	return blankFirst(k, stochLookback(smoothK, 3, smoothD)), nil
}

// SlowStochD returns the Slow Stochastic %D line (signal), matching Pine Script's Slow Stochastic study:
//
//	d = sma(k, smoothD)
//
// Params: smooth_k (int, default 14) — stochastic lookback period; smooth_d (int, default 3) — %D signal period.
func SlowStochD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	smoothK := paramInt(params, "smooth_k", 14)
	smoothD := paramInt(params, "smooth_d", 3)
	_, d := talib.Stoch(data.High, data.Low, data.Close, smoothK, 3, talib.SMA, smoothD, talib.SMA)
	return blankFirst(d, stochLookback(smoothK, 3, smoothD)), nil
}

// StochRsiK returns the Stochastic RSI %K line.
// Params: timeperiod (int, default 14), fast_k_period (int, default 5), fast_d_period (int, default 3).
func StochRsiK(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	fastK := paramInt(params, "fast_k_period", 5)
	fastD := paramInt(params, "fast_d_period", 3)
	k, _ := talib.StochRsi(data.Close, period, fastK, fastD, talib.SMA)
	return blankFirst(k, period+stochLookback(fastK, 1, fastD)), nil
}

// StochRsiD returns the Stochastic RSI %D line.
// Params: timeperiod (int, default 14), fast_k_period (int, default 5), fast_d_period (int, default 3).
func StochRsiD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	fastK := paramInt(params, "fast_k_period", 5)
	fastD := paramInt(params, "fast_d_period", 3)
	_, d := talib.StochRsi(data.Close, period, fastK, fastD, talib.SMA)
	return blankFirst(d, period+stochLookback(fastK, 1, fastD)), nil
}

// OBV computes On Balance Volume.
// No params (uses close and volume).
func OBV(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return talib.Obv(data.Close, data.Volume), nil
}

// MFI computes Money Flow Index (volume-weighted RSI-like, 0–100).
// Params: timeperiod (int, default 14).
func MFI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return blankFirst(talib.Mfi(data.High, data.Low, data.Close, data.Volume, period), period), nil
}

// Mom computes Momentum (close - close[n]).
// Params: timeperiod (int, default 10).
func Mom(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 10)
	input := resolveInput(data, params)
	return blankFirst(talib.Mom(input, period), period), nil
}

// Ad computes Accumulation/Distribution line.
// No params.
func Ad(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return talib.Ad(data.High, data.Low, data.Close, data.Volume), nil
}

// --- Medium priority: trend / volatility / slope ---

// PlusDI returns the Plus Directional Indicator (+DI, part of ADX system).
// Params: timeperiod (int, default 14).
func PlusDI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return blankFirst(talib.PlusDI(data.High, data.Low, data.Close, period), period), nil
}

// MinusDI returns the Minus Directional Indicator (-DI, part of ADX system).
// Params: timeperiod (int, default 14).
func MinusDI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return blankFirst(talib.MinusDI(data.High, data.Low, data.Close, period), period), nil
}

// Natr returns the Normalized Average True Range (ATR as percentage of close).
// Params: timeperiod (int, default 14).
func Natr(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return talib.Natr(data.High, data.Low, data.Close, period), nil
}

// LinearRegSlope returns the slope of the linear regression line over the period.
// Params: timeperiod (int, default 14), input (string, default "Close").
func LinearRegSlope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	input := resolveInput(data, params)
	return talib.LinearRegSlope(input, period), nil
}

// LinearReg returns the linear regression value over the period.
// Params: timeperiod (int, default 14), input (string, default "Close").
func LinearReg(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	input := resolveInput(data, params)
	return talib.LinearReg(input, period), nil
}

// T3 returns the Tillson T3 Moving Average.
// Default source is HLCC4 = (High + Low + 2*Close) / 4, matching the original Pine Script.
// Params: length (int, default 8), vfactor (float64, default 0.7), input (string, default "HLCC4").
func T3(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 8)
	vFactor := paramFloat(params, "vfactor", 0.7)
	var input []float64
	if _, hasComputed := params["_computed_input"]; hasComputed {
		input = resolveInput(data, params)
	} else {
		srcName := paramString(params, "input", "HLCC4")
		col, err := data.Column(srcName)
		if err != nil {
			return nil, err
		}
		input = col
	}
	return t3Series(input, length, vFactor), nil
}

// t3Series is TA-Lib's T3 with its warm-up empty. go-talib fills the bars before 6×(length−1) with zeros, which a
// condition reads as an average of 0 (so Close > t3 held there), and panics on fewer bars than that, which made an
// alert on a short history an error. Charts draws the same line (reit-viz/client/src/lib/maEngine.ts t3Series).
func t3Series(src []float64, length int, vFactor float64) []float64 {
	lookback := 6 * (length - 1)
	if length < 1 || len(src) <= lookback {
		return nanSliceF(len(src))
	}
	out := talib.T3(src, length, vFactor)
	for i := 0; i < lookback; i++ {
		out[i] = math.NaN()
	}
	return out
}

// LSMA returns the Least Squares Moving Average (linear regression endpoint).
// Equivalent to ta.linreg(src, length, offset) in Pine Script.
// Params: length (int, default 25), offset (int, default 0), input (string, default "Close").
func LSMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 25)
	offset := paramInt(params, "offset", 0)
	input := resolveInput(data, params)
	result := talib.LinearReg(input, length)
	if offset != 0 {
		result = Shift(result, offset)
	}
	return result, nil
}

// SLSMA returns the Smooth LSMA — a double-pass linear regression (linreg of linreg).
// Equivalent to: lsma = linreg(src, length, offset); slsma = linreg(lsma, length, offset).
// Params: length (int, default 21), offset (int, default 0), input (string, default "Close").
func SLSMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 21)
	offset := paramInt(params, "offset", 0)
	input := resolveInput(data, params)
	lsma := talib.LinearReg(input, length)
	if offset != 0 {
		lsma = Shift(lsma, offset)
	}
	slsma := talib.LinearReg(lsma, length)
	if offset != 0 {
		slsma = Shift(slsma, offset)
	}
	// A regression of a regression: the outer one's windows hold the inner one's warm-up zeros until bar 2(n−1), and
	// each shift moves that by offset (warmup.go).
	return blankFirst(slsma, 2*(length-1)+2*offset), nil
}

// StdDev returns the rolling standard deviation over the period.
// Params: timeperiod (int, default 20), nb_dev (float64, default 1.0), input (string, default "Close").
func StdDev(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	nbDev := paramFloat(params, "nb_dev", 1.0)
	input := resolveInput(data, params)
	return talib.StdDev(input, period, nbDev), nil
}

// AroonOsc returns the Aroon Oscillator (Aroon Up - Aroon Down).
// Params: timeperiod (int, default 14).
func AroonOsc(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return blankFirst(talib.AroonOsc(data.High, data.Low, period), period), nil
}

// Cmo returns the Chande Momentum Oscillator.
// Params: timeperiod (int, default 14), input (string, default "Close").
func Cmo(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	input := resolveInput(data, params)
	return blankFirst(talib.Cmo(input, period), period), nil
}
