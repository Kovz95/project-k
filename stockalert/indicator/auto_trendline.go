package indicator

import (
	"math"
)

// Auto Trendline — single-timeframe port of the Pine v5 "Auto Trendline MTF
// [DojiEmoji]" script.
//
// The original is a drawing indicator: it finds pivot highs/lows (fractals) and
// projects two trendlines — a resistance line through the last two pivot highs
// and a support line through the last two pivot lows — then signals when price
// crosses them. Since the evaluator only consumes numeric []float64 series, this
// port computes the projected y-value of each trendline as a series (yUp / yDn)
// plus 0/1 pulse series for break / cross / line-redraw events.
//
// v1 is single-timeframe: lines are computed on the alert's evaluation
// timeframe and slope is measured against the bar index (evenly spaced) rather
// than time-ms. Pivot length n defaults to 8 (param "length").

// computeAutoTrendline performs one left→right pass over the bars, maintaining
// the last two confirmed pivot highs and lows, and returns NaN-padded value
// series (yUp, yDn) plus 0/1 pulse series (newUp, newDn) marking the bar each
// new pivot is confirmed. Pivot detection is delegated to findPivotHighs /
// findPivotLows (see pivot.go); a pivot at bar index p is confirmed at bar p+n.
func computeAutoTrendline(data *OHLCV, n int) (yUp, yDn, newUp, newDn []float64) {
	length := data.Len()
	yUp = NaN(length)
	yDn = NaN(length)
	newUp = make([]float64, length)
	newDn = make([]float64, length)

	if n < 1 || length == 0 {
		return yUp, yDn, newUp, newDn
	}

	highs := findPivotHighs(data.High, n, n)
	lows := findPivotLows(data.Low, n, n)

	hi, li := 0, 0 // pointers into highs / lows (both are in ascending-index order)

	// Last two confirmed pivots of each type (newest = 1, prior = 2).
	idxUp1, idxUp2 := -1, -1
	priceUp1, priceUp2 := 0.0, 0.0
	idxDn1, idxDn2 := -1, -1
	priceDn1, priceDn2 := 0.0, 0.0
	haveUp, haveDn := 0, 0

	for i := 0; i < length; i++ {
		// Confirm any pivot highs whose confirmation bar (index+n) is this bar.
		for hi < len(highs) && highs[hi].index+n == i {
			idxUp2, priceUp2 = idxUp1, priceUp1
			idxUp1, priceUp1 = highs[hi].index, highs[hi].price
			if haveUp < 2 {
				haveUp++
			}
			newUp[i] = 1
			hi++
		}
		for li < len(lows) && lows[li].index+n == i {
			idxDn2, priceDn2 = idxDn1, priceDn1
			idxDn1, priceDn1 = lows[li].index, lows[li].price
			if haveDn < 2 {
				haveDn++
			}
			newDn[i] = 1
			li++
		}

		if haveUp >= 2 && idxUp1 != idxUp2 {
			slope := (priceUp1 - priceUp2) / float64(idxUp1-idxUp2)
			yUp[i] = priceUp1 + slope*float64(i-idxUp1)
		}
		if haveDn >= 2 && idxDn1 != idxDn2 {
			slope := (priceDn1 - priceDn2) / float64(idxDn1-idxDn2)
			yDn[i] = priceDn1 + slope*float64(i-idxDn1)
		}
	}

	return yUp, yDn, newUp, newDn
}

// crossUp returns a 0/1 series with 1 on bars where a crosses above b
// (a[i-1] <= b[i-1] && a[i] > b[i]). NaN inputs are treated as "no cross".
func crossUp(a, b []float64) []float64 {
	out := make([]float64, len(a))
	for i := 1; i < len(a); i++ {
		if math.IsNaN(a[i-1]) || math.IsNaN(b[i-1]) || math.IsNaN(a[i]) || math.IsNaN(b[i]) {
			continue
		}
		if a[i-1] <= b[i-1] && a[i] > b[i] {
			out[i] = 1
		}
	}
	return out
}

// crossDown returns a 0/1 series with 1 on bars where a crosses below b
// (a[i-1] >= b[i-1] && a[i] < b[i]). NaN inputs are treated as "no cross".
func crossDown(a, b []float64) []float64 {
	out := make([]float64, len(a))
	for i := 1; i < len(a); i++ {
		if math.IsNaN(a[i-1]) || math.IsNaN(b[i-1]) || math.IsNaN(a[i]) || math.IsNaN(b[i]) {
			continue
		}
		if a[i-1] >= b[i-1] && a[i] < b[i] {
			out[i] = 1
		}
	}
	return out
}

// orSeries returns a 0/1 series that is 1 wherever either input is non-zero.
func orSeries(a, b []float64) []float64 {
	out := make([]float64, len(a))
	for i := range a {
		if a[i] != 0 || b[i] != 0 {
			out[i] = 1
		}
	}
	return out
}

// AutoTrendlineUpper returns the projected resistance trendline value series.
func AutoTrendlineUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	yUp, _, _, _ := computeAutoTrendline(data, n)
	return yUp, nil
}

// AutoTrendlineLower returns the projected support trendline value series.
func AutoTrendlineLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, yDn, _, _ := computeAutoTrendline(data, n)
	return yDn, nil
}

// AutoTrendlineBreakUp returns 1 where Close crosses above the resistance line.
func AutoTrendlineBreakUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	yUp, _, _, _ := computeAutoTrendline(data, n)
	return crossUp(data.Close, yUp), nil
}

// AutoTrendlineBreakDown returns 1 where Close crosses below the support line.
func AutoTrendlineBreakDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, yDn, _, _ := computeAutoTrendline(data, n)
	return crossDown(data.Close, yDn), nil
}

// AutoTrendlineCrossUpper returns 1 where Close crosses the resistance line in
// either direction.
func AutoTrendlineCrossUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	yUp, _, _, _ := computeAutoTrendline(data, n)
	return orSeries(crossUp(data.Close, yUp), crossDown(data.Close, yUp)), nil
}

// AutoTrendlineCrossLower returns 1 where Close crosses the support line in
// either direction.
func AutoTrendlineCrossLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, yDn, _, _ := computeAutoTrendline(data, n)
	return orSeries(crossUp(data.Close, yDn), crossDown(data.Close, yDn)), nil
}

// AutoTrendlineCrossAny returns 1 where Close crosses either trendline in either
// direction.
func AutoTrendlineCrossAny(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	yUp, yDn, _, _ := computeAutoTrendline(data, n)
	upper := orSeries(crossUp(data.Close, yUp), crossDown(data.Close, yUp))
	lower := orSeries(crossUp(data.Close, yDn), crossDown(data.Close, yDn))
	return orSeries(upper, lower), nil
}

// AutoTrendlineResistanceChanged returns 1 on the bar a new pivot high is
// confirmed (the resistance line is redrawn).
func AutoTrendlineResistanceChanged(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, _, newUp, _ := computeAutoTrendline(data, n)
	return newUp, nil
}

// AutoTrendlineSupportChanged returns 1 on the bar a new pivot low is confirmed
// (the support line is redrawn).
func AutoTrendlineSupportChanged(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, _, _, newDn := computeAutoTrendline(data, n)
	return newDn, nil
}

// AutoTrendlineNew returns 1 on the bar either trendline is redrawn.
func AutoTrendlineNew(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	_, _, newUp, newDn := computeAutoTrendline(data, n)
	return orSeries(newUp, newDn), nil
}
