package indicator

import "math"

// A warm-up bar has no reading: math.NaN(), as IndicatorFunc says. go-talib writes 0 there instead, which a condition
// reads as a real value. Close > bbands(20, 2, type='upper') held on a new listing's first 19 bars, stoch_k(...) < 20
// on its first 8, and Ichimoku's cloud averaged a 0 into its first 25 bars. These helpers make the warm-up empty again
// (reit-viz/docs/indicator-set-parity-plan.md §5 step 4). HARSI keeps TA-Lib's warm-up, which Charts' "HARSI (alert
// version)" copies, and 59 live alerts read through harsi_flip; harsi_rsi's own line has none (HARSIRsi, step 5).

// blankFirst returns v with its first n values NaN. It works on a copy, because v may be shared.
func blankFirst(v []float64, n int) []float64 {
	n = min(n, len(v))
	if n <= 0 {
		return v
	}
	out := make([]float64, len(v))
	copy(out, v)
	for i := 0; i < n; i++ {
		out[i] = math.NaN()
	}
	return out
}

// leadingWarmup counts v's leading values that are go-talib's warm-up zeros or already NaN.
func leadingWarmup(v []float64) int {
	i := 0
	for i < len(v) && (v[i] == 0 || math.IsNaN(v[i])) {
		i++
	}
	return i
}

// emptyWarmup wraps a registered function whose warm-up is go-talib's zeros and whose readings are 0 only on a
// perfectly flat stretch (a price, a band, a spread, a slope or a deviation): its leading run of zeros becomes NaN.
// On a flat start that blanks the flat bars too, which reads as "no reading yet", the safe side.
//
// It wraps what the registry hands out, not the function, so code that calls the function itself (SlopeHMA calls
// HMA, the MACD S/R family the MACD line) keeps the numbers it was written against. Oscillators that sit at exactly 0
// (Stochastic, StochRSI, Aroon, MFI, momentum, CMO, the DIs) blank exactly TA-Lib's lookback instead (talib_ext.go),
// and Donchian and Ichimoku blank their channels where they are worked out (donchian.go).
func emptyWarmup(fn IndicatorFunc) IndicatorFunc {
	return func(data *OHLCV, params map[string]interface{}) ([]float64, error) {
		v, err := fn(data, params)
		if err != nil {
			return v, err
		}
		return blankFirst(v, leadingWarmup(v)), nil
	}
}

// LeadingNaN counts v's leading NaN values: how many bars a series has no reading for before its first one.
func LeadingNaN(v []float64) int {
	i := 0
	for i < len(v) && math.IsNaN(v[i]) {
		i++
	}
	return i
}
