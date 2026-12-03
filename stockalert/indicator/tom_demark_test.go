package indicator

import (
	"math"
	"testing"
)

func TestTDOscillatorsFinite(t *testing.T) {
	data := testOHLCV(300)

	dem, _ := TDDeMarker(data, map[string]interface{}{})
	finiteLast(t, "td_demarker", dem)
	rei, _ := TDREI(data, map[string]interface{}{})
	finiteLast(t, "td_rei", rei)
}

func TestTDDeMarkerBoundsAndWarmup(t *testing.T) {
	data := testOHLCV(200)
	period := 13
	dem, _ := TDDeMarker(data, map[string]interface{}{"timeperiod": period})

	if len(dem) != len(data.Close) {
		t.Fatalf("length mismatch: got %d want %d", len(dem), len(data.Close))
	}
	// Warmup: first `period` bars are NaN, and everything after is finite in [0,1].
	for i := 0; i < period; i++ {
		if !math.IsNaN(dem[i]) {
			t.Errorf("bar %d should be NaN warmup, got %v", i, dem[i])
		}
	}
	for i := period; i < len(dem); i++ {
		v := dem[i]
		if math.IsNaN(v) || v < 0 || v > 1 {
			t.Errorf("demarker out of [0,1] at %d: %v", i, v)
		}
	}
}

func TestTDREIBoundsAndWarmup(t *testing.T) {
	data := testOHLCV(200)
	period := 5
	rei, _ := TDREI(data, map[string]interface{}{"timeperiod": period})

	if len(rei) != len(data.Close) {
		t.Fatalf("length mismatch: got %d want %d", len(rei), len(data.Close))
	}
	// First valid bar is period+5 (oldest window bar needs index-6 >= 0).
	warmup := period + 5
	for i := 0; i < warmup; i++ {
		if !math.IsNaN(rei[i]) {
			t.Errorf("bar %d should be NaN warmup, got %v", i, rei[i])
		}
	}
	for i := warmup; i < len(rei); i++ {
		v := rei[i]
		if math.IsNaN(v) || v < -100.0001 || v > 100.0001 {
			t.Errorf("rei out of [-100,100] at %d: %v", i, v)
		}
	}
}

// TestTDDeMarkerMonotoneSeries: on a strictly rising series every bar is an
// up-move, so DeMax dominates and DeMarker pins at 1.0 (fully overbought).
func TestTDDeMarkerMonotoneSeries(t *testing.T) {
	n := 60
	data := &OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
	}
	for i := 0; i < n; i++ {
		base := 100.0 + float64(i)
		data.Open[i], data.High[i], data.Low[i], data.Close[i] = base, base+0.5, base-0.5, base
		data.Volume[i] = 1000
	}
	dem, _ := TDDeMarker(data, map[string]interface{}{"timeperiod": 13})
	last := dem[len(dem)-1]
	if math.Abs(last-1.0) > 1e-9 {
		t.Errorf("rising series should give DeMarker=1.0, got %v", last)
	}
}
