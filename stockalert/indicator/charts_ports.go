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
