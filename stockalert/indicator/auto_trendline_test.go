package indicator

import (
	"math"
	"testing"
)

// zigzagOHLCV builds an oscillating series (period ~10 bars) on a gentle uptrend
// so that several strict pivot highs and lows form, letting both trendlines
// resolve to finite values.
func zigzagOHLCV(n int) *OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)

	for i := 0; i < n; i++ {
		wave := 10.0 * math.Sin(float64(i)*math.Pi/5.0)
		trend := float64(i) * 0.3
		mid := 100.0 + trend + wave
		open[i] = mid
		high[i] = mid + 1.0
		low[i] = mid - 1.0
		close[i] = mid
		volume[i] = 1_000_000
	}
	return &OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

func TestComputeAutoTrendlineShapeAndPulses(t *testing.T) {
	data := zigzagOHLCV(60)
	n := 2

	yUp, yDn, newUp, newDn := computeAutoTrendline(data, n)

	want := data.Len()
	for name, s := range map[string][]float64{"yUp": yUp, "yDn": yDn, "newUp": newUp, "newDn": newDn} {
		if len(s) != want {
			t.Fatalf("%s length = %d, want %d", name, len(s), want)
		}
	}

	// Pulse series must be strictly 0 or 1.
	for i := range newUp {
		if newUp[i] != 0 && newUp[i] != 1 {
			t.Fatalf("newUp[%d] = %v, want 0 or 1", i, newUp[i])
		}
		if newDn[i] != 0 && newDn[i] != 1 {
			t.Fatalf("newDn[%d] = %v, want 0 or 1", i, newDn[i])
		}
	}

	// At least one pivot of each type should be confirmed over 60 oscillating bars.
	if sum(newUp) < 1 {
		t.Fatal("expected at least one confirmed pivot high")
	}
	if sum(newDn) < 1 {
		t.Fatal("expected at least one confirmed pivot low")
	}

	// Once two pivots form, the trendline value must become finite. The first
	// few bars (before two pivots are confirmed) must be NaN.
	if !math.IsNaN(yUp[0]) {
		t.Fatalf("yUp[0] = %v, want NaN before any pivot is confirmed", yUp[0])
	}
	if math.IsNaN(yUp[want-1]) {
		t.Fatal("yUp last bar is NaN, expected a finite resistance value")
	}
	if math.IsNaN(yDn[want-1]) {
		t.Fatal("yDn last bar is NaN, expected a finite support value")
	}
}

func TestAutoTrendlineFuncsReturnFullLengthSeries(t *testing.T) {
	data := zigzagOHLCV(60)
	params := map[string]interface{}{"length": 2}

	funcs := map[string]IndicatorFunc{
		"upper":              AutoTrendlineUpper,
		"lower":              AutoTrendlineLower,
		"break_up":           AutoTrendlineBreakUp,
		"break_down":         AutoTrendlineBreakDown,
		"cross_upper":        AutoTrendlineCrossUpper,
		"cross_lower":        AutoTrendlineCrossLower,
		"cross_any":          AutoTrendlineCrossAny,
		"resistance_changed": AutoTrendlineResistanceChanged,
		"support_changed":    AutoTrendlineSupportChanged,
		"new":                AutoTrendlineNew,
	}

	for name, fn := range funcs {
		out, err := fn(data, params)
		if err != nil {
			t.Fatalf("%s returned error: %v", name, err)
		}
		if len(out) != data.Len() {
			t.Fatalf("%s length = %d, want %d", name, len(out), data.Len())
		}
	}

	// The pulse-style funcs must produce strictly 0/1 series.
	pulseFuncs := []string{"break_up", "break_down", "cross_upper", "cross_lower", "cross_any", "resistance_changed", "support_changed", "new"}
	for _, name := range pulseFuncs {
		out, _ := funcs[name](data, params)
		for i, v := range out {
			if v != 0 && v != 1 {
				t.Fatalf("%s[%d] = %v, want 0 or 1", name, i, v)
			}
		}
	}
}

func TestAutoTrendlineRegistered(t *testing.T) {
	r := NewDefaultRegistry()
	names := []string{
		"auto_trendline_upper", "auto_trendline_lower", "auto_trendline_break_up",
		"auto_trendline_break_down", "auto_trendline_cross_upper", "auto_trendline_cross_lower",
		"auto_trendline_cross_any", "auto_trendline_resistance_changed",
		"auto_trendline_support_changed", "auto_trendline_new",
	}
	for _, name := range names {
		if _, ok := r.Get(name); !ok {
			t.Fatalf("indicator %q not registered", name)
		}
	}
}

func sum(s []float64) float64 {
	total := 0.0
	for _, v := range s {
		total += v
	}
	return total
}
