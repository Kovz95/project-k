package indicator

import (
	"math"
)

// CUSUM change points: Charts' Change Points (CUSUM), the markers it draws on the candles. Written from Charts'
// TypeScript, number for number (indicator-gaps-plan.md step 5); Charts draws these since one-indicator-library step 8
// part 2 (reit-viz lib/engine/charts.ts computeCusumChangePoints), and the TypeScript is gone.
// A two-sided Page CUSUM on each bar's log return, standardized against an EWMA baseline of the returns before it
// (half-life `baseline` bars, 5 at the least): the mean's sums take z = (r − μ) ÷ σ, the volatility's (z² − 1) ÷ √2,
// each less the drift k. A sum above h is an alarm: in the order mean up, mean down, volatility up, volatility down,
// the first one over fires, every sum goes back to 0, and the next 5 bars test nothing. The first 30 returns only
// build the baseline. The baseline moves after each bar's test, so a bar is judged against the bars before it.
// Charts reads the closes above 0; a bar without one has no reading.
//
// The baseline and the sums carry every bar since the first, so the start never fades: an alert loads every stored
// bar (start.go), and Charts draws each name from its first stored bar, so both read the same history.
//
// Params: k (0.5), h (5), baseline (100).

const (
	cusumNone = iota
	cusumMeanUp
	cusumMeanDown
	cusumVolUp
	cusumVolDown
)

// cusumAlarms gives each bar its alarm (cusumNone where the CUSUM tests and nothing fires) and whether it tests:
// false before the baseline is built and on bars without a close above 0.
func cusumAlarms(data *OHLCV, params map[string]interface{}) (alarm []int, tests []bool) {
	k := paramFloat(params, "k", 0.5)
	h := paramFloat(params, "h", 5)
	base := paramFloat(params, "baseline", 100)
	n := data.Len()
	alarm, tests = make([]int, n), make([]bool, n)
	// The closes Charts reads: finite and above 0.
	at := make([]int, 0, n)
	for i, c := range data.Close {
		if !math.IsNaN(c) && !math.IsInf(c, 0) && c > 0 {
			at = append(at, i)
		}
	}
	const warmup = 30
	alpha := 1 - math.Exp(-math.Ln2/math.Max(5, base))
	var mu, va, sp, sm, vp, vm float64
	refractory, count := 0, 0
	initialized := false
	for j := 1; j < len(at); j++ {
		r := math.Log(data.Close[at[j]] / data.Close[at[j-1]])
		if math.IsNaN(r) || math.IsInf(r, 0) {
			continue
		}
		count++
		if !initialized {
			mu, va, initialized = r, r*r+1e-10, true
			continue
		}
		if count > warmup {
			tests[at[j]] = true
		}
		if count > warmup && refractory == 0 {
			sigma := math.Sqrt(math.Max(va, 1e-12))
			z := (r - mu) / sigma
			sp = math.Max(0, sp+z-k)
			sm = math.Max(0, sm-z-k)
			v := (z*z - 1) / math.Sqrt2
			vp = math.Max(0, vp+v-k)
			vm = math.Max(0, vm-v-k)
			fired := cusumNone
			switch {
			case sp > h:
				fired = cusumMeanUp
			case sm > h:
				fired = cusumMeanDown
			case vp > h:
				fired = cusumVolUp
			case vm > h:
				fired = cusumVolDown
			}
			if fired != cusumNone {
				alarm[at[j]] = fired
				sp, sm, vp, vm = 0, 0, 0, 0
				refractory = 5
			}
		} else if refractory > 0 {
			refractory--
		}
		// The baseline moves after the test.
		d := r - mu
		mu += alpha * d
		va = (1 - alpha) * (va + alpha*d*d)
	}
	return alarm, tests
}

// cusumSide reads the alarms of one pair: 1 on up, -1 on down, 0 on any other bar the CUSUM tests.
func cusumSide(data *OHLCV, params map[string]interface{}, up, down int) []float64 {
	alarm, tests := cusumAlarms(data, params)
	out := NaN(len(alarm))
	for i, a := range alarm {
		switch {
		case a == up:
			out[i] = 1
		case a == down:
			out[i] = -1
		case tests[i]:
			out[i] = 0
		}
	}
	return out
}

// CusumMean: a shift in the returns' mean, Charts' μ+ (1) and μ− (-1) markers.
func CusumMean(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return cusumSide(data, params, cusumMeanUp, cusumMeanDown), nil
}

// CusumVol: a shift in the returns' volatility, Charts' σ+ (1) and σ− (-1) markers.
func CusumVol(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return cusumSide(data, params, cusumVolUp, cusumVolDown), nil
}
