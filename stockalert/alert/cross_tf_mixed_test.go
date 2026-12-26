package alert

import (
	"testing"

	"stockalert/indicator"
)

// A cross-timeframe operand placed INSIDE a mixed-timeframe group must resolve
// against the referenced timeframe (not NaN). Regression guard for the change
// that exposes the full timeframe map to each group's evaluation.
func TestEvaluateAlertMixed_CrossTimeframeInsideGroup(t *testing.T) {
	e := newTestEvaluator()

	daily := ohlcvWithDates(
		[]string{"2024-01-08", "2024-01-09", "2024-01-10"},
		[]float64{10, 11, 12},
	)
	weekly := ohlcvWithDates(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	dataMap := map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}

	// A single daily group whose condition compares the daily close against the
	// weekly close — a cross-timeframe operand inside the group.
	params := &MixedTimeframeParams{
		TimeframeGroups: []TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"Close[-1] < Close_weekly[-1]"}},
		},
		InterGroupLogic: "AND",
	}

	triggered, diags, err := e.EvaluateAlertMixedDiag(dataMap, params, "TEST")
	if err != nil {
		t.Fatalf("EvaluateAlertMixedDiag: %v (diags=%v)", err, diags)
	}
	if !triggered {
		t.Errorf("expected cross-tf operand inside a mixed group to fire (daily 12 < weekly 200), diags=%v", diags)
	}
}

// Same setup but the comparison is false, confirming the cross-tf value really is
// the weekly close (200), not a NaN that would make every comparison false-safe.
func TestEvaluateAlertMixed_CrossTimeframeInsideGroup_Negative(t *testing.T) {
	e := newTestEvaluator()

	daily := ohlcvWithDates(
		[]string{"2024-01-08", "2024-01-09", "2024-01-10"},
		[]float64{10, 11, 12},
	)
	weekly := ohlcvWithDates(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	dataMap := map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}

	// daily Close(12) > weekly Close(200) is false.
	params := &MixedTimeframeParams{
		TimeframeGroups: []TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"Close[-1] > Close_weekly[-1]"}},
		},
		InterGroupLogic: "AND",
	}

	triggered, _, err := e.EvaluateAlertMixedDiag(dataMap, params, "TEST")
	if err != nil {
		t.Fatalf("EvaluateAlertMixedDiag: %v", err)
	}
	if triggered {
		t.Error("expected 12 > 200 to be false")
	}
}
