// Package indicator: generic series transforms.
//
// Unlike the base indicators, these operate ON another indicator/column series
// (or a pair of them), so they compose over the whole registry. The input
// operand(s) arrive either as a pre-computed series under "_computed_<key>"
// (when the expression nests an indicator, e.g. crossover(rsi(14), 30)), as a
// bare column name string ("close"), or as a numeric constant that is broadcast
// to a flat series.
//
// All functions honour the standard contract: the returned slice has
// len == len(data.Close) and leading un-computable bars are math.NaN(). Boolean
// transforms return 1.0 / 0.0 (never NaN except during warmup) so they can be
// compared with `> 0` / `== 1` and nested inside bars_since / streak.
package indicator

import "math"

// seriesArg resolves one argument of a transform to a full-length series.
// Resolution order: a nested pre-computed series ("_computed_<key>"), a column
// name string, then a numeric constant broadcast across every bar. Returns nil
// when the key is absent or unresolvable, which callers treat as all-NaN.
func seriesArg(data *OHLCV, params map[string]interface{}, key string) []float64 {
	if c, ok := params["_computed_"+key]; ok {
		if s, ok := c.([]float64); ok {
			return s
		}
	}
	v, ok := params[key]
	if !ok {
		return nil
	}
	switch val := v.(type) {
	case string:
		if col, err := data.Column(columnName(val)); err == nil {
			return col
		}
		return nil
	case float64:
		return constSeries(len(data.Close), val)
	case int:
		return constSeries(len(data.Close), float64(val))
	case int64:
		return constSeries(len(data.Close), float64(val))
	}
	return nil
}

// columnName normalizes a user-typed column token to the exact casing OHLCV.Column
// expects ("close" → "Close", "hl2" → "HL2").
func columnName(s string) string {
	switch s {
	case "close", "Close", "CLOSE":
		return "Close"
	case "open", "Open", "OPEN":
		return "Open"
	case "high", "High", "HIGH":
		return "High"
	case "low", "Low", "LOW":
		return "Low"
	case "volume", "Volume", "VOLUME":
		return "Volume"
	case "hl2", "HL2":
		return "HL2"
	case "hlc3", "HLC3":
		return "HLC3"
	case "ohlc4", "OHLC4":
		return "OHLC4"
	case "hlcc4", "HLCC4":
		return "HLCC4"
	}
	return s
}

// constSeries returns a length-n slice with every element set to v.
func constSeries(n int, v float64) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = v
	}
	return out
}

// --- Crossover family (two-series) ---

// Crossover returns 1.0 on bars where series a crosses strictly above series b
// (a was <= b on the prior bar and > b now), else 0.0.
// Args: a, b (nested indicator, column, or constant).
func Crossover(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	a := seriesArg(data, params, "a")
	b := seriesArg(data, params, "b")
	return crossImpl(data.Len(), a, b, true, false), nil
}

// Crossunder returns 1.0 on bars where a crosses strictly below b, else 0.0.
func Crossunder(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	a := seriesArg(data, params, "a")
	b := seriesArg(data, params, "b")
	return crossImpl(data.Len(), a, b, false, true), nil
}

// Cross returns 1.0 on bars where a crosses b in either direction, else 0.0.
func Cross(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	a := seriesArg(data, params, "a")
	b := seriesArg(data, params, "b")
	return crossImpl(data.Len(), a, b, true, true), nil
}

// crossImpl detects cross events between a and b. up enables above-crosses, down
// enables below-crosses. Any NaN among the two current or two prior values makes
// that bar 0 (no detectable cross). Bar 0 is always 0 (no prior bar).
func crossImpl(n int, a, b []float64, up, down bool) []float64 {
	out := make([]float64, n)
	if len(a) != n || len(b) != n {
		// Missing operand: no crosses.
		return out
	}
	for i := 1; i < n; i++ {
		a0, a1 := a[i-1], a[i]
		b0, b1 := b[i-1], b[i]
		if math.IsNaN(a0) || math.IsNaN(a1) || math.IsNaN(b0) || math.IsNaN(b1) {
			continue
		}
		if up && a0 <= b0 && a1 > b1 {
			out[i] = 1
		} else if down && a0 >= b0 && a1 < b1 {
			out[i] = 1
		}
	}
	return out
}

// --- Direction / change (single-series) ---

// Rising returns 1.0 when the input has strictly increased on each of the last
// `length` bars (input[i] > input[i-1] > ... > input[i-length]), else 0.0.
// Args: input (nested indicator/column), length (int, default 1).
func Rising(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return monotonic(data, params, true), nil
}

// Falling returns 1.0 when the input has strictly decreased on each of the last
// `length` bars, else 0.0. Args: input, length (int, default 1).
func Falling(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return monotonic(data, params, false), nil
}

func monotonic(data *OHLCV, params map[string]interface{}, up bool) []float64 {
	x := resolveInput(data, params)
	length := paramInt(params, "length", 1)
	if length < 1 {
		length = 1
	}
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length {
			out[i] = math.NaN()
			continue
		}
		ok := true
		for k := 0; k < length; k++ {
			cur, prev := x[i-k], x[i-k-1]
			if math.IsNaN(cur) || math.IsNaN(prev) || (up && cur <= prev) || (!up && cur >= prev) {
				ok = false
				break
			}
		}
		if ok {
			out[i] = 1
		}
	}
	return out
}

// Change returns input[i] - input[i-length] (the momentum / difference of any
// series over `length` bars). Args: input, length (int, default 1).
func Change(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	length := paramInt(params, "length", 1)
	if length < 1 {
		length = 1
	}
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length || math.IsNaN(x[i]) || math.IsNaN(x[i-length]) {
			out[i] = math.NaN()
			continue
		}
		out[i] = x[i] - x[i-length]
	}
	return out, nil
}

// Highest returns the rolling maximum of the input over `length` bars.
// Args: input, length (int, default 14).
func Highest(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	length := paramInt(params, "length", 14)
	if length < 1 {
		length = 1
	}
	return rollingExtreme(x, length, true), nil
}

// Lowest returns the rolling minimum of the input over `length` bars.
// Args: input, length (int, default 14).
func Lowest(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	length := paramInt(params, "length", 14)
	if length < 1 {
		length = 1
	}
	return rollingExtreme(x, length, false), nil
}

// rollingExtreme is a NaN-skipping rolling max/min over a window. A window with
// no finite value is NaN.
func rollingExtreme(x []float64, length int, max bool) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		best := math.NaN()
		for j := i - length + 1; j <= i; j++ {
			v := x[j]
			if math.IsNaN(v) {
				continue
			}
			if math.IsNaN(best) || (max && v > best) || (!max && v < best) {
				best = v
			}
		}
		out[i] = best
	}
	return out
}

// Slope returns the least-squares linear-regression slope of the input over the
// trailing `length` bars (change in input per bar). Args: input, length (int,
// default 14). Windows containing any NaN are NaN.
func Slope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	length := paramInt(params, "length", 14)
	if length < 2 {
		length = 2
	}
	n := len(x)
	out := make([]float64, n)
	// Precompute x-axis sums for a 0..length-1 index window.
	m := float64(length)
	sumX := m * (m - 1) / 2
	sumXX := (m - 1) * m * (2*m - 1) / 6
	denom := m*sumXX - sumX*sumX
	for i := 0; i < n; i++ {
		if i < length-1 || denom == 0 {
			out[i] = math.NaN()
			continue
		}
		var sumY, sumXY float64
		bad := false
		for k := 0; k < length; k++ {
			y := x[i-length+1+k]
			if math.IsNaN(y) {
				bad = true
				break
			}
			sumY += y
			sumXY += float64(k) * y
		}
		if bad {
			out[i] = math.NaN()
			continue
		}
		out[i] = (m*sumXY - sumX*sumY) / denom
	}
	return out, nil
}

// --- Event counting (single-series, treats input > 0 as "true") ---

// BarsSince returns the number of bars since the input series was last truthy
// (> 0). The current bar is 0 when it is itself truthy. Bars before the first
// truthy occurrence are NaN. Args: input (typically a boolean transform such as
// crossover(...) or an arithmetic spread like close - ema(20)).
func BarsSince(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	n := len(x)
	out := make([]float64, n)
	last := -1
	for i := 0; i < n; i++ {
		if !math.IsNaN(x[i]) && x[i] > 0 {
			last = i
		}
		if last < 0 {
			out[i] = math.NaN()
		} else {
			out[i] = float64(i - last)
		}
	}
	return out, nil
}

// Streak returns the number of consecutive most-recent bars (including the
// current one) on which the input was truthy (> 0); 0 when the current bar is
// not truthy. Args: input.
func Streak(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	n := len(x)
	out := make([]float64, n)
	run := 0.0
	for i := 0; i < n; i++ {
		if !math.IsNaN(x[i]) && x[i] > 0 {
			run++
		} else {
			run = 0
		}
		out[i] = run
	}
	return out, nil
}

// Abs returns the absolute value of the input on every bar (NaN stays NaN).
// Args: input. Add Alert's Pivot S/R "near any" and "any crossover" read
// `abs(pivot_sr(...)[-1]) == 1` / `== 2`.
func Abs(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i, v := range x {
		out[i] = math.Abs(v)
	}
	return out, nil
}
