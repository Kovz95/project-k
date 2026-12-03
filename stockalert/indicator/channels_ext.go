// Package indicator: additional channel / VWAP indicators.
// New file — adds a rolling VWAP and Keltner Channel (upper/middle/lower).
// Standard contract: returned slice has len == len(data.Close); leading
// un-computable bars are math.NaN().
package indicator

import (
	"math"

	"github.com/markcheno/go-talib"
)

// VWAP computes a rolling Volume-Weighted Average Price over the period:
// sum(typicalPrice*volume, N) / sum(volume, N), typicalPrice = (H+L+C)/3.
// Params: timeperiod (int, default 20).
func VWAP(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	n := len(data.Close)
	tp := make([]float64, n)
	for i := 0; i < n; i++ {
		tp[i] = (data.High[i] + data.Low[i] + data.Close[i]) / 3
	}
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			continue
		}
		sumTPV, sumVol := 0.0, 0.0
		for j := i - period + 1; j <= i; j++ {
			sumTPV += tp[j] * data.Volume[j]
			sumVol += data.Volume[j]
		}
		if sumVol == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = sumTPV / sumVol
	}
	return out, nil
}

// keltnerLines computes the Keltner Channel: an EMA basis flanked by an ATR band.
// mid = EMA(Close, timeperiod); band = mult * ATR(H,L,C, atr_period).
// Params: timeperiod (int, 20), mult (float64, 2.0), atr_period (int, 10).
// Warmup bars (NaN in either the EMA or the ATR) yield NaN on all three lines.
func keltnerLines(data *OHLCV, params map[string]interface{}) (mid, upper, lower []float64) {
	period := paramInt(params, "timeperiod", 20)
	mult := paramFloat(params, "mult", 2.0)
	atrPeriod := paramInt(params, "atr_period", 10)

	mid = nanFillLeadingWarmup(talib.Ema(data.Close, period))
	atr := nanFillLeadingWarmup(talib.Atr(data.High, data.Low, data.Close, atrPeriod))

	n := len(mid)
	upper = make([]float64, n)
	lower = make([]float64, n)
	for i := 0; i < n; i++ {
		if math.IsNaN(mid[i]) || math.IsNaN(atr[i]) {
			mid[i] = math.NaN()
			upper[i] = math.NaN()
			lower[i] = math.NaN()
			continue
		}
		upper[i] = mid[i] + mult*atr[i]
		lower[i] = mid[i] - mult*atr[i]
	}
	return mid, upper, lower
}

// KeltnerUpper returns the upper Keltner Channel line.
// Params: timeperiod (int, 20), mult (float64, 2.0), atr_period (int, 10).
func KeltnerUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, upper, _ := keltnerLines(data, params)
	return upper, nil
}

// KeltnerMiddle returns the Keltner Channel basis (EMA of close).
// Params: timeperiod (int, 20), mult (float64, 2.0), atr_period (int, 10).
func KeltnerMiddle(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	mid, _, _ := keltnerLines(data, params)
	return mid, nil
}

// KeltnerLower returns the lower Keltner Channel line.
// Params: timeperiod (int, 20), mult (float64, 2.0), atr_period (int, 10).
func KeltnerLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, _, lower := keltnerLines(data, params)
	return lower, nil
}
