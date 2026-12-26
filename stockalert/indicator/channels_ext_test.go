package indicator

import (
	"math"
	"testing"
)

func TestVWAP(t *testing.T) {
	data := testOHLCV(60)
	out, err := VWAP(data, map[string]interface{}{"timeperiod": 20})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 60 {
		t.Fatalf("vwap len=%d", len(out))
	}
	for i := 0; i < 19; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("vwap warmup index %d should be NaN, got %v", i, out[i])
		}
	}
	v := out[len(out)-1]
	if math.IsNaN(v) || v <= 0 {
		t.Fatalf("vwap last value should be a positive number, got %v", v)
	}
	// VWAP should sit within the price envelope of the data.
	if v < data.Low[len(data.Low)-1]-50 || v > data.High[len(data.High)-1]+50 {
		t.Fatalf("vwap last value %v implausible vs price", v)
	}
}

func TestKeltner(t *testing.T) {
	data := testOHLCV(80)
	params := map[string]interface{}{"timeperiod": 20, "mult": 2.0, "atr_period": 10}
	upper, err := KeltnerUpper(data, params)
	if err != nil {
		t.Fatal(err)
	}
	middle, err := KeltnerMiddle(data, params)
	if err != nil {
		t.Fatal(err)
	}
	lower, err := KeltnerLower(data, params)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		out  []float64
	}{{"keltner_upper", upper}, {"keltner_middle", middle}, {"keltner_lower", lower}} {
		if len(tc.out) != 80 {
			t.Fatalf("%s len=%d, want 80", tc.name, len(tc.out))
		}
		if !math.IsNaN(tc.out[0]) {
			t.Fatalf("%s warmup index 0 should be NaN, got %v", tc.name, tc.out[0])
		}
	}
	// After warmup: upper >= middle >= lower.
	for i := 20; i < 80; i++ {
		if math.IsNaN(upper[i]) || math.IsNaN(middle[i]) || math.IsNaN(lower[i]) {
			continue
		}
		if !(upper[i] >= middle[i] && middle[i] >= lower[i]) {
			t.Fatalf("keltner ordering violated at %d: upper=%v middle=%v lower=%v",
				i, upper[i], middle[i], lower[i])
		}
	}
	if math.IsNaN(upper[79]) {
		t.Fatal("keltner_upper last value should be finite")
	}
}
