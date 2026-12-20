package indicator

import (
	"math"
)

// Heikin-Ashi readings: Charts' Heikin-Ashi (reit-viz client/src/lib/indicators.ts computeHeikinAshi, the candles it
// draws in a pane below the price, and computeHASignals, the flip arrows), number for number
// (indicator-gaps-plan.md step 4). Charts builds them from the close alone: each candle's own open is the close
// before and its close the close, so its high and low are the larger and smaller of the two; then
//   HA close = (open + high + low + close) / 4,
//   HA open  = (the first candle's open + close) / 2, then (the HA open + HA close before) / 2.
// The close may first be smoothed (Charts' "Smooth": an SMA, EMA or WMA of `period` bars, 10 by default; a period
// of 1 is none). A candle is green when its HA close is at or above its HA open. Charts builds the candles from the
// close line's points, the values it has: a bar without a close has no candle, and the next candle's open is the
// close before it.
//
// Params: smooth ('none', the default, 'sma', 'ema' or 'wma'), period (10).

// haColors gives each bar its candle's colour: 1 green, -1 red, NaN where there is no candle yet.
func haColors(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	smooth, err := paramChoice(params, "smooth", "none", "none", "sma", "ema", "wma")
	if err != nil {
		return nil, err
	}
	period := paramInt(params, "period", 10)
	n := data.Len()
	// The line's points: the bars with a close, and their closes.
	at := make([]int, 0, n)
	src := make([]float64, 0, n)
	for i, c := range data.Close {
		if !math.IsNaN(c) && !math.IsInf(c, 0) {
			at, src = append(at, i), append(src, c)
		}
	}
	first := 0 // the first point src holds a value on
	if smooth != "none" && period > 1 {
		src, first = chartsSmooth(src, smooth, period)
	}
	out := NaN(n)
	var haO, haC float64
	have := false
	for k := first + 1; k < len(src); k++ {
		o, c := src[k-1], src[k]
		h, l := math.Max(o, c), math.Min(o, c)
		close := (o + h + l + c) / 4
		open := (o + c) / 2
		if have {
			open = (haO + haC) / 2
		}
		haO, haC, have = open, close, true
		if close >= open {
			out[at[k]] = 1
		} else if close < open {
			out[at[k]] = -1
		}
	}
	return out, nil
}

// chartsSmooth is Charts' HA smoothing of a line (indicators.ts applySmoothMA): computeSMA (each window summed newest
// first), computeEMA (seeded with the first window's mean, summed oldest first) or its WMA (newest first, weights
// period down to 1). It returns the line, NaN before its first value, and that first value's bar.
func chartsSmooth(v []float64, kind string, p int) ([]float64, int) {
	n := len(v)
	out := NaN(n)
	if n < p {
		return out, n
	}
	switch kind {
	case "sma":
		for i := p - 1; i < n; i++ {
			sum := 0.0
			for j := 0; j < p; j++ {
				sum += v[i-j]
			}
			out[i] = sum / float64(p)
		}
	case "ema":
		k := 2 / float64(p+1)
		sum := 0.0
		for i := 0; i < p; i++ {
			sum += v[i]
		}
		ema := sum / float64(p)
		out[p-1] = ema
		for i := p; i < n; i++ {
			ema = v[i]*k + ema*(1-k)
			out[i] = ema
		}
	case "wma":
		denom := float64(p*(p+1)) / 2
		for i := p - 1; i < n; i++ {
			sum := 0.0
			for j := 0; j < p; j++ {
				sum += v[i-j] * float64(p-j)
			}
			out[i] = sum / denom
		}
	}
	return out, p - 1
}

// HAColor: the Heikin-Ashi candle's colour, 1 green (Charts' up colour) or -1 red.
func HAColor(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return haColors(data, params)
}

// HAFlip: 1 on the candle that turns green after a red one (Charts' ▲), -1 on the one that turns red after a green
// one (▼), 0 on any other candle; no reading on the first candle. The candle before is the last one, past a bar
// without a close.
func HAFlip(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	col, err := haColors(data, params)
	if err != nil {
		return nil, err
	}
	out := NaN(len(col))
	prev := math.NaN()
	for i, c := range col {
		if math.IsNaN(c) {
			continue
		}
		if !math.IsNaN(prev) {
			out[i] = 0
			if c != prev {
				out[i] = c
			}
		}
		prev = c
	}
	return out, nil
}

// HAStreak: how many candles in a row, this one included, have been this colour: positive for green, negative for red.
// A bar without a close is no candle and doesn't break the run.
func HAStreak(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	col, err := haColors(data, params)
	if err != nil {
		return nil, err
	}
	out := NaN(len(col))
	run := 0.0
	for i, c := range col {
		if math.IsNaN(c) {
			continue
		}
		if run == 0 || (run > 0) != (c > 0) {
			run = 0
		}
		run += c
		out[i] = run
	}
	return out, nil
}
