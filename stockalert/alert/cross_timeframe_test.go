package alert

import (
	"testing"

	"stockalert/indicator"
)

func ohlcvWithDates(dates []string, closes []float64) *indicator.OHLCV {
	vol := make([]float64, len(closes))
	return &indicator.OHLCV{
		Open: closes, High: closes, Low: closes, Close: closes,
		Volume: vol,
		Dates:  dates,
	}
}

func TestReferencedTimeframes(t *testing.T) {
	cases := []struct {
		name       string
		conditions string
		primary    string
		want       []string
	}{
		{
			name:       "weekly + monthly on a daily alert",
			conditions: `["Close[-1] > sma(50)_weekly[-1]", "rsi(14)_monthly[-1] < 30"]`,
			primary:    "1d",
			want:       []string{"weekly", "monthly"},
		},
		{
			// Custom pullback setups (docs/CUSTOM_TREND_SETUP_PLAN.md) write
			// "N weekly bars ago" as change(...)_weekly: the suffix after a
			// nested call must still load the weekly bars.
			name:       "custom setup rows, weekly to daily",
			conditions: `["rsi(14)_weekly[-1] < 50", "Close[-1] < sma(50)[-1]", "change(ema(20), 1)_weekly[-1] < 0"]`,
			primary:    "1d",
			want:       []string{"weekly"},
		},
		{
			name:       "custom setup rows, daily to hourly",
			conditions: `{"condition_1": {"conditions": ["change(gap_pct(Close, highest(High, 20)), 2)_daily[-1] < 0", "rsi(14)[-1] < 30"], "combination_logic": "AND"}}`,
			primary:    "1h",
			want:       []string{"daily"},
		},
		{
			name:       "no suffix",
			conditions: `["Close[-1] > sma(50)[-1]"]`,
			primary:    "1d",
			want:       nil,
		},
		{
			name:       "suffix equal to primary is excluded",
			conditions: `["Close_daily[-1] > 0"]`,
			primary:    "1d",
			want:       nil,
		},
	}
	for _, c := range cases {
		got := ReferencedTimeframes([]byte(c.conditions), c.primary)
		if len(got) != len(c.want) {
			t.Errorf("%s: got %v want %v", c.name, got, c.want)
			continue
		}
		set := map[string]bool{}
		for _, g := range got {
			set[g] = true
		}
		for _, w := range c.want {
			if !set[w] {
				t.Errorf("%s: missing %q in %v", c.name, w, got)
			}
		}
	}
}

func TestEvaluateAlertDiagCrossTF(t *testing.T) {
	e := newTestEvaluator()

	primary := ohlcvWithDates(
		[]string{"2024-01-08", "2024-01-09", "2024-01-10"},
		[]float64{10, 11, 12},
	)
	weekly := ohlcvWithDates(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	conditions := []byte(`["Close[-1] < Close_weekly[-1]"]`)

	// With weekly data supplied: daily Close(12) < weekly Close(200) → fires.
	tfData := map[string]*indicator.OHLCV{"daily": primary, "weekly": weekly}
	triggered, diags, err := e.EvaluateAlertDiagCrossTF(primary, conditions, "AND", "TEST", tfData)
	if err != nil {
		t.Fatalf("EvaluateAlertDiagCrossTF: %v (diags=%v)", err, diags)
	}
	if !triggered {
		t.Errorf("expected cross-timeframe alert to fire (12 < 200), diags=%v", diags)
	}

	// Without weekly data: the cross-tf operand is NaN → does not fire (fail-safe).
	triggeredNoData, _, err := e.EvaluateAlertDiagCrossTF(
		primary, conditions, "AND", "TEST", map[string]*indicator.OHLCV{"daily": primary})
	if err != nil {
		t.Fatalf("EvaluateAlertDiagCrossTF (no data): %v", err)
	}
	if triggeredNoData {
		t.Error("cross-timeframe alert should not fire when the referenced timeframe is missing")
	}
}

func TestEvaluateAlertDiagCrossTF_IndicatorAligned(t *testing.T) {
	e := newTestEvaluator()

	primary := ohlcvWithDates(
		[]string{"2024-01-09", "2024-01-10"},
		[]float64{5, 6},
	)
	weekly := ohlcvWithDates(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	// sma(2)_weekly = 150 at the latest weekly bar; aligned onto both primary
	// bars. Daily Close (5,6) < 150 → fires.
	conditions := []byte(`["Close[-1] < sma(2)_weekly[-1]"]`)
	tfData := map[string]*indicator.OHLCV{"daily": primary, "weekly": weekly}
	triggered, diags, err := e.EvaluateAlertDiagCrossTF(primary, conditions, "AND", "TEST", tfData)
	if err != nil {
		t.Fatalf("EvaluateAlertDiagCrossTF: %v", err)
	}
	if !triggered {
		t.Errorf("expected Close(6) < sma(2)_weekly(150) to fire, diags=%v", diags)
	}
}
