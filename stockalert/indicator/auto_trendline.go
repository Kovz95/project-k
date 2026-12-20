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
//
// It is Charts' Fractal Trendlines (reit-viz client/src/lib/fractalTrendlines.ts; indicator-gaps-plan.md step 4),
// number for number: Charts' n is the length here (10 by default there, 8 here). The parts both sides hold to:
//   - a pivot high at p is higher than each of the n bars on either side (strictly; a missing value on either side,
//     or at p, is no pivot), and is known at bar p+n;
//   - the line at bar i goes through the last two pivots known by i, measured from the newer one
//     (y2 + slope*(i-x2));
//   - a cross at bar i is the close changing side of the line as it stands at bar i, read at bar i-1 and at bar i.
//     On the bar a new pivot is confirmed that is the new line at both bars, never the old line at i-1 against the
//     new one at i (a redrawn line is no cross).

// autoTrendline is one pass's lines, pulses and crosses.
type autoTrendline struct {
	up, dn       []float64 // the resistance and support lines at each bar (NaN before two pivots)
	newUp, newDn []float64 // 1 on the bar a pivot high / low is confirmed
	// 1 on the bar the close crosses the resistance line upward / downward, and the support line upward / downward.
	upAbove, upBelow, dnAbove, dnBelow []float64
}

// trendPivot says whether bar p of vals is a pivot over n bars each side: above each of them for highs, below each
// for lows. A NaN at p or among them is no pivot (every comparison with it is false), as in Charts.
func trendPivot(vals []float64, p, n int, high bool) bool {
	v := vals[p]
	for k := 1; k <= n; k++ {
		a, b := vals[p-k], vals[p+k]
		if high {
			if !(v > a && v > b) {
				return false
			}
		} else if !(v < a && v < b) {
			return false
		}
	}
	return true
}

// computeAutoTrendline performs one left→right pass over the bars, keeping the last two confirmed pivot highs and
// lows. A pivot at bar p is confirmed at bar p+n.
func computeAutoTrendline(data *OHLCV, n int) autoTrendline {
	length := data.Len()
	r := autoTrendline{
		up: NaN(length), dn: NaN(length),
		newUp: make([]float64, length), newDn: make([]float64, length),
		upAbove: make([]float64, length), upBelow: make([]float64, length),
		dnAbove: make([]float64, length), dnBelow: make([]float64, length),
	}
	if n < 1 || length == 0 {
		return r
	}

	type line struct {
		x1, x2 int
		y1, y2 float64
		have   int // pivots seen, up to 2
	}
	at := func(l *line, x int) float64 {
		slope := (l.y2 - l.y1) / float64(l.x2-l.x1)
		return l.y2 + slope*float64(x-l.x2)
	}
	confirm := func(l *line, p int, v float64) {
		l.x1, l.y1 = l.x2, l.y2
		l.x2, l.y2 = p, v
		if l.have < 2 {
			l.have++
		}
	}
	cross := func(l *line, i int, above, below []float64) {
		if l.have < 2 || i < 1 {
			return
		}
		cPrev, cCur := data.Close[i-1], data.Close[i]
		vPrev, vCur := at(l, i-1), at(l, i)
		if math.IsNaN(cPrev) || math.IsNaN(cCur) || math.IsInf(cPrev, 0) || math.IsInf(cCur, 0) {
			return
		}
		if cPrev <= vPrev && cCur > vCur {
			above[i] = 1
		} else if cPrev >= vPrev && cCur < vCur {
			below[i] = 1
		}
	}

	var hi, lo line
	for i := 0; i < length; i++ {
		if p := i - n; p >= n {
			if trendPivot(data.High, p, n, true) {
				confirm(&hi, p, data.High[p])
				r.newUp[i] = 1
			}
			if trendPivot(data.Low, p, n, false) {
				confirm(&lo, p, data.Low[p])
				r.newDn[i] = 1
			}
		}
		if hi.have >= 2 {
			r.up[i] = at(&hi, i)
		}
		if lo.have >= 2 {
			r.dn[i] = at(&lo, i)
		}
		cross(&hi, i, r.upAbove, r.upBelow)
		cross(&lo, i, r.dnAbove, r.dnBelow)
	}
	return r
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
	return computeAutoTrendline(data, n).up, nil
}

// AutoTrendlineLower returns the projected support trendline value series.
func AutoTrendlineLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	return computeAutoTrendline(data, n).dn, nil
}

// AutoTrendlineBreakUp returns 1 where Close crosses above the resistance line.
func AutoTrendlineBreakUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	return computeAutoTrendline(data, n).upAbove, nil
}

// AutoTrendlineBreakDown returns 1 where Close crosses below the support line.
func AutoTrendlineBreakDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	return computeAutoTrendline(data, n).dnBelow, nil
}

// AutoTrendlineCrossUpper returns 1 where Close crosses the resistance line in
// either direction.
func AutoTrendlineCrossUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	r := computeAutoTrendline(data, n)
	return orSeries(r.upAbove, r.upBelow), nil
}

// AutoTrendlineCrossLower returns 1 where Close crosses the support line in
// either direction.
func AutoTrendlineCrossLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	r := computeAutoTrendline(data, n)
	return orSeries(r.dnAbove, r.dnBelow), nil
}

// AutoTrendlineCrossAny returns 1 where Close crosses either trendline in either
// direction.
func AutoTrendlineCrossAny(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	r := computeAutoTrendline(data, n)
	return orSeries(orSeries(r.upAbove, r.upBelow), orSeries(r.dnAbove, r.dnBelow)), nil
}

// AutoTrendlineResistanceChanged returns 1 on the bar a new pivot high is
// confirmed (the resistance line is redrawn).
func AutoTrendlineResistanceChanged(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	return computeAutoTrendline(data, n).newUp, nil
}

// AutoTrendlineSupportChanged returns 1 on the bar a new pivot low is confirmed
// (the support line is redrawn).
func AutoTrendlineSupportChanged(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	return computeAutoTrendline(data, n).newDn, nil
}

// AutoTrendlineNew returns 1 on the bar either trendline is redrawn.
func AutoTrendlineNew(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := paramInt(params, "length", 8)
	r := computeAutoTrendline(data, n)
	return orSeries(r.newUp, r.newDn), nil
}
