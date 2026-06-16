package expr

import (
	"math"
	"testing"

	"stockalert/indicator"
)

// zigzagOHLCV builds an oscillating series so that pivot highs/lows form and the
// auto-trendline indicators resolve to finite values.
func zigzagOHLCV(n int) *indicator.OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)

	for i := 0; i < n; i++ {
		wave := 10.0 * math.Sin(float64(i)*math.Pi/5.0)
		mid := 100.0 + float64(i)*0.3 + wave
		open[i] = mid
		high[i] = mid + 1.0
		low[i] = mid - 1.0
		close[i] = mid
		volume[i] = 1_000_000
	}
	return &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

func TestEvalAutoTrendlineConditions(t *testing.T) {
	data := zigzagOHLCV(60)
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	// Every emitted condition shape from the UI must parse and evaluate without error.
	conditions := []string{
		"auto_trendline_break_up(length=2)[-1] == 1",
		"auto_trendline_break_down(length=2)[-1] == 1",
		"auto_trendline_cross_upper(length=2)[-1] == 1",
		"auto_trendline_cross_lower(length=2)[-1] == 1",
		"auto_trendline_cross_any(length=2)[-1] == 1",
		"Close[-1] > auto_trendline_upper(length=2)[-1]",
		"Close[-1] < auto_trendline_lower(length=2)[-1]",
		"auto_trendline_resistance_changed(length=2)[-1] == 1",
		"auto_trendline_support_changed(length=2)[-1] == 1",
		"auto_trendline_new(length=2)[-1] == 1",
	}
	for _, cond := range conditions {
		if _, err := eval.EvalCondition(data, cond, nil); err != nil {
			t.Fatalf("EvalCondition(%q): %v", cond, err)
		}
	}

	// The resistance line should resolve to a finite, positive value on the
	// oscillating series — a meaningful end-to-end check through the evaluator.
	ok, err := eval.EvalCondition(data, "auto_trendline_upper(length=2)[-1] > 0", nil)
	if err != nil {
		t.Fatalf("EvalCondition(upper>0): %v", err)
	}
	if !ok {
		t.Fatal("expected auto_trendline_upper(length=2)[-1] > 0 to be true")
	}
}
