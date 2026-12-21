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
// It is Charts' Fractal Trendlines (indicator-gaps-plan.md step 4), number for number: Charts' n is the length here
// (10 by default there, 8 here). Since one-indicator-library step 8 part 2 Charts draws it from here: the record
// function auto_trendline_events gives the pivots and the crosses, which the door reads (reit-viz
// client/src/lib/engine/charts.ts computeFractalTrendlines, computeFractalCrosses). The parts both sides hold to:
//   - a pivot high at p is higher than each of the n bars on either side (strictly; a missing or infinite value at p,
//     or a missing one on either side, is no pivot), and is known at bar p+n;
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
// for lows. A NaN at p or among them is no pivot (every comparison with it is false), nor an infinite value at p, as
// in Charts.
func trendPivot(vals []float64, p, n int, high bool) bool {
	v := vals[p]
	if math.IsInf(v, 0) {
		return false
	}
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
	return walkAutoTrendline(data, n, nil)
}

// autoTrendlineEventsWidth is auto_trendline_events' row:
//   - a pivot: [0, its bar, the bar it is known at, its price, 1 for a high or -1 for a low];
//   - a cross: [1, its bar, kind (0 above the resistance line, 1 below it, 2 above the support line, 3 below it), the
//     close, NaN].
//
// In the walk's order: on each bar its pivots (high first), then its crosses (the resistance line's first).
const autoTrendlineEventsWidth = 5

// AutoTrendlineEvents is the record function auto_trendline_events: every pivot and cross of the walk the
// auto_trendline_* read, from which Charts draws its Fractal Trendlines. Param: length (8).
func AutoTrendlineEvents(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	var rows []float64
	walkAutoTrendline(data, paramInt(params, "length", 8), &rows)
	return rows, autoTrendlineEventsWidth, nil
}

// atLine is a side's line: through its last two pivots (have counts them, up to 2), measured from the newer one.
type atLine struct {
	x1, x2 int
	y1, y2 float64
	m      float64 // the slope, (y2-y1)/(x2-x1)
	have   int
}

func (l *atLine) confirm(p int, v float64) {
	l.x1, l.y1 = l.x2, l.y2
	l.x2, l.y2 = p, v
	if l.have < 2 {
		l.have++
	}
	l.m = (l.y2 - l.y1) / float64(l.x2-l.x1)
}

func (l *atLine) at(x int) float64 { return l.y2 + l.m*float64(x-l.x2) }

// crossOf says how the close crossed the line from bar i-1 to bar i, both read on the line as it stands at bar i: 1
// upward, 2 downward, 0 not.
func (l *atLine) crossOf(cPrev, cCur float64, i int) int {
	vPrev, vCur := l.at(i-1), l.at(i)
	if cPrev <= vPrev && cCur > vCur {
		return 1
	}
	if cPrev >= vPrev && cCur < vCur {
		return 2
	}
	return 0
}

// walkAutoTrendline is the pass. Asked for its events, it writes its pivots and crosses into them and makes no series.
func walkAutoTrendline(data *OHLCV, n int, events *[]float64) autoTrendline {
	length := data.Len()
	series := events == nil
	var r autoTrendline
	if series {
		r = autoTrendline{
			up: NaN(length), dn: NaN(length),
			newUp: make([]float64, length), newDn: make([]float64, length),
			upAbove: make([]float64, length), upBelow: make([]float64, length),
			dnAbove: make([]float64, length), dnBelow: make([]float64, length),
		}
	}
	if n < 1 || length == 0 {
		return r
	}
	high, low, close := data.High, data.Low, data.Close
	var hi, lo atLine
	for i := 0; i < length; i++ {
		if p := i - n; p >= n {
			if trendPivot(high, p, n, true) {
				hi.confirm(p, high[p])
				if series {
					r.newUp[i] = 1
				} else {
					*events = append(*events, 0, float64(p), float64(i), high[p], 1)
				}
			}
			if trendPivot(low, p, n, false) {
				lo.confirm(p, low[p])
				if series {
					r.newDn[i] = 1
				} else {
					*events = append(*events, 0, float64(p), float64(i), low[p], -1)
				}
			}
		}
		if series {
			if hi.have >= 2 {
				r.up[i] = hi.at(i)
			}
			if lo.have >= 2 {
				r.dn[i] = lo.at(i)
			}
		}
		if i < 1 || hi.have < 2 && lo.have < 2 {
			continue
		}
		cPrev, cCur := close[i-1], close[i]
		if !finite(cPrev) || !finite(cCur) {
			continue
		}
		// The resistance line's cross first (kinds 0 above it, 1 below it), then the support line's (2, 3).
		for side, l := range [2]*atLine{&hi, &lo} {
			if l.have < 2 {
				continue
			}
			c := l.crossOf(cPrev, cCur, i)
			if c == 0 {
				continue
			}
			if !series {
				*events = append(*events, 1, float64(i), float64(2*side+c-1), cCur, math.NaN())
				continue
			}
			switch 2*side + c - 1 {
			case 0:
				r.upAbove[i] = 1
			case 1:
				r.upBelow[i] = 1
			case 2:
				r.dnAbove[i] = 1
			default:
				r.dnBelow[i] = 1
			}
		}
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
