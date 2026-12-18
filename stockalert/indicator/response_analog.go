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
// standard deviation over the trailing `history` bars, default 1.0), tol
// (default 0.2), min_analogs (default 3; pctile/ratio are NaN below this).
//
// Causality: at bar i only pivots confirmed on or before bar i are used, and the
// auto reversal threshold at bar i is a trailing-window statistic, so nothing
// repaints when later bars arrive and alert/scanner evaluation at [-k] is
// honest. The threshold is also independent of how much EARLIER data a caller
// loaded once at least `history` bars are present, so the scanner, the chart
// and the alert checker agree bar for bar.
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

// autoReversalMinBars is the minimum number of valid input bars inside the
// trailing window before an auto reversal threshold is considered warmed up.
const autoReversalMinBars = 30

// trailingStdDev returns, per bar, the population standard deviation of the
// non-NaN entries of x over the trailing `window` bars ending at that bar
// (NaN until at least minCount valid entries are in the window). Causal.
func trailingStdDev(x []float64, window, minCount int) []float64 {
	n := len(x)
	out := nanSeries(n)
	if window < 1 {
		window = 1
	}
	var sum, sumSq float64
	cnt := 0
	for i := 0; i < n; i++ {
		if v := x[i]; !math.IsNaN(v) {
			sum += v
			sumSq += v * v
			cnt++
		}
		if j := i - window; j >= 0 {
			if v := x[j]; !math.IsNaN(v) {
				sum -= v
				sumSq -= v * v
				cnt--
			}
		}
		if cnt >= minCount && cnt >= 2 {
			mean := sum / float64(cnt)
			variance := sumSq/float64(cnt) - mean*mean
			if variance < 0 {
				variance = 0 // floating-point noise
			}
			out[i] = math.Sqrt(variance)
		}
	}
	return out
}

// AnalogLegDetail describes one historical leg that qualified as an analog of
// the current leg at the bar a ResponseAnalogDetail was taken for.
type AnalogLegDetail struct {
	Start, End, Sample int     // bar indices: leg pivots and the sample bar
	IndMove            float64 // full size of the leg (indicator units)
	RespPct            float64 // price % start->sample, signed in the leg's direction
	FullPct            float64 // price % start->end, signed in the leg's direction
}

// ResponseAnalogDetail is the full comparison behind the ind_response_* /
// ind_leg_* values at one bar: the current leg, the analog legs, and the
// derived statistics. Produced by ResponseAnalogDetailAt.
type ResponseAnalogDetail struct {
	Bar        int     // the bar the detail was taken at
	Reversal   float64 // leg-reversal threshold used (indicator units)
	History    int
	MinAnalogs int
	Dir        int // +1 / -1; 0 when no leg is established yet
	LegStart   int // pivot index of the current leg (-1 when Dir == 0)
	Move       float64
	Bars       int
	PricePct   float64
	Pctile     float64 // NaN below MinAnalogs
	Ratio      float64 // NaN when median <= 0 or below MinAnalogs
	Median     float64 // NaN when there are no analogs
	Analogs    []AnalogLegDetail
}

// ResponseAnalogDetailAt runs the same computation as the ind_response_* /
// ind_leg_* indicators and returns the comparison behind bar `at` (negative =
// the last bar). The input series is resolved exactly as for the indicators
// (params["_computed_input"] or an OHLCV column named by params["input"]).
func ResponseAnalogDetailAt(data *OHLCV, params map[string]interface{}, at int) *ResponseAnalogDetail {
	n := data.Len()
	if n == 0 {
		return nil
	}
	if at < 0 || at >= n {
		at = n - 1
	}
	_, d := runResponseAnalog(data, params, at)
	return d
}

func computeResponseAnalog(data *OHLCV, params map[string]interface{}) responseAnalogOut {
	out, _ := runResponseAnalog(data, params, -1)
	return out
}

// runResponseAnalog is the shared engine. detailAt >= 0 asks for a
// ResponseAnalogDetail snapshot at that bar (nil when the bar has no leg).
func runResponseAnalog(data *OHLCV, params map[string]interface{}, detailAt int) (responseAnalogOut, *ResponseAnalogDetail) {
	x := resolveInput(data, params)
	closes := data.Close
	n := len(closes)
	out := responseAnalogOut{
		pctile: nanSeries(n), ratio: nanSeries(n), pricePct: nanSeries(n),
		legMove: nanSeries(n), legBars: nanSeries(n), legDir: nanSeries(n),
		analogs: nanSeries(n),
	}
	var detail *ResponseAnalogDetail
	if len(x) != n || n == 0 {
		return out, nil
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
	// Leg-reversal threshold per bar. Explicit `reversal` is a constant; auto
	// (reversal <= 0) is reversal_mult × the population std-dev of the input over
	// the trailing `history` bars ending at bar i. Trailing, not whole-series, so
	// the threshold at bar i never depends on later bars (no repainting) and is
	// the same on every surface once at least `history` bars are loaded.
	reversalFixed := paramFloat(params, "reversal", 0)
	var thr []float64
	if reversalFixed <= 0 || math.IsNaN(reversalFixed) {
		mult := paramFloat(params, "reversal_mult", 1.0)
		if mult <= 0 {
			mult = 1.0
		}
		thr = trailingStdDev(x, history, autoReversalMinBars)
		for i := range thr {
			thr[i] *= mult
		}
	}
	rev := func(i int) float64 {
		if thr == nil {
			return reversalFixed
		}
		return thr[i]
	}
	if detailAt >= 0 && detailAt < n {
		detail = &ResponseAnalogDetail{
			Bar: detailAt, Reversal: rev(detailAt), History: history, MinAnalogs: minAnalogs,
			LegStart: -1, Move: math.NaN(), PricePct: math.NaN(),
			Pctile: math.NaN(), Ratio: math.NaN(), Median: math.NaN(),
		}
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
		reversal := rev(i)
		if reversal <= 0 || math.IsNaN(reversal) {
			continue // auto threshold not warmed up yet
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
		wantDetail := detail != nil && i == detailAt
		if wantDetail {
			detail.Dir, detail.LegStart, detail.Bars = dir, pivotIdx, i-pivotIdx
		}
		if move <= 0 {
			continue
		}
		out.legMove[i] = move
		cur := (closes[i]/closes[pivotIdx] - 1) * 100 * fd
		out.pricePct[i] = cur
		if wantDetail {
			detail.Move, detail.PricePct = move, cur
		}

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
			r := (closes[k]/closes[lg.start] - 1) * 100 * fd
			resp = append(resp, r)
			if wantDetail {
				detail.Analogs = append(detail.Analogs, AnalogLegDetail{
					Start: lg.start, End: lg.end, Sample: k,
					IndMove: total, RespPct: r,
					FullPct: (closes[lg.end]/closes[lg.start] - 1) * 100 * fd,
				})
			}
		}
		out.analogs[i] = float64(len(resp))
		if wantDetail && len(resp) > 0 {
			sortedD := append([]float64(nil), resp...)
			sort.Float64s(sortedD)
			if m := len(sortedD); m%2 == 1 {
				detail.Median = sortedD[m/2]
			} else {
				detail.Median = (sortedD[m/2-1] + sortedD[m/2]) / 2
			}
		}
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
		if wantDetail {
			detail.Pctile, detail.Ratio = out.pctile[i], out.ratio[i]
		}
	}
	return out, detail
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

// IndResponseLegs is the comparison behind the ind_response_* values at one bar, as records (records.go), for Charts'
// "Indicator Response — past legs": params as ind_response_pctile's, and at, the bar (the last when negative, the
// default, or past the end). The first row is the leg in progress: its pivot, the bar, its direction (+1 or −1), its
// percentile (NaN below min_analogs), its indicator move and its price %. Each row after is an analog leg: its start,
// end and sample bars, its indicator move, and its price % to the sample and to its end. No rows before a leg.
func IndResponseLegs(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	const width = 6
	d := ResponseAnalogDetailAt(data, params, paramInt(params, "at", -1))
	if d == nil || d.Dir == 0 || d.LegStart < 0 {
		return nil, width, nil
	}
	rows := make([]float64, 0, width*(1+len(d.Analogs)))
	rows = append(rows, float64(d.LegStart), float64(d.Bar), float64(d.Dir), d.Pctile, d.Move, d.PricePct)
	for _, a := range d.Analogs {
		rows = append(rows, float64(a.Start), float64(a.End), float64(a.Sample), a.IndMove, a.RespPct, a.FullPct)
	}
	return rows, width, nil
}
