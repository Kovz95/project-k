package expr

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"stockalert/indicator"
)

// ComputeOperandSeries computes the full, bar-aligned series for an operand
// (an indicator or a price column), WITHOUT applying its [-n] specifier. It is
// the charting counterpart to resolveOperand, which reduces the series to a
// single scalar at the specifier. Leading un-computable bars are math.NaN().
//
// It reuses the evaluator's computeSeries, so alias resolution, nested
// indicator inputs, positional-param remapping and panic-recovery all behave
// exactly as they do during scanning/alerting.
func (e *Evaluator) ComputeOperandSeries(data *indicator.OHLCV, op *Operand, ctx map[string]interface{}) ([]float64, error) {
	return e.computeSeries(data, op, ctx)
}

// priceColumns are operands already drawn by a chart's candlestick/volume
// series, so they are not surfaced as separate indicator lines.
var priceColumns = map[string]bool{
	"close": true, "open": true, "high": true, "low": true, "volume": true,
}

// ExtractIndicatorOperands parses condition strings and returns the distinct
// indicator operands they reference (top level only), for charting. Numeric
// literals and bare price columns are skipped. Catalog shorthands are expanded
// first and compound and/or expressions are split into their leaf comparisons,
// mirroring EvalCondition, so it works on whatever the scanner stored.
//
// Unparseable leaves are skipped rather than failing the whole set.
func ExtractIndicatorOperands(conditions []string) ([]*Operand, error) {
	var out []*Operand
	seen := make(map[string]bool)

	var collect func(cond string)
	collect = func(cond string) {
		cond = strings.TrimSpace(cond)
		if cond == "" {
			return
		}
		if expanded := ExpandCatalogCondition(cond); expanded != "" {
			cond = expanded
		}
		// Split top-level and/or into leaf comparisons (crossovers etc.).
		if boolOp, left, right := splitOnBoolKeyword(cond); boolOp != "" {
			collect(left)
			collect(right)
			return
		}
		comp, err := ParseCondition(cond)
		if err != nil {
			return
		}
		for _, op := range []*Operand{comp.Left, comp.Right} {
			if op == nil || op.IsNum {
				continue
			}
			if priceColumns[resolveIndicatorName(strings.ToLower(op.Indicator))] {
				continue
			}
			key := operandKey(op)
			if seen[key] {
				continue
			}
			seen[key] = true
			out = append(out, op)
		}
	}

	for _, c := range conditions {
		collect(c)
	}
	return out, nil
}

// operandKey is a stable identity for an indicator operand (canonical name +
// sorted params + timeframe), used to de-duplicate repeated references across conditions.
func operandKey(op *Operand) string {
	keys := make([]string, 0, len(op.Params))
	for k := range op.Params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString(resolveIndicatorName(strings.ToLower(op.Indicator)))
	for _, k := range keys {
		fmt.Fprintf(&b, "|%s=%s", k, formatParam(op.Params[k]))
	}
	// ema(20) and ema(20)_weekly are two operands (two lines on a chart, two values in a scan row).
	if op.Timeframe != "" {
		b.WriteString("|@" + op.Timeframe)
	}
	return b.String()
}

// OperandLabel builds a concise human label for an indicator operand, e.g.
// "rsi(14)", "sma(50)", "harsi_close(14)", "macd_line(12,26,9)". Falls back to
// a generic name(k=v, ...) form, or the bare name when there are no params.
// A cross-timeframe operand keeps its suffix ("ema(20)_weekly"), so it isn't
// named like the same indicator on the chart's own bars.
func OperandLabel(op *Operand) string {
	if op.Timeframe != "" {
		return operandLabel(op) + "_" + op.Timeframe
	}
	return operandLabel(op)
}

func operandLabel(op *Operand) string {
	name := strings.ToLower(op.Indicator)
	// Two-operand transforms (crossover family, convergence family): render as
	// name(a, b[, length]) so e.g. bars_to_cross(Close, sma(200), 3) and
	// bars_to_cross(Close, sma(50), 3) get distinct scanner column labels
	// instead of both collapsing to "bars_to_cross(3)".
	if a, okA := op.Params["a"]; okA {
		if b, okB := op.Params["b"]; okB {
			parts := []string{formatParam(a), formatParam(b)}
			if l, ok := op.Params["length"]; ok {
				parts = append(parts, formatParam(l))
			}
			return fmt.Sprintf("%s(%s)", name, strings.Join(parts, ", "))
		}
	}
	// Common single "length" params, in preference order.
	for _, k := range []string{"timeperiod", "period", "length", "ma_len"} {
		if v, ok := op.Params[k]; ok {
			return fmt.Sprintf("%s(%s)", name, formatParam(v))
		}
	}
	// MACD-style triple.
	if f, ok := op.Params["fast_period"]; ok {
		s := op.Params["slow_period"]
		sig := op.Params["signal_period"]
		return fmt.Sprintf("%s(%s,%s,%s)", name, formatParam(f), formatParam(s), formatParam(sig))
	}
	if len(op.Params) == 0 {
		return name
	}
	keys := make([]string, 0, len(op.Params))
	for k := range op.Params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("%s=%s", k, formatParam(op.Params[k])))
	}
	return fmt.Sprintf("%s(%s)", name, strings.Join(parts, ", "))
}

// overlayIndicators draw on the same price axis as the candlesticks. Everything
// not listed here is treated as an oscillator and given its own pane.
var overlayIndicators = map[string]bool{
	// Moving averages
	"sma": true, "ema": true, "hma": true, "wma": true, "rma": true,
	"frama": true, "kama": true, "lsma": true, "slsma": true, "t3": true,
	"dema": true, "tema": true, "alma": true, "trima": true, "vwma": true, "zlema": true,
	"vidya": true, "mcginley": true, "kalman": true, "linear_reg": true, "vwap": true, "anchored_vwap": true,
	// Robust location (price-scale, like a moving average)
	"rolling_median": true, "percentile": true,
	// Bands / stops / channels (price-scale lines)
	"bbands":           true,
	"sar":              true,
	"supertrend_upper": true, "supertrend_lower": true, "supertrend_line": true,
	"donchian_upper": true, "donchian_lower": true, "donchian_basis": true,
	"keltner_upper": true, "keltner_middle": true, "keltner_lower": true,
	"tdst_resistance": true, "tdst_support": true,
	"ichimoku_conversion": true, "ichimoku_base": true, "ichimoku_span_a": true,
	"ichimoku_span_b": true, "ichimoku_lagging": true,
	"ichimoku_cloud_top": true, "ichimoku_cloud_bottom": true,
	"auto_trendline_upper": true, "auto_trendline_lower": true,
	"macd_sr_support": true, "macd_sr_resistance": true,
	"trend_magic": true,
	"kalman_trend": true, "kalman_trend_upper": true, "kalman_trend_lower": true,
	"trendlines_v2_support": true, "trendlines_v2_resistance": true,
}

// PaneFor classifies an indicator by where it should be drawn on a chart:
// ("price", true) for overlays that share the candlestick axis, or an
// oscillator pane id (grouped by indicator family so unlike-scaled oscillators
// never share an axis) with overlay=false. Aliases are resolved first.
func PaneFor(name string) (pane string, overlay bool) {
	n := resolveIndicatorName(strings.ToLower(name))
	if overlayIndicators[n] {
		return "price", true
	}
	switch {
	case n == "converging", n == "bars_to_cross": // convergence family: bars / 0-1 pulse
		return "converge", false
	case n == "gap", n == "gap_pct", n == "relative_gap": // distance between two operands
		return "gap", false
	case strings.HasPrefix(n, "macd_sr_"): // dist / count / pulse series (support & resistance are overlays)
		return "macd_sr", false
	case strings.HasPrefix(n, "macd"):
		return "macd", false
	case strings.HasPrefix(n, "harsi"):
		return "harsi", false
	case strings.HasPrefix(n, "stoch"), strings.HasPrefix(n, "slow_stoch"):
		return "stoch", false
	case strings.HasPrefix(n, "obv_macd"):
		return "obv_macd", false
	case strings.HasPrefix(n, "ma_slope_curve"):
		return "ma_slope_curve", false
	case strings.HasPrefix(n, "kalman_roc_stoch"):
		return "kalman", false
	case strings.HasPrefix(n, "donchian"): // width / position (upper/lower/basis are overlays)
		return "donchian", false
	case strings.HasPrefix(n, "ichimoku"): // cloud_signal etc.
		return "ichimoku", false
	case strings.HasPrefix(n, "supertrend"): // direction signal
		return "supertrend", false
	default:
		return n, false
	}
}

// formatParam renders a param value compactly (ints without a decimal, nested
// operands by their own label).
func formatParam(v interface{}) string {
	switch n := v.(type) {
	case int:
		return strconv.Itoa(n)
	case int64:
		return strconv.FormatInt(n, 10)
	case float64:
		if n == float64(int64(n)) {
			return strconv.FormatInt(int64(n), 10)
		}
		return strconv.FormatFloat(n, 'g', -1, 64)
	case string:
		return n
	case *Operand:
		return OperandLabel(n)
	default:
		return fmt.Sprintf("%v", v)
	}
}
