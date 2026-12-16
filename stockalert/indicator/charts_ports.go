package indicator

import (
	"fmt"
	"math"
)

// Indicators ported from viz's Charts (reit-viz/docs/indicator-set-parity-plan.md step 8, choice B1), so the Scanner and
// alerts can read what Charts draws. Each must give Charts' own numbers (reit-viz/client/src/lib/quantIndicators.ts):
// stockalert/expr/testdata/indicator_parity.json holds Charts' line for each, and indicator_parity_test.go fails where
// the two part. Each reads its input (`input=`, default the close) and only bars up to the one it is read on.

// bollingerSample: Charts' Bollinger statistics for %B and bandwidth (quantIndicators.ts bollingerStats): the SMA basis
// and the sample σ (÷ period − 1) over period bars, NaN where the window holds a NaN. Charts' Bollinger Bands, and the
// engine's bbands, use the population σ: these bands are √(n/(n−1)) wider, 2.6% at 20 bars.
func bollingerSample(x []float64, period int) (mean, sd []float64) {
	n := len(x)
	mean, sd = make([]float64, n), make([]float64, n)
	for i := range x {
		mean[i], sd[i] = math.NaN(), math.NaN()
		if i < period-1 {
			continue
		}
		sum := 0.0
		for j := i - period + 1; j <= i; j++ {
			sum += x[j]
		}
		m := sum / float64(period)
		ss := 0.0
		for j := i - period + 1; j <= i; j++ {
			ss += (x[j] - m) * (x[j] - m)
		}
		if !math.IsNaN(ss) {
			mean[i], sd[i] = m, math.Sqrt(ss/float64(period-1))
		}
	}
	return mean, sd
}

func bollingerParams(params map[string]interface{}, name string) (int, float64, error) {
	period := paramInt(params, "timeperiod", 20)
	if period < 3 {
		return 0, 0, fmt.Errorf("%s timeperiod must be >= 3, got %d", name, period)
	}
	return period, paramFloat(params, "std_dev", 2.0), nil
}

// BBPercentB: where the input sits between its Bollinger Bands, (x − lower) ÷ (upper − lower): 0 on the lower band, 1 on
// the upper, beyond them outside. The bands are the SMA ± std_dev sample σ (see bollingerSample). Params: timeperiod
// (20), std_dev (2), input. No reading where the bands touch.
func BBPercentB(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, mult, err := bollingerParams(params, "bb_percent_b")
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	mean, sd := bollingerSample(x, period)
	out := make([]float64, len(x))
	for i := range out {
		out[i] = math.NaN()
		if span := 2 * mult * sd[i]; span > 0 {
			out[i] = (x[i] - (mean[i] - mult*sd[i])) / span
		}
	}
	return out, nil
}

// BBWidth: the Bollinger Bands' width as a percent of the basis, 2 × std_dev × σ ÷ |basis| × 100, on the same bands as
// bb_percent_b. Params: timeperiod (20), std_dev (2), input. No reading on a basis of 0.
func BBWidth(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, mult, err := bollingerParams(params, "bb_width")
	if err != nil {
		return nil, err
	}
	mean, sd := bollingerSample(resolveInput(data, params), period)
	out := make([]float64, len(mean))
	for i := range out {
		out[i] = math.NaN()
		if m := math.Abs(mean[i]); m > 1e-12 {
			out[i] = 2 * mult * sd[i] / m * 100
		}
	}
	return out, nil
}

// Drawdown: percent below the highest input of the last timeperiod bars (252), the bar itself included: 0 at the high,
// negative below it. Fewer bars than that at the start: the highest of those there are, as Charts draws it.
func Drawdown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window := paramInt(params, "timeperiod", 252)
	if window < 2 {
		return nil, fmt.Errorf("drawdown timeperiod must be >= 2, got %d", window)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if math.IsNaN(x[i]) {
			continue
		}
		hi := math.Inf(-1)
		for j := max(0, i-window+1); j <= i; j++ {
			if !math.IsNaN(x[j]) && x[j] > hi {
				hi = x[j]
			}
		}
		if hi > 0 {
			out[i] = (x[i]/hi - 1) * 100
		}
	}
	return out, nil
}

// pathOf: the sum of the absolute bar-to-bar changes over the period ending at i (period changes), or NaN.
func pathOf(x []float64, i, period int) float64 {
	path := 0.0
	for j := i - period + 1; j <= i; j++ {
		d := x[j] - x[j-1]
		if math.IsNaN(d) {
			return math.NaN()
		}
		path += math.Abs(d)
	}
	return path
}

// EfficiencyRatio: Kaufman's efficiency ratio, the net move over timeperiod bars (20) ÷ the path it took (the sum of the
// bar-to-bar moves): 1 a straight line, near 0 noise. Params: timeperiod, input. No reading on a flat path.
func EfficiencyRatio(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	if period < 2 {
		return nil, fmt.Errorf("efficiency_ratio timeperiod must be >= 2, got %d", period)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < period {
			continue
		}
		path := pathOf(x, i, period)
		if path > 0 {
			out[i] = math.Abs(x[i]-x[i-period]) / path
		}
	}
	return out, nil
}

// VHF: the Vertical Horizontal Filter, the range of the input over timeperiod bars (28) ÷ the sum of its bar-to-bar
// moves over them: high when the move is a trend, low in a range. Params: timeperiod, input. No reading on a flat path.
func VHF(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 28)
	if period < 2 {
		return nil, fmt.Errorf("vhf timeperiod must be >= 2, got %d", period)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < period {
			continue
		}
		path := pathOf(x, i, period)
		if !(path > 0) {
			continue
		}
		hi, lo := math.Inf(-1), math.Inf(1)
		for j := i - period + 1; j <= i; j++ {
			hi = math.Max(hi, x[j])
			lo = math.Min(lo, x[j])
		}
		out[i] = (hi - lo) / path
	}
	return out, nil
}

// windowOf: the input's timeperiod bars ending at i, false when one is NaN.
func windowOf(x []float64, i, window int, buf []float64) ([]float64, bool) {
	buf = buf[:0]
	for j := i - window + 1; j <= i; j++ {
		if math.IsNaN(x[j]) {
			return buf, false
		}
		buf = append(buf, x[j])
	}
	return buf, true
}

func statWindow(params map[string]interface{}, name string, least int) (int, error) {
	window := paramInt(params, "timeperiod", 63)
	if window < least {
		return 0, fmt.Errorf("%s timeperiod must be >= %d, got %d", name, least, window)
	}
	return window, nil
}

// rankInWindow: Charts' rolling percentile rank (quantIndicators.ts rollPctRank, the engine's percent_rank without
// smoothing): the share of the window's other bars at or below the bar itself, 0–100. NaN where the window has one.
func rankInWindow(x []float64, window int) []float64 {
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		below, ok := 0, true
		for j := i - window + 1; j <= i; j++ {
			if math.IsNaN(x[j]) {
				ok = false
				break
			}
			if x[j] <= x[i] {
				below++
			}
		}
		if ok {
			out[i] = float64(below-1) / float64(window-1) * 100
		}
	}
	return out
}

// MinMaxNorm: where the input sits in its range over the last timeperiod bars (63), (x − low) ÷ (high − low) × 100:
// 0 at the window's low, 100 at its high. Charts' Min-Max Normalize. No reading on a flat window.
func MinMaxNorm(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "minmax_norm", 2)
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		lo, hi := math.Inf(1), math.Inf(-1)
		for _, v := range w {
			lo, hi = math.Min(lo, v), math.Max(hi, v)
		}
		if hi > lo {
			out[i] = (x[i] - lo) / (hi - lo) * 100
		}
	}
	return out, nil
}

// IQRPosition: where the input sits against its window's quartiles (63 bars), (x − Q1) ÷ (Q3 − Q1) × 100: 0 at Q1, 100
// at Q3, unclamped; Tukey's fences sit at −150 and 250. Quartiles by linear interpolation. Charts' IQR Position.
func IQRPosition(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "iqr_position", 5)
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		q1, q3 := percentileOf(w, 25, "linear"), percentileOf(w, 75, "linear")
		if iqr := q3 - q1; iqr > 0 {
			out[i] = (x[i] - q1) / iqr * 100
		}
	}
	return out, nil
}

// RankROC: how far the input's percentile rank in its window (timeperiod, 63) moved over lookback bars (10), in rank
// points (−100 to 100). Charts' Rank Rate-of-Change.
func RankROC(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "rank_roc", 5)
	if err != nil {
		return nil, err
	}
	lookback := paramInt(params, "lookback", 10)
	if lookback < 1 {
		return nil, fmt.Errorf("rank_roc lookback must be >= 1, got %d", lookback)
	}
	rank := rankInWindow(resolveInput(data, params), window)
	out := make([]float64, len(rank))
	for i := range rank {
		out[i] = math.NaN()
		if i >= lookback {
			out[i] = rank[i] - rank[i-lookback] // NaN while either has none
		}
	}
	return out, nil
}

// PctlDispersion: the width between the window's upper (90) and lower (10) percentiles, as a percent of its median;
// the raw width when the median isn't above 0. A volatility measure one spike can't stretch. Charts' Percentile
// Dispersion. Params: timeperiod (63), upper, lower, input.
func PctlDispersion(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "pctl_dispersion", 5)
	if err != nil {
		return nil, err
	}
	clamp := func(p float64) float64 { return math.Max(0, math.Min(100, p)) }
	upper, lower := clamp(paramFloat(params, "upper", 90)), clamp(paramFloat(params, "lower", 10))
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		width := percentileOf(w, upper, "linear") - percentileOf(w, lower, "linear")
		if med := percentileOf(w, 50, "linear"); med > 0 {
			out[i] = width / med * 100
		} else {
			out[i] = width
		}
	}
	return out, nil
}

// BandPersistence: how many bars in a row the input has sat in the top or bottom pct (20) of its window (timeperiod,
// 63) by percentile rank, signed: +N in the top band, −N in the bottom, 0 in between. Charts' Band Persistence. A run
// counts back only over the bars loaded: on an alert, about 280 daily bars less the window.
func BandPersistence(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "band_persistence", 5)
	if err != nil {
		return nil, err
	}
	pct := paramFloat(params, "pct", 20)
	rank := rankInWindow(resolveInput(data, params), window)
	out := make([]float64, len(rank))
	run, prev := 0, 0
	for i, rk := range rank {
		out[i] = math.NaN()
		if math.IsNaN(rk) {
			run, prev = 0, 0
			continue
		}
		state := 0
		if rk <= pct {
			state = -1
		} else if rk >= 100-pct {
			state = 1
		}
		switch {
		case state != 0 && state == prev:
			run++
		case state == 0:
			run = 0
		default:
			run = 1
		}
		prev = state
		out[i] = float64(state * run)
	}
	return out, nil
}
