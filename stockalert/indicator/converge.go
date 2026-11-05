package indicator

import "math"

// Convergence family: generic two-series transforms that answer "is A
// approaching B, and how soon does it get there?" for any pair the registry
// knows — price vs a moving average, MACD line vs signal line, %K vs %D, an
// oscillator vs a level, price vs a support/resistance series.
//
// For bar t, with gap_t = A_t − B_t and a window of n bars (default 3):
//
//	gap(a, b)               A_t − B_t (raw units)
//	gap_pct(a, b)           (A_t − B_t) / |B_t| × 100   (signed %; NaN when B_t == 0)
//	converging(a, b, n)     1 when gap_{t−n..t} are all finite, all the same sign,
//	                        and |gap_t| < |gap_{t−n}|; else 0 (NaN during warmup)
//	bars_to_cross(a, b, n)  |gap_t| / rate with rate = (|gap_{t−n}| − |gap_t|) / n,
//	                        NaN unless converging
//
// A negative gap means A is below B, so "approaching from below" (a bullish
// cross coming) is `bars_to_cross(...) <= N and gap(...) < 0`.
//
// bars_to_cross is a linear extrapolation of the recent closure rate; backtests
// (docs/CONVERGING_SIGNALS_PLAN.md §8) show it reads as "at least this many
// bars": when it says 1 the median actual is 1, when it says 2–3 the median is
// 4. The same-sign guard matters: a pair that crossed inside the window already
// arrived and is not "approaching"; the cross pulse covers that bar. Net shrink
// over the window (not strictly monotonic) is deliberate — one noisy bar should
// not drop a real approach; AND in falling(gap(...), n) for strictness.
//
// Args follow the crossover family: a, b (nested indicator, column, or
// constant); length (window, default 3, floor 1).

// gapSeries returns a−b per bar; all-NaN when either operand is missing.
func gapSeries(n int, a, b []float64) []float64 {
	out := NaN(n)
	if len(a) != n || len(b) != n {
		return out
	}
	for i := 0; i < n; i++ {
		out[i] = a[i] - b[i] // NaN propagates
	}
	return out
}

func convergeWindow(params map[string]interface{}) int {
	length := paramInt(params, "length", 3)
	if length < 1 {
		length = 1
	}
	return length
}

// closureRate reports whether the gap has been converging over the last n bars
// ending at i (all finite, same sign, |gap| net smaller) and the average
// closure per bar. ok is false during warmup or when not converging.
func closureRate(gap []float64, i, n int) (rate float64, ok bool) {
	if i < n {
		return 0, false
	}
	g := gap[i]
	if math.IsNaN(g) || g == 0 {
		return 0, false
	}
	neg := g < 0
	for k := i - n; k < i; k++ {
		v := gap[k]
		if math.IsNaN(v) || v == 0 || (v < 0) != neg {
			return 0, false
		}
	}
	rate = (math.Abs(gap[i-n]) - math.Abs(g)) / float64(n)
	if rate <= 0 {
		return 0, false
	}
	return rate, true
}

// Gap returns a − b per bar.
func Gap(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	a := seriesArg(data, params, "a")
	b := seriesArg(data, params, "b")
	return gapSeries(data.Len(), a, b), nil
}

// GapPct returns (a − b) / |b| × 100 per bar; NaN where b is 0.
func GapPct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := data.Len()
	a := seriesArg(data, params, "a")
	b := seriesArg(data, params, "b")
	out := gapSeries(n, a, b)
	if len(b) != n {
		return out, nil
	}
	for i := 0; i < n; i++ {
		if math.IsNaN(out[i]) {
			continue
		}
		if b[i] == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = out[i] / math.Abs(b[i]) * 100
	}
	return out, nil
}

// Converging returns 1.0 on bars where |a − b| has net-shrunk over the last
// `length` bars without the sign of the gap changing, else 0.0. NaN for the
// first `length` bars.
func Converging(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := data.Len()
	length := convergeWindow(params)
	gap := gapSeries(n, seriesArg(data, params, "a"), seriesArg(data, params, "b"))
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length {
			out[i] = math.NaN()
			continue
		}
		if _, ok := closureRate(gap, i, length); ok {
			out[i] = 1
		}
	}
	return out, nil
}

// BarsToCross returns the projected number of bars until a crosses b, from the
// current gap and its average closure over the last `length` bars. NaN when
// the pair is not converging (diverging, flat, crossed inside the window, or
// warmup).
func BarsToCross(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := data.Len()
	length := convergeWindow(params)
	gap := gapSeries(n, seriesArg(data, params, "a"), seriesArg(data, params, "b"))
	out := NaN(n)
	for i := 0; i < n; i++ {
		if rate, ok := closureRate(gap, i, length); ok {
			out[i] = math.Abs(gap[i]) / rate
		}
	}
	return out, nil
}
