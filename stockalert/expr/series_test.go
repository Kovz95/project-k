package expr

import (
	"math"
	"testing"

	"stockalert/indicator"
)

func TestExtractIndicatorOperands(t *testing.T) {
	conditions := []string{
		"rsi(14)[-1] < 30",                                     // rsi(14)
		"close[-1] > sma(50)[-1]",                             // sma(50), close skipped
		"(sma(20)[-1] > close[-1]) and (sma(20)[-2] <= close[-2])", // sma(20) once (dedup)
		"harsi_close(period=14, smoothing=1)[-1] > 0",         // harsi_close
		"price_above_ma: 20 (EMA)",                            // catalog -> ema(20)
	}
	ops, err := ExtractIndicatorOperands(conditions)
	if err != nil {
		t.Fatalf("err: %v", err)
	}
	got := map[string]bool{}
	for _, op := range ops {
		got[OperandLabel(op)] = true
	}
	for _, want := range []string{"rsi(14)", "sma(50)", "sma(20)", "harsi_close(14)", "ema(20)"} {
		if !got[want] {
			t.Errorf("missing operand %q; got labels %v", want, got)
		}
	}
	// close/open/etc must never appear.
	for label := range got {
		if label == "close" || label == "open" || label == "high" || label == "low" || label == "volume" {
			t.Errorf("price column leaked into operands: %q", label)
		}
	}
}

func TestPaneFor(t *testing.T) {
	cases := []struct {
		name        string
		wantPane    string
		wantOverlay bool
	}{
		{"sma", "price", true},
		{"ema", "price", true},
		{"bbands", "price", true},
		{"supertrend_upper", "price", true},
		{"rsi", "rsi", false},
		{"macd_line", "macd", false},
		{"harsi_close", "harsi", false},
		{"harsi", "harsi", false}, // alias -> harsi_flip -> "harsi"
		{"cci", "cci", false},
		{"ma_distance_pct", "ma_distance_pct", false},
		{"rolling_median", "price", true},   // price-scale, overlays like an MA
		{"median", "price", true},           // alias -> rolling_median
		{"mad", "mad", false},               // dispersion, own pane
		{"robust_zscore", "robust_zscore", false},
		{"skew", "skew", false},
		{"kurtosis", "kurtosis", false},
		{"winsor_zscore", "winsor_zscore", false},
		{"entropy", "entropy", false},
	}
	for _, c := range cases {
		pane, overlay := PaneFor(c.name)
		if pane != c.wantPane || overlay != c.wantOverlay {
			t.Errorf("PaneFor(%q) = (%q,%v), want (%q,%v)", c.name, pane, overlay, c.wantPane, c.wantOverlay)
		}
	}
}

func TestComputeOperandSeries(t *testing.T) {
	data := testOHLCV(100)
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	op, err := ParseOperand("sma(20)[-1]")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	series, err := eval.ComputeOperandSeries(data, op, nil)
	if err != nil {
		t.Fatalf("compute: %v", err)
	}
	if len(series) != data.Len() {
		t.Fatalf("series length %d != bars %d", len(series), data.Len())
	}
	if math.IsNaN(series[len(series)-1]) {
		t.Errorf("last SMA value should be finite")
	}
}
