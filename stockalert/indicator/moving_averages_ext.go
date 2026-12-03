// Package indicator: additional moving-average implementations.
//
// This file adds a family of moving averages not otherwise exposed as
// first-class indicators: an adaptive Kalman filter (ported from kalman.go),
// volume-weighted (VWMA), Arnaud Legoux (ALMA), zero-lag EMA (ZLEMA),
// variable-index dynamic average (VIDYA), the McGinley Dynamic, and thin
// wrappers over the go-talib DEMA/TEMA/WMA/TRIMA functions.
//
// Every function obeys the indicator contract: it returns a slice the same
// length as data.Close, with leading un-computable positions set to
// math.NaN(). The price series is resolved with resolveInput so an "input"
// param (or a nested _computed_input series) is respected.

package indicator

import (
	"math"

	"github.com/markcheno/go-talib"
)

// Kalman applies a simple adaptive Kalman filter to the input series. It is the
// standalone MA form of the filter embedded in KalmanROCStoch: a position/
// velocity estimator that adapts its gain from the sharp/k_period tuning. It is
// fully defined from bar 0 (no warmup NaN) because the filter is seeded with
// the first sample.
//
// Params: sharp (float64, default 25), k_period (float64, default 1),
// input (string, default "Close").
func Kalman(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	sharp := paramFloat(params, "sharp", 25.0)
	kPeriod := paramFloat(params, "k_period", 1.0)
	return kalmanSeries(resolveInput(data, params), sharp, kPeriod), nil
}

// kalmanSeries is the slice-level Kalman filter (position/velocity estimator).
// Fully defined from bar 0. Shared by the Kalman indicator and MA dispatchers.
func kalmanSeries(src []float64, sharp, kPeriod float64) []float64 {
	n := len(src)
	out := make([]float64, n)
	if n == 0 {
		return out
	}
	vel := make([]float64, n)
	out[0] = src[0]
	for i := 1; i < n; i++ {
		dist := src[i] - out[i-1]
		e := out[i-1] + dist*math.Sqrt(sharp*kPeriod/100)
		vel[i] = vel[i-1] + dist*(kPeriod/100)
		out[i] = e + vel[i]
	}
	return out
}

// VWMA computes the Volume Weighted Moving Average: the sum of price*volume over
// the window divided by the sum of volume. Positions before the first full
// window, and any window whose total volume is zero, are NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func VWMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	return vwmaSeries(resolveInput(data, params), data.Volume, period), nil
}

// vwmaSeries is the slice-level VWMA. NaN before the first full window and for
// any window whose total volume is zero.
func vwmaSeries(src, vol []float64, period int) []float64 {
	n := len(src)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 || period <= 0 {
			out[i] = math.NaN()
			continue
		}
		var num, den float64
		for j := i - period + 1; j <= i; j++ {
			num += src[j] * vol[j]
			den += vol[j]
		}
		if den == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = num / den
	}
	return out
}

// ALMA computes the Arnaud Legoux Moving Average, a Gaussian-weighted average
// whose weights are shifted toward the most recent bar by offset and whose
// smoothness is controlled by sigma. Positions before the first full window are
// NaN.
//
// Params: timeperiod (int, default 9), offset (float64, default 0.85),
// sigma (float64, default 6), input (string, default "Close").
func ALMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window := paramInt(params, "timeperiod", 9)
	offset := paramFloat(params, "offset", 0.85)
	sigma := paramFloat(params, "sigma", 6.0)
	return almaSeries(resolveInput(data, params), window, offset, sigma), nil
}

// almaSeries is the slice-level Gaussian-weighted ALMA. NaN before the first
// full window.
func almaSeries(src []float64, window int, offset, sigma float64) []float64 {
	n := len(src)
	out := make([]float64, n)
	if window <= 0 || sigma == 0 {
		for i := range out {
			out[i] = math.NaN()
		}
		return out
	}

	m := offset * float64(window-1)
	s := float64(window) / sigma
	weights := make([]float64, window)
	var wsum float64
	for k := 0; k < window; k++ {
		diff := float64(k) - m
		weights[k] = math.Exp(-(diff * diff) / (2 * s * s))
		wsum += weights[k]
	}

	for i := 0; i < n; i++ {
		if i < window-1 || wsum == 0 {
			out[i] = math.NaN()
			continue
		}
		var acc float64
		for k := 0; k < window; k++ {
			acc += weights[k] * src[i-window+1+k]
		}
		out[i] = acc / wsum
	}
	return out
}

// ZLEMA computes the Zero-Lag Exponential Moving Average. It removes lag by
// EMA-smoothing a de-lagged series d[i] = 2*src[i] - src[i-lag], where
// lag = (period-1)/2. Positions before lag+period-1 are NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func ZLEMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	return zlemaSeries(resolveInput(data, params), period), nil
}

// zlemaSeries is the slice-level Zero-Lag EMA. NaN before lag+period-1.
func zlemaSeries(src []float64, period int) []float64 {
	n := len(src)
	out := make([]float64, n)
	if period <= 0 || n == 0 {
		for i := range out {
			out[i] = math.NaN()
		}
		return out
	}

	lag := (period - 1) / 2
	d := make([]float64, n)
	for i := 0; i < n; i++ {
		if i >= lag {
			d[i] = 2*src[i] - src[i-lag]
		} else {
			d[i] = src[i]
		}
	}

	ema := talib.Ema(d, period)
	warmup := lag + period - 1
	for i := 0; i < n; i++ {
		if i < warmup {
			out[i] = math.NaN()
		} else {
			out[i] = ema[i]
		}
	}
	return out
}

// VIDYA computes Tushar Chande's Variable Index Dynamic Average: an EMA whose
// effective smoothing factor is scaled each bar by the absolute Chande Momentum
// Oscillator, so it moves faster in trending markets and slower in quiet ones.
// The recursion is seeded at the first bar where CMO is valid (i == period);
// earlier positions are NaN.
//
// Params: timeperiod (int, default 14), input (string, default "Close").
func VIDYA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return vidyaSeries(resolveInput(data, params), period), nil
}

// vidyaSeries is the slice-level VIDYA (CMO-scaled adaptive EMA). NaN before the
// first valid CMO index (== period).
func vidyaSeries(src []float64, period int) []float64 {
	n := len(src)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if period <= 0 || n == 0 {
		return out
	}

	cmo := talib.Cmo(src, period)
	alpha := 2.0 / (float64(period) + 1.0)

	// go-talib zero-fills (not NaN-fills) the CMO warmup, so validity is keyed on
	// the index: the first valid CMO value is at i == period. Seed VIDYA there.
	seeded := false
	for i := period; i < n; i++ {
		if math.IsNaN(cmo[i]) {
			continue
		}
		if !seeded {
			out[i] = src[i]
			seeded = true
			continue
		}
		k := math.Abs(cmo[i]) / 100
		out[i] = alpha*k*src[i] + (1-alpha*k)*out[i-1]
	}
	return out
}

// McGinley computes the McGinley Dynamic, a smoothing line that automatically
// adjusts its speed to the market by dividing the correction term by a factor
// that grows when price diverges sharply from the line. It is fully defined
// from bar 0 (seeded with the first sample).
//
// Params: timeperiod (int, default 14), input (string, default "Close").
func McGinley(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return mcginleySeries(resolveInput(data, params), period), nil
}

// mcginleySeries is the slice-level McGinley Dynamic. Fully defined from bar 0.
func mcginleySeries(src []float64, period int) []float64 {
	n := len(src)
	out := make([]float64, n)
	if n == 0 {
		return out
	}
	out[0] = src[0]
	for i := 1; i < n; i++ {
		prev := out[i-1]
		if prev == 0 {
			out[i] = src[i]
			continue
		}
		out[i] = prev + (src[i]-prev)/(float64(period)*math.Pow(src[i]/prev, 4))
	}
	return out
}

// DEMA computes the Double Exponential Moving Average via go-talib. Leading
// warmup positions (zero-filled by go-talib) are converted to NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func DEMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	// Computed nested input carries leading NaN; talib.Dema is poisoned by it.
	if _, ok := params["_computed_input"]; ok {
		return nanAwareDEMA(input, period), nil
	}
	return nanFillLeadingWarmup(talib.Dema(input, period)), nil
}

// TEMA computes the Triple Exponential Moving Average via go-talib. Leading
// warmup positions (zero-filled by go-talib) are converted to NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func TEMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	// Computed nested input carries leading NaN; talib.Tema is poisoned by it.
	if _, ok := params["_computed_input"]; ok {
		return nanAwareTEMA(input, period), nil
	}
	return nanFillLeadingWarmup(talib.Tema(input, period)), nil
}

// WMAIndicator computes the Weighted Moving Average via go-talib as a
// first-class indicator. It is named WMAIndicator (not WMA) because the package
// already exports WMA(data []float64, period int) — a lower-level slice helper
// used by the MA dispatchers. Leading warmup positions are converted to NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func WMAIndicator(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	return nanFillLeadingWarmup(talib.Wma(input, period)), nil
}

// TRIMA computes the Triangular Moving Average via go-talib. Leading warmup
// positions (zero-filled by go-talib) are converted to NaN.
//
// Params: timeperiod (int, default 20), input (string, default "Close").
func TRIMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	return nanFillLeadingWarmup(talib.Trima(input, period)), nil
}
