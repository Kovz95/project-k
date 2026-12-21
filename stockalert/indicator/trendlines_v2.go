package indicator

import "math"

// Charts' Trendlines v2 (reit-viz client/src/lib/tvTrendlines.ts tvTrendlineReadings), read on each bar as it stands
// on that bar, number for number (indicator-gaps-plan.md step 6). Pivot highs and lows are confirmed `period` bars
// after they print (each bar between period bars on either side strictly lower or higher); the last `pivots` of each
// are kept. A support line joins a newer pivot low above an older one, a resistance line a newer pivot high below an
// older one, and it stands while no close has crossed it since the older pivot; for each newer pivot the oldest such
// partner wins, at most 3 lines a side. The walk only reads bars up to the one it is on, so it never looks ahead.
//   - trendlines_v2_break_up / _break_down: 1 on a bar whose close crossed a resistance (support) line drawn on the
//     bar before, else 0;
//   - trendlines_v2_support / _resistance: the nearest line on the bar, at that bar: the highest support line and
//     the lowest resistance line (no reading: none);
//   - trendlines_v2_support_pct / _resistance_pct: the close's distance to it, in % of the close.
//
// Params: period (20: Charts' Pivot period), pivots (3, 2 to 6: Charts' Pivots per side).

type tl2Line struct {
	support bool
	i1, i2  int
	p1, m   float64
}

func (l tl2Line) at(x int) float64 { return l.p1 + float64(l.m*float64(x-l.i1)) }

type tl2Key struct {
	support bool
	i1, i2  int
}

type tl2Reading struct {
	up, down bool
	sup, res float64
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

func trendlinesV2Rows(data *OHLCV, params map[string]interface{}) []tl2Reading {
	closes := data.Close
	n := len(closes)
	prd := int(math.Max(1, jsRound(paramFloat(params, "period", 20))))
	pp := int(math.Max(2, math.Min(6, jsRound(paramFloat(params, "pivots", 3)))))
	const maxLines = 3
	highs, lows := data.High, data.Low
	if len(highs) != n {
		highs = closes
	}
	if len(lows) != n {
		lows = closes
	}
	out := make([]tl2Reading, n)
	for i := range out {
		out[i] = tl2Reading{sup: math.NaN(), res: math.NaN()}
	}
	if n < 2*prd+1 {
		return out
	}
	isPivot := func(vals []float64, c int, high bool) bool {
		v := vals[c]
		if !finite(v) {
			return false
		}
		for j := c - prd; j <= c+prd; j++ {
			if j == c {
				continue
			}
			if high && !(vals[j] < v) || !high && !(vals[j] > v) {
				return false
			}
		}
		return true
	}
	crossed := func(support bool, close, v float64) bool {
		if !finite(close) || !finite(v) {
			return false
		}
		if support {
			return close < v
		}
		return close > v
	}
	validThrough := map[tl2Key]int{}
	isValid := func(l tl2Line, t int) bool {
		k := tl2Key{l.support, l.i1, l.i2}
		from := l.i1 + 1
		if c, ok := validThrough[k]; ok {
			if c == -1 {
				return false
			}
			from = c + 1
		}
		for x := from; x <= t; x++ {
			if crossed(l.support, closes[x], l.at(x)) {
				validThrough[k] = -1
				return false
			}
		}
		validThrough[k] = t
		return true
	}
	var recentH, recentL []int // newest first, at most pp
	var drawn []tl2Line
	rebuild := func(t int) {
		next := drawn[:0:0]
		for _, support := range []bool{true, false} {
			arr, vals := recentH, highs
			if support {
				arr, vals = recentL, lows
			}
			count := 0
			for p1 := 0; p1 <= pp-2 && p1 < len(arr); p1++ {
				if count >= maxLines {
					break
				}
				for p2 := pp - 1; p2 >= p1+1; p2-- {
					if p2 >= len(arr) {
						continue
					}
					iNew, iOld := arr[p1], arr[p2]
					vNew, vOld := vals[iNew], vals[iOld]
					if !finite(vNew) || !finite(vOld) {
						continue
					}
					if support && !(vNew > vOld) || !support && !(vNew < vOld) {
						continue
					}
					l := tl2Line{support: support, i1: iOld, i2: iNew, p1: vOld, m: (vNew - vOld) / float64(iNew-iOld)}
					if !isValid(l, t) {
						continue
					}
					next = append(next, l)
					count++
					break // the oldest valid partner wins (the longest span)
				}
			}
		}
		drawn = next
	}
	push := func(arr []int, c int) []int {
		arr = append([]int{c}, arr...)
		if len(arr) > pp {
			arr = arr[:pp]
		}
		return arr
	}
	for t := 0; t < n; t++ {
		r := &out[t]
		changed := false
		for _, l := range drawn {
			if !crossed(l.support, closes[t], l.at(t)) {
				continue
			}
			validThrough[tl2Key{l.support, l.i1, l.i2}] = -1
			changed = true
			if l.support {
				r.down = true
			} else {
				r.up = true
			}
		}
		if c := t - prd; c >= prd {
			if isPivot(highs, c, true) {
				recentH = push(recentH, c)
				changed = true
			}
			if isPivot(lows, c, false) {
				recentL = push(recentL, c)
				changed = true
			}
		}
		if changed {
			rebuild(t)
		}
		for _, l := range drawn {
			v := l.at(t)
			if l.support {
				if !(v <= r.sup) {
					r.sup = v
				}
			} else if !(v >= r.res) {
				r.res = v
			}
		}
	}
	return out
}

func trendlinesV2Read(data *OHLCV, params map[string]interface{}, f func(tl2Reading, float64) float64) ([]float64, error) {
	rows := trendlinesV2Rows(data, params)
	out := make([]float64, len(rows))
	for i, r := range rows {
		out[i] = f(r, data.Close[i])
	}
	return out, nil
}

func b01(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

// TrendlinesV2BreakUp is 1 on a bar whose close crossed a resistance line drawn on the bar before.
func TrendlinesV2BreakUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, _ float64) float64 { return b01(r.up) })
}

// TrendlinesV2BreakDown is 1 on a bar whose close crossed a support line drawn on the bar before.
func TrendlinesV2BreakDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, _ float64) float64 { return b01(r.down) })
}

// TrendlinesV2Support is the highest support line on the bar, at that bar.
func TrendlinesV2Support(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, _ float64) float64 { return r.sup })
}

// TrendlinesV2Resistance is the lowest resistance line on the bar, at that bar.
func TrendlinesV2Resistance(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, _ float64) float64 { return r.res })
}

func pctOfClose(d, close float64) float64 {
	if !finite(close) || close <= 0 {
		return math.NaN()
	}
	return d / close * 100
}

// TrendlinesV2SupportPct is how far the close is above that support line, in % of the close.
func TrendlinesV2SupportPct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, c float64) float64 { return pctOfClose(c-r.sup, c) })
}

// TrendlinesV2ResistancePct is how far the close is below that resistance line, in % of the close.
func TrendlinesV2ResistancePct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return trendlinesV2Read(data, params, func(r tl2Reading, c float64) float64 { return pctOfClose(r.res-c, c) })
}
