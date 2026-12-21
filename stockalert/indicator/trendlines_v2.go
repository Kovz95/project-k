package indicator

import "math"

// Charts' Trendlines v2, read on each bar as it stands on that bar (indicator-gaps-plan.md step 6). Since
// one-indicator-library step 8 part 2 Charts draws it from here: the record function trendlines_v2_lines gives its
// pivots, its breaks and the lines it draws on the last bar, which the door reads (reit-viz
// client/src/lib/engine/charts.ts computeTvTrendlines). Pivot highs and lows are confirmed `period` bars
// after they print (each bar between period bars on either side strictly lower or higher); the last `pivots` of each
// are kept. A support line joins a newer pivot low above an older one, a resistance line a newer pivot high below an
// older one, and it stands while no close has crossed it since the older pivot; for each newer pivot the oldest such
// partner wins, at most max_lines a side. The walk only reads bars up to the one it is on, so it never looks ahead.
//   - trendlines_v2_break_up / _break_down: 1 on a bar whose close crossed a resistance (support) line drawn on the
//     bar before, else 0;
//   - trendlines_v2_support / _resistance: the nearest line on the bar, at that bar: the highest support line and
//     the lowest resistance line (no reading: none);
//   - trendlines_v2_support_pct / _resistance_pct: the close's distance to it, in % of the close.
//
// Params: period (20: Charts' Pivot period), pivots (3, 2 to 6: Charts' Pivots per side), max_lines (3: Lines per
// side) and tol (0: how far beyond a line, as a share of its price, a close must be to cross it).

type tl2Line struct {
	support bool
	i1, i2  int
	p1, m   float64
	p2      float64
	drawnAt int // the first bar the line was drawn on
	a, d    int // its older pivot's place among its side's pivots, and how many pivots on the newer one is
}

func (l tl2Line) at(x int) float64 { return l.p1 + float64(l.m*float64(x-l.i1)) }

// tl2Side is one side's pivots: each confirmed pivot's bar, oldest first, and for each the line from it to each of the
// next pivots (at most 5 on): the next bar to check it on (0: not checked yet), or -1 once a close crossed it.
type tl2Side struct {
	bars  []int
	valid [][6]int
}

type tl2Reading struct {
	up, down bool
	sup, res float64
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

func trendlinesV2Rows(data *OHLCV, params map[string]interface{}) []tl2Reading {
	out := make([]tl2Reading, data.Len())
	for i := range out {
		out[i] = tl2Reading{sup: math.NaN(), res: math.NaN()}
	}
	trendlinesV2Walk(data, params, tl2Watch{bar: func(t int, drawn []tl2Line, up, down bool) {
		r := &out[t]
		r.up, r.down = up, down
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
	}})
	return out
}

// tl2Watch is what a caller of the walk is told: each bar's lines and breaks, each confirmed pivot, each broken line.
type tl2Watch struct {
	bar   func(t int, drawn []tl2Line, up, down bool)
	pivot func(c, t int, high bool)
	broke func(t int, l tl2Line)
}

// trendlinesV2Walk is the walk; it returns the lines drawn on the last bar.
func trendlinesV2Walk(data *OHLCV, params map[string]interface{}, w tl2Watch) []tl2Line {
	closes := data.Close
	n := len(closes)
	prd := int(math.Max(1, jsRound(paramFloat(params, "period", 20))))
	pp := int(math.Max(2, math.Min(6, jsRound(paramFloat(params, "pivots", 3)))))
	maxLines := int(math.Max(1, jsRound(paramFloat(params, "max_lines", 3))))
	tol := math.Max(0, paramFloat(params, "tol", 0))
	highs, lows := data.High, data.Low
	if len(highs) != n {
		highs = closes
	}
	if len(lows) != n {
		lows = closes
	}
	if n < 2*prd+1 {
		if w.bar != nil {
			for t := 0; t < n; t++ {
				w.bar(t, nil, false, false)
			}
		}
		return nil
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
		band := float64(math.Abs(v) * tol) // 0 by default: any close beyond the line
		if support {
			return close < v-band
		}
		return close > v+band
	}
	var hi, lo tl2Side
	sideOf := func(support bool) *tl2Side {
		if support {
			return &lo
		}
		return &hi
	}
	isValid := func(sd *tl2Side, l tl2Line, t int) bool {
		v := &sd.valid[l.a][l.d]
		if *v == -1 {
			return false
		}
		from := l.i1 + 1
		if *v > 0 {
			from = *v
		}
		for x := from; x <= t; x++ {
			if crossed(l.support, closes[x], l.at(x)) {
				*v = -1
				return false
			}
		}
		*v = t + 1
		return true
	}
	// The lines drawn on the bar, and the other buffer the next set is built in.
	drawn, spare := make([]tl2Line, 0, 2*maxLines), make([]tl2Line, 0, 2*maxLines)
	rebuild := func(t int) {
		next := spare[:0]
		since := func(l tl2Line) int { // a line drawn on the bar before keeps its first bar
			for _, d := range drawn {
				if d.support == l.support && d.i1 == l.i1 && d.i2 == l.i2 {
					return d.drawnAt
				}
			}
			return t
		}
		for _, support := range [2]bool{true, false} {
			sd, vals := sideOf(support), highs
			if support {
				vals = lows
			}
			cnt := len(sd.bars)
			recent := min(cnt, pp) // the last pp pivots, newest first: the p-th is pivot cnt-1-p
			count := 0
			for p1 := 0; p1 <= pp-2 && p1 < recent; p1++ {
				if count >= maxLines {
					break
				}
				for p2 := pp - 1; p2 >= p1+1; p2-- {
					if p2 >= recent {
						continue
					}
					aNew, aOld := cnt-1-p1, cnt-1-p2
					iNew, iOld := sd.bars[aNew], sd.bars[aOld]
					vNew, vOld := vals[iNew], vals[iOld]
					if !finite(vNew) || !finite(vOld) {
						continue
					}
					if support && !(vNew > vOld) || !support && !(vNew < vOld) {
						continue
					}
					l := tl2Line{support: support, i1: iOld, i2: iNew, p1: vOld, p2: vNew, m: (vNew - vOld) / float64(iNew-iOld), a: aOld, d: p2 - p1}
					if !isValid(sd, l, t) {
						continue
					}
					l.drawnAt = since(l)
					next = append(next, l)
					count++
					break // the oldest valid partner wins (the longest span)
				}
			}
		}
		drawn, spare = next, drawn
	}
	push := func(sd *tl2Side, c int) {
		sd.bars = append(sd.bars, c)
		sd.valid = append(sd.valid, [6]int{})
	}
	for t := 0; t < n; t++ {
		changed, up, down := false, false, false
		for _, l := range drawn {
			if !crossed(l.support, closes[t], l.at(t)) {
				continue
			}
			sideOf(l.support).valid[l.a][l.d] = -1
			changed = true
			if l.support {
				down = true
			} else {
				up = true
			}
			if w.broke != nil {
				w.broke(t, l)
			}
		}
		if c := t - prd; c >= prd {
			if isPivot(highs, c, true) {
				push(&hi, c)
				changed = true
				if w.pivot != nil {
					w.pivot(c, t, true)
				}
			}
			if isPivot(lows, c, false) {
				push(&lo, c)
				changed = true
				if w.pivot != nil {
					w.pivot(c, t, false)
				}
			}
		}
		if changed {
			rebuild(t)
		}
		if w.bar != nil {
			w.bar(t, drawn, up, down)
		}
	}
	return drawn
}

// trendlinesV2LinesWidth is trendlines_v2_lines' row:
//   - a pivot: [2, its bar, 1 for a high or -1 for a low, the bar it is known at, NaN, NaN, NaN, NaN];
//   - a break: [1, its bar, 1 for a support line (broken down) or -1 for a resistance line (up), the line's older and
//     newer pivot bars and prices, the bar it was first drawn on];
//   - a line drawn on the last bar: [0, 1 for support or -1 for resistance, its older and newer pivot bars and prices,
//     the bar it was first drawn on, NaN].
//
// Pivots and breaks come in the walk's order (on a bar its breaks, then its pivots), the last bar's lines after them.
const trendlinesV2LinesWidth = 8

// TrendlinesV2Lines is the record function trendlines_v2_lines: what Charts' Trendlines v2 draws, from the walk the
// trendlines_v2_* read. Params as theirs.
func TrendlinesV2Lines(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	var rows []float64
	side := func(support bool) float64 {
		if support {
			return 1
		}
		return -1
	}
	last := trendlinesV2Walk(data, params, tl2Watch{
		pivot: func(c, t int, high bool) {
			rows = append(rows, 2, float64(c), side(high), float64(t), math.NaN(), math.NaN(), math.NaN(), math.NaN())
		},
		broke: func(t int, l tl2Line) {
			rows = append(rows, 1, float64(t), side(l.support), float64(l.i1), float64(l.i2), l.p1, l.p2, float64(l.drawnAt))
		},
	})
	for _, l := range last {
		rows = append(rows, 0, side(l.support), float64(l.i1), float64(l.i2), l.p1, l.p2, float64(l.drawnAt), math.NaN())
	}
	return rows, trendlinesV2LinesWidth, nil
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
