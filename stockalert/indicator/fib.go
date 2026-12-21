package indicator

import (
	"fmt"
	"math"
)

// Fibonacci: Charts' Fibonacci Levels and the Fib screener's swing and levels (indicator-gaps-plan.md step 4). Since
// one-indicator-library step 8 part 2 Charts draws them from here: fib_levels, a record function the door reads
// (reit-viz client/src/lib/engine/charts.ts computeFibSwing, fibLevels). On each bar the swing is the highest high and the lowest low of the last `lookback`
// bars (252 by default; fewer at the start), the first bar of each where several tie, a missing value skipped wherever
// it sits in the window. It is "up" when the high came
// at or after the low. Retracement levels measure back from the later extreme (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1),
// extension levels project past it the way the swing went (1.272, 1.618, 2.618); a level at or below 0 is left out.
// There is no reading where the swing has no range.
//
// Params: lookback (252).

var fibRetracements = []float64{0, 0.236, 0.382, 0.5, 0.618, 0.786, 1}
var fibExtensions = []float64{1.272, 1.618, 2.618}

type fibSwing struct {
	high, low    float64
	hiIdx, loIdx int
	up           bool
	ok           bool
}

// fibSwingAt is the swing on bar t over the last lookback bars.
func fibSwingAt(data *OHLCV, t, lookback int) fibSwing {
	if lookback < 1 {
		return fibSwing{}
	}
	hi, lo := -1, -1
	for i := max(0, t+1-lookback); i <= t; i++ {
		if h := data.High[i]; !math.IsNaN(h) && !math.IsInf(h, 0) && (hi < 0 || h > data.High[hi]) {
			hi = i
		}
		if l := data.Low[i]; !math.IsNaN(l) && !math.IsInf(l, 0) && (lo < 0 || l < data.Low[lo]) {
			lo = i
		}
	}
	if hi < 0 || lo < 0 || !(data.High[hi]-data.Low[lo] > 0) {
		return fibSwing{}
	}
	return fibSwing{high: data.High[hi], low: data.Low[lo], hiIdx: hi, loIdx: lo, up: hi >= lo, ok: true}
}

// fibSwings gives each bar its swing over the last lookback bars.
func fibSwings(data *OHLCV, lookback int) []fibSwing {
	out := make([]fibSwing, data.Len())
	for t := range out {
		out[t] = fibSwingAt(data, t, lookback)
	}
	return out
}

// fibLadder is a swing's ten levels in Charts' order (the retracements, then the extensions), NaN where a level isn't
// above 0.
func fibLadder(s fibSwing) [10]float64 {
	var out [10]float64
	rng := s.high - s.low
	keep := func(p float64) float64 {
		if math.IsNaN(p) || math.IsInf(p, 0) || p <= 0 {
			return math.NaN()
		}
		return p
	}
	for k, r := range fibRetracements {
		if s.up {
			out[k] = keep(s.high - rng*r)
		} else {
			out[k] = keep(s.low + rng*r)
		}
	}
	for k, r := range fibExtensions {
		if s.up {
			out[len(fibRetracements)+k] = keep(s.low + rng*r)
		} else {
			out[len(fibRetracements)+k] = keep(s.high - rng*r)
		}
	}
	return out
}

// fibNearestOf is the place in the ladder of the level nearest the close, by |close − level| ÷ level, the first where
// two are as near; -1 without a close above 0.
func fibNearestOf(ladder [10]float64, c float64) int {
	if math.IsNaN(c) || math.IsInf(c, 0) || c <= 0 {
		return -1
	}
	best, bestDist := -1, 0.0
	for k, p := range ladder {
		if math.IsNaN(p) {
			continue
		}
		if d := math.Abs((c - p) / p * 100); best < 0 || d < bestDist {
			best, bestDist = k, d
		}
	}
	return best
}

// fibRatio is the ratio of the ladder's k-th level.
func fibRatio(k int) float64 {
	if k < len(fibRetracements) {
		return fibRetracements[k]
	}
	return fibExtensions[k-len(fibRetracements)]
}

// fibLevelsWidth is fib_levels' row: the bar, the swing's high and low, their bars, its direction, the nearest level's
// place, then the ten levels.
const fibLevelsWidth = 17

// FibLevelsAt is Charts' Fibonacci Levels as of chosen bars, for the door: the bars whose mark (extra) isn't 0, or the
// last bar without marks. A row a bar with a swing: the bar; the swing's high and low and the bars they're on; its
// direction, 1 up (the high at or after the low) or -1 down; the place in the ladder of the level nearest the close
// (NaN without a close above 0); then the ten levels' prices in Charts' order, retracements 0, 0.236, 0.382, 0.5,
// 0.618, 0.786, 1 and extensions 1.272, 1.618, 2.618, NaN where a level isn't above 0. A bar without a swing has no
// row. Params: lookback (252).
func FibLevelsAt(data *OHLCV, params map[string]interface{}, marks []float64) ([]float64, int, error) {
	at, err := recordAt(data.Len(), marks)
	if err != nil {
		return nil, 0, err
	}
	lookback := paramInt(params, "lookback", 252)
	rows := make([]float64, 0, len(at)*fibLevelsWidth)
	for _, t := range at {
		s := fibSwingAt(data, t, lookback)
		if !s.ok {
			continue
		}
		ladder := fibLadder(s)
		dir, near := -1.0, math.NaN()
		if s.up {
			dir = 1
		}
		if k := fibNearestOf(ladder, data.Close[t]); k >= 0 {
			near = float64(k)
		}
		rows = append(rows, float64(t), s.high, s.low, float64(s.hiIdx), float64(s.loIdx), dir, near)
		rows = append(rows, ladder[:]...)
	}
	return rows, fibLevelsWidth, nil
}

// recordAt is the bars a record function read at chosen bars reports: those whose mark isn't 0 (nor NaN), or the
// last bar when the caller gives no marks.
func recordAt(n int, marks []float64) ([]int, error) {
	if marks == nil {
		if n == 0 {
			return nil, nil
		}
		return []int{n - 1}, nil
	}
	if len(marks) != n {
		return nil, fmt.Errorf("%d marks for %d bars", len(marks), n)
	}
	var at []int
	for i, v := range marks {
		if v != 0 && !math.IsNaN(v) {
			at = append(at, i)
		}
	}
	return at, nil
}

// FibDirection: the swing's direction, 1 up (its high came at or after its low) or -1 down.
func FibDirection(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	sw := fibSwings(data, paramInt(params, "lookback", 252))
	out := NaN(len(sw))
	for t, s := range sw {
		if s.ok {
			out[t] = -1
			if s.up {
				out[t] = 1
			}
		}
	}
	return out, nil
}

// FibDepth: how far the close has retraced the swing, in % of its range, measured back from the later extreme: 0 at
// it, 100 at the other end, below 0 past the later extreme and above 100 past the other. It is the retracement ratio
// the close sits on, × 100.
func FibDepth(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	sw := fibSwings(data, paramInt(params, "lookback", 252))
	out := NaN(len(sw))
	for t, s := range sw {
		c := data.Close[t]
		if !s.ok || math.IsNaN(c) || math.IsInf(c, 0) {
			continue
		}
		rng := s.high - s.low
		if s.up {
			out[t] = (s.high - c) / rng * 100
		} else {
			out[t] = (c - s.low) / rng * 100
		}
	}
	return out, nil
}

// FibNearest: the ratio of the level nearest the close (the Fib screener's Nearest): by |close − level| ÷ level, the
// first in Charts' order where two are as near. No reading on a close at or below 0.
func FibNearest(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	sw := fibSwings(data, paramInt(params, "lookback", 252))
	out := NaN(len(sw))
	for t, s := range sw {
		if !s.ok {
			continue
		}
		if k := fibNearestOf(fibLadder(s), data.Close[t]); k >= 0 {
			out[t] = fibRatio(k)
		}
	}
	return out, nil
}
