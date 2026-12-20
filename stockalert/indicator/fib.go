package indicator

import (
	"math"
)

// Fibonacci readings: Charts' Fibonacci Levels (reit-viz client/src/lib/fibAnalysis.ts computeFibSwing, the swing its
// levels are drawn on, and computeFibAnalysis, the Fib screener's nearest level), number for number
// (indicator-gaps-plan.md step 4). On each bar the swing is the highest high and the lowest low of the last `lookback`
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
	high, low float64
	up        bool
	ok        bool
}

// fibSwings gives each bar its swing over the last lookback bars (computeFibSwing on the bars up to it).
func fibSwings(data *OHLCV, lookback int) []fibSwing {
	n := data.Len()
	out := make([]fibSwing, n)
	if lookback < 1 {
		return out
	}
	for t := 0; t < n; t++ {
		start := max(0, t+1-lookback)
		hi, lo := -1, -1
		for i := start; i <= t; i++ {
			if h := data.High[i]; !math.IsNaN(h) && !math.IsInf(h, 0) && (hi < 0 || h > data.High[hi]) {
				hi = i
			}
			if l := data.Low[i]; !math.IsNaN(l) && !math.IsInf(l, 0) && (lo < 0 || l < data.Low[lo]) {
				lo = i
			}
		}
		if hi < 0 || lo < 0 || !(data.High[hi]-data.Low[lo] > 0) {
			continue
		}
		h, l := data.High[hi], data.Low[lo]
		out[t] = fibSwing{high: h, low: l, up: hi >= lo, ok: true}
	}
	return out
}

// fibLevels are a swing's levels in Charts' order (retracements, then extensions), those above 0 only.
func fibLevels(s fibSwing) (ratios, prices []float64) {
	rng := s.high - s.low
	add := func(r, p float64) {
		if !math.IsNaN(p) && !math.IsInf(p, 0) && p > 0 {
			ratios, prices = append(ratios, r), append(prices, p)
		}
	}
	for _, r := range fibRetracements {
		if s.up {
			add(r, s.high-rng*r)
		} else {
			add(r, s.low+rng*r)
		}
	}
	for _, r := range fibExtensions {
		if s.up {
			add(r, s.low+rng*r)
		} else {
			add(r, s.high-rng*r)
		}
	}
	return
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
		c := data.Close[t]
		if !s.ok || math.IsNaN(c) || math.IsInf(c, 0) || c <= 0 {
			continue
		}
		ratios, prices := fibLevels(s)
		best := -1
		bestDist := 0.0
		for k, p := range prices {
			d := math.Abs((c - p) / p * 100)
			if best < 0 || d < bestDist {
				best, bestDist = k, d
			}
		}
		if best >= 0 {
			out[t] = ratios[best]
		}
	}
	return out, nil
}
