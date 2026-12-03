package alert

import (
	"encoding/json"
	"strings"
	"testing"

	"stockalert/indicator"
)

// syntheticOHLCV builds a simple OHLCV with Close prices from 1 to n.
func syntheticOHLCV(n int) *indicator.OHLCV {
	close := make([]float64, n)
	for i := range close {
		close[i] = float64(i + 1)
	}
	return &indicator.OHLCV{
		Open: close, High: close, Low: close, Close: close,
		Volume: make([]float64, n),
	}
}

// newTestEvaluator creates an Evaluator with the default indicator registry.
func newTestEvaluator() *Evaluator {
	return NewEvaluator(indicator.NewDefaultRegistry())
}

func TestEvaluateAlertMixed_AND(t *testing.T) {
	e := newTestEvaluator()
	data := syntheticOHLCV(50)

	params := &MixedTimeframeParams{
		InterGroupLogic: "AND",
		TimeframeGroups: []TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"Close[-1] > 0"}},
			{Timeframe: "1wk", CombinationLogic: "AND", Conditions: []string{"Close[-1] > 0"}},
		},
	}
	dataMap := map[string]*indicator.OHLCV{
		"daily":  data,
		"weekly": data,
	}

	// Both groups true → triggered
	triggered, err := e.EvaluateAlertMixed(dataMap, params, "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !triggered {
		t.Error("expected triggered=true when both groups pass AND")
	}

	// First group false (Close[-1] < 0 can't be true for positive data) → not triggered
	params.TimeframeGroups[0].Conditions = []string{"Close[-1] < 0"}
	triggered, err = e.EvaluateAlertMixed(dataMap, params, "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if triggered {
		t.Error("expected triggered=false when first AND group fails")
	}
}

func TestEvaluateAlertMixed_OR(t *testing.T) {
	e := newTestEvaluator()
	data := syntheticOHLCV(50)

	params := &MixedTimeframeParams{
		InterGroupLogic: "OR",
		TimeframeGroups: []TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"Close[-1] > 0"}},
			{Timeframe: "1wk", CombinationLogic: "AND", Conditions: []string{"Close[-1] < 0"}},
		},
	}
	dataMap := map[string]*indicator.OHLCV{
		"daily":  data,
		"weekly": data,
	}

	// First group true → triggered (OR short-circuits)
	triggered, err := e.EvaluateAlertMixed(dataMap, params, "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !triggered {
		t.Error("expected triggered=true when first OR group passes")
	}
}

func TestEvaluateAlertMixed_MissingData(t *testing.T) {
	e := newTestEvaluator()
	data := syntheticOHLCV(50)

	params := &MixedTimeframeParams{
		InterGroupLogic: "AND",
		TimeframeGroups: []TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"Close[-1] > 0"}},
			{Timeframe: "1wk", CombinationLogic: "AND", Conditions: []string{"Close[-1] > 0"}},
		},
	}
	dataMap := map[string]*indicator.OHLCV{
		"daily": data,
		// "weekly" intentionally missing
	}

	_, err := e.EvaluateAlertMixed(dataMap, params, "AAPL")
	if err == nil {
		t.Fatal("expected error for missing timeframe data")
	}
	if !strings.Contains(err.Error(), "no price data for timeframe") {
		t.Errorf("error %q does not mention 'no price data for timeframe'", err.Error())
	}
}

func TestHasMixedTimeframeGroups(t *testing.T) {
	populated, _ := json.Marshal(MixedTimeframeParams{
		TimeframeGroups: []TimeframeGroup{{Timeframe: "1d", Conditions: []string{"Close[-1] > 0"}}},
		InterGroupLogic: "AND",
	})
	emptyGroups, _ := json.Marshal(MixedTimeframeParams{TimeframeGroups: []TimeframeGroup{}})

	cases := []struct {
		name string
		raw  []byte
		want bool
	}{
		{"nil input", nil, false},
		{"empty slice", []byte{}, false},
		{"whitespace only", []byte("   "), false},
		{"json null", []byte("null"), false},
		{"empty object", []byte("{}"), false},
		{"empty groups array", emptyGroups, false},
		{"populated groups", populated, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := HasMixedTimeframeGroups(tc.raw)
			if got != tc.want {
				t.Errorf("HasMixedTimeframeGroups(%s) = %v, want %v", tc.name, got, tc.want)
			}
		})
	}
}

func TestParseMixedTimeframeParams_Empty(t *testing.T) {
	emptyInputs := [][]byte{nil, {}, []byte("   "), []byte("null"), []byte("{}")}
	for _, raw := range emptyInputs {
		p, err := ParseMixedTimeframeParams(raw)
		if err != nil {
			t.Errorf("ParseMixedTimeframeParams(%q): unexpected error: %v", raw, err)
		}
		if p != nil {
			t.Errorf("ParseMixedTimeframeParams(%q): expected nil, got %+v", raw, p)
		}
	}
}

func TestExtractConditions_condition1Format(t *testing.T) {
	// Web Add Alert and Streamlit send: { "condition_1": { "conditions": ["..."], "combination_logic": "AND" } }
	payload := map[string]interface{}{
		"condition_1": map[string]interface{}{
			"conditions":         []string{"price_above: 150", "rsi(14)[-1] < 30"},
			"combination_logic": "AND",
		},
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}

	got, err := ExtractConditions(raw)
	if err != nil {
		t.Fatalf("ExtractConditions: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 conditions, got %d", len(got))
	}
	if got[0] != "price_above: 150" {
		t.Errorf("conditions[0] = %q, want price_above: 150", got[0])
	}
	if got[1] != "rsi(14)[-1] < 30" {
		t.Errorf("conditions[1] = %q, want rsi(14)[-1] < 30", got[1])
	}
}
