// Package indicator: price-response-vs-history transforms ("ind_response_*" /
// "ind_leg_*").
//
// The question these answer: the input indicator (RSI, HARSI, anything) is
// part-way through a move. Is price responding to that move the way it did
// the last N times this stock's indicator made a comparable move in the same
// direction?
//
// No overbought/oversold levels are involved and there is no fixed window. The
// indicator's own reversals define the "legs":
//
//  1. A causal zigzag runs over the input series. A leg runs from one confirmed
//     pivot to the next; a pivot is confirmed once the series retraces more than
//     `reversal` from the leg's extreme. The leg in progress at bar i runs from
//     the last confirmed pivot to bar i.
//  2. Analogs are completed legs in the same direction, within the last
//     `history` bars, whose total size reached at least (1-tol) x the current
//     leg's size so far (M). For each analog, price's move is sampled at the
//     first bar where that leg had covered M, the same distance the current leg
//     has covered now, so a leg still in progress is compared like-for-like.
//  3. The current price move (pivot -> now) is placed against the analog set.
//
// All price moves are percent and signed in the leg's direction: positive
// means price followed the indicator, negative means it went the other way.
//
// Outputs (all share one computation):
//
//	ind_response_pctile  percentile rank (0..100) of the current price response
//	                     within the analog set. Low = price is under-responding
//	                     versus this stock's own history; high = over-responding.
//	ind_response_ratio   current response / median analog response. NaN when the
//	                     median is <= 0 (no meaningful "usual" response).
//	ind_leg_price_pct    the current price response itself (signed %).
//	ind_leg_move         size of the current leg so far, in indicator units (>= 0).
//	ind_leg_bars         bars since the current leg's pivot.
//	ind_leg_dir          +1 for an up-leg, -1 for a down-leg.
//	ind_leg_analogs      number of analogs the comparison is built on.
//
// Params: input (nested indicator or column), history (bars, default 500),
// reversal (indicator units; 0 = auto), reversal_mult (auto = this x the input's
// standard deviation, default 1.0), tol (default 0.2), min_analogs (default 3;
// pctile/ratio are NaN below this).
//
// Causality: at bar i only pivots confirmed on or before bar i are used, so the
// series never repaints and alert/scanner evaluation at [-k] is honest. The one
// whole-series quantity is the auto reversal threshold (a scale, not a signal);
// pass reversal= explicitly to remove even that.
package indicator

import (
	"math"
	"sort"
)

// responseAnalogOut bundles the series produced by one computeResponseAnalog run.
type responseAnalogOut struct {
	pctile, ratio, pricePct, legMove, legBars, legDir, analogs []float64
}

// analogLeg is a completed zigzag leg on the input series.
type analogLeg struct {
	start, end int // bar indices of the leg's pivots
	dir        int // +1 up, -1 down
}

func nanSeries(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	return out
}

// stdDevNaN is the population standard deviation of the non-NaN entries of x.
func stdDevNaN(x []float64) float64 {
	var sum, cnt float64
	for _, v := range x {
		if !math.IsNaN(v) {
			sum += v
			cnt++
		}
	}
	if cnt < 2 {
		return 0
	}
	mean := sum / cnt
	var ss float64
	for _, v := range x {
		if !math.IsNaN(v) {
			d := v - mean
			ss += d * d
		}
	}
	return math.Sqrt(ss / cnt)
}

func computeResponseAnalog(data *OHLCV, params map[string]interface{}) responseAnalogOut {
	x := resolveInput(data, params)
	closes := data.Close
	n := len(closes)
	out := responseAnalogOut{
		pctile: nanSeries(n), ratio: nanSeries(n), pricePct: nanSeries(n),
		legMove: nanSeries(n), legBars: nanSeries(n), legDir: nanSeries(n),
		analogs: nanSeries(n),
	}
	if len(x) != n || n == 0 {
		return out
	}

	history := paramInt(params, "history", 500)
	if history < 1 {
		history = 1
	}
	tol := paramFloat(params, "tol", 0.2)
	if tol < 0 {
		tol = 0
	}
	if tol > 0.95 {
		tol = 0.95
	}
	minAnalogs := paramInt(params, "min_analogs", 3)
	if minAnalogs < 1 {
		minAnalogs = 1
	}
	reversal := paramFloat(params, "reversal", 0)
	if reversal <= 0 {
		mult := paramFloat(params, "reversal_mult", 1.0)
		if mult <= 0 {
			mult = 1.0
		}
		reversal = mult * stdDevNaN(x)
	}
	if reversal <= 0 || math.IsNaN(reversal) {
		return out
	}

	valid := func(i int) bool {
		return !math.IsNaN(x[i]) && !math.IsNaN(closes[i]) && closes[i] > 0
	}

	// Causal zigzag state.
	dir := 0                 // 0 until the first leg direction is known
	pivotIdx := -1           // start of the leg in progress
	extIdx := -1             // bar of the leg's extreme so far
	extVal := 0.0            // value at extIdx
	maxIdx, minIdx := -1, -1 // pre-direction tracking
	var legs []analogLeg

	// Scratch for analog responses, reused per bar.
	resp := make([]float64, 0, 64)

	for i := 0; i < n; i++ {
		if !valid(i) {
			continue
		}
		v := x[i]

		switch dir {
		case 0:
			if maxIdx < 0 || v >= x[maxIdx] {
				maxIdx = i
			}
			if minIdx < 0 || v <= x[minIdx] {
				minIdx = i
			}
			if x[maxIdx]-x[minIdx] >= reversal {
				if maxIdx > minIdx {
					dir, pivotIdx, extIdx = 1, minIdx, maxIdx
				} else {
					dir, pivotIdx, extIdx = -1, maxIdx, minIdx
				}
				extVal = x[extIdx]
			}
		case 1:
			if v > extVal {
				extVal, extIdx = v, i
			} else if extVal-v >= reversal {
				legs = append(legs, analogLeg{start: pivotIdx, end: extIdx, dir: 1})
				dir, pivotIdx, extIdx, extVal = -1, extIdx, i, v
			}
		case -1:
			if v < extVal {
				extVal, extIdx = v, i
			} else if v-extVal >= reversal {
				legs = append(legs, analogLeg{start: pivotIdx, end: extIdx, dir: -1})
				dir, pivotIdx, extIdx, extVal = 1, extIdx, i, v
			}
		}
		if dir == 0 || pivotIdx < 0 || !valid(pivotIdx) {
			continue
		}

		fd := float64(dir)
		move := (v - x[pivotIdx]) * fd // leg size so far, in indicator units
		out.legDir[i] = fd
		out.legBars[i] = float64(i - pivotIdx)
		if move <= 0 {
			continue
		}
		out.legMove[i] = move
		cur := (closes[i]/closes[pivotIdx] - 1) * 100 * fd
		out.pricePct[i] = cur

		// Collect analog responses: same-direction completed legs inside the
		// history window that covered at least (1-tol)*move.
		resp = resp[:0]
		minStart := i - history
		need := move * (1 - tol)
		for _, lg := range legs {
			if lg.dir != dir || lg.start < minStart || lg.end > pivotIdx {
				continue
			}
			if !valid(lg.start) || !valid(lg.end) {
				continue
			}
			total := (x[lg.end] - x[lg.start]) * fd
			if total < need {
				continue
			}
			// Sample price at the first bar where this leg had covered `move`;
			// fall back to the leg's end when it came up (within tol) short.
			k := lg.end
			for j := lg.start + 1; j <= lg.end; j++ {
				if valid(j) && (x[j]-x[lg.start])*fd >= move {
					k = j
					break
				}
			}
			resp = append(resp, (closes[k]/closes[lg.start]-1)*100*fd)
		}
		out.analogs[i] = float64(len(resp))
		if len(resp) < minAnalogs {
			continue
		}

		sorted := append([]float64(nil), resp...)
		sort.Float64s(sorted)
		below, ties := 0, 0
		for _, r := range sorted {
			switch {
			case r < cur:
				below++
			case r == cur:
				ties++
			}
		}
		out.pctile[i] = (float64(below) + 0.5*float64(ties)) / float64(len(sorted)) * 100

		var median float64
		m := len(sorted)
		if m%2 == 1 {
			median = sorted[m/2]
		} else {
			median = (sorted[m/2-1] + sorted[m/2]) / 2
		}
		if median > 0 {
			out.ratio[i] = cur / median
		}
	}
	return out
}

// IndResponsePctile: percentile (0..100) of the current price response among
// historical analog legs. See package comment.
func IndResponsePctile(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).pctile, nil
}

// IndResponseRatio: current price response divided by the median analog response.
func IndResponseRatio(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).ratio, nil
}

// IndLegPricePct: price % change from the current leg's pivot to now, signed in
// the leg's direction.
func IndLegPricePct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).pricePct, nil
}

// IndLegMove: size of the current indicator leg so far (indicator units, >= 0).
func IndLegMove(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).legMove, nil
}

// IndLegBars: bars elapsed since the current leg's pivot.
func IndLegBars(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).legBars, nil
}

// IndLegDir: +1 for an up-leg, -1 for a down-leg.
func IndLegDir(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).legDir, nil
}

// IndLegAnalogs: number of historical analog legs behind the comparison.
func IndLegAnalogs(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return computeResponseAnalog(data, params).analogs, nil
}
