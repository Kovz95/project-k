package indicator

import (
	"math"
	"testing"
)

// ohlcvFromClose builds an OHLCV whose Close is the given series (other columns
// mirror Close). Useful for exercising rank/percentile math on a known series.
func ohlcvFromClose(closes []float64) *OHLCV {
	n := len(closes)
	o := &OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  closes,
		Volume: make([]float64, n),
	}
	copy(o.Open, closes)
	copy(o.High, closes)
	copy(o.Low, closes)
	return o
}

func TestPercentRankWarmupThenMonotonic(t *testing.T) {
	// Strictly increasing series: the current value is always the largest seen,
	// so every previous value is <= current -> percent rank is 100.
	n := 30
	closes := make([]float64, n)
	for i := range closes {
		closes[i] = float64(i)
	}
	out, err := PercentRank(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != n {
		t.Fatalf("expected %d values, got %d", n, len(out))
	}
	// The window is `length` bars with the bar itself, so bars 0..8 are warmup
	// NaN and the first computable bar is 9.
	for i := 0; i < 9; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d should be NaN warmup, got %v", i, out[i])
		}
	}
	for i := 9; i < n; i++ {
		if !(math.Abs(out[i]-100.0) <= 1e-9) {
			t.Fatalf("bar %d: increasing series should rank 100, got %v", i, out[i])
		}
	}
}

func TestPercentRankMidValue(t *testing.T) {
	// A 5-bar window: the previous 4 bars = [10,20,30,40], current = 25.
	// Two of four previous values (10, 20) are <= 25 -> 50%.
	closes := []float64{10, 20, 30, 40, 25}
	out, err := PercentRank(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	if got := out[4]; !(math.Abs(got-50.0) <= 1e-9) {
		t.Fatalf("expected 50, got %v", got)
	}
}

// TestPercentRankIsCharts pins percent_rank(N) to Charts' Percentile Rank over N
// bars: (count of the window's bars at or below the current, itself included,
// − 1) ÷ (N − 1) × 100 (reit-viz quantIndicators.ts computeRollingPercentile).
func TestPercentRankIsCharts(t *testing.T) {
	closes := []float64{5, 9, 2, 7, 7, 1, 8, 3, 7, 6, 4, 10, 7}
	const n = 6
	out, err := PercentRank(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": n})
	if err != nil {
		t.Fatal(err)
	}
	for i := n - 1; i < len(closes); i++ {
		below := 0
		for j := i - n + 1; j <= i; j++ {
			if closes[j] <= closes[i] {
				below++
			}
		}
		want := float64(below-1) / float64(n-1) * 100
		if !(math.Abs(out[i]-want) <= 1e-9) {
			t.Errorf("bar %d: percent_rank %v, Charts' %v", i, out[i], want)
		}
	}
}

func TestPercentileLinearInterpolation(t *testing.T) {
	// Sorted window 1..5 (length 5). numpy 'linear' percentiles:
	//   p0=1, p50=3 (median), p100=5, p25=2, p75=4.
	closes := []float64{5, 3, 1, 4, 2}
	cases := []struct {
		p, want float64
	}{{0, 1}, {25, 2}, {50, 3}, {75, 4}, {100, 5}}
	for _, c := range cases {
		out, err := Percentile(ohlcvFromClose(closes), map[string]interface{}{
			"timeperiod": 5, "percentile": c.p, "method": "linear",
		})
		if err != nil {
			t.Fatal(err)
		}
		if got := out[4]; math.Abs(got-c.want) > 1e-9 {
			t.Fatalf("p%.0f: expected %v, got %v", c.p, c.want, got)
		}
	}
}

func TestPercentileNearestRank(t *testing.T) {
	// Sorted window 1..10 (length 10). Nearest rank: rank = ceil(p/100 * n).
	//   p50 -> rank 5 -> value 5 ; p10 -> rank 1 -> 1 ; p100 -> rank 10 -> 10.
	closes := []float64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10}
	cases := []struct {
		p, want float64
	}{{10, 1}, {50, 5}, {55, 6}, {100, 10}}
	for _, c := range cases {
		out, err := Percentile(ohlcvFromClose(closes), map[string]interface{}{
			"timeperiod": 10, "percentile": c.p, "method": "nearest",
		})
		if err != nil {
			t.Fatal(err)
		}
		if got := out[9]; math.Abs(got-c.want) > 1e-9 {
			t.Fatalf("p%.0f nearest: expected %v, got %v", c.p, c.want, got)
		}
	}
}

func TestPercentileWarmupIsNaN(t *testing.T) {
	closes := []float64{1, 2, 3, 4, 5}
	out, err := Percentile(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 4; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d should be warmup NaN, got %v", i, out[i])
		}
	}
	if math.IsNaN(out[4]) {
		t.Fatal("last bar should be computed, got NaN")
	}
}

func TestPercentileBadMethodErrors(t *testing.T) {
	_, err := Percentile(ohlcvFromClose([]float64{1, 2, 3}), map[string]interface{}{
		"timeperiod": 3, "method": "bogus",
	})
	if err == nil {
		t.Fatal("expected error for bad method")
	}
}

func TestRegistryHasPercentileIndicators(t *testing.T) {
	r := NewDefaultRegistry()
	for _, name := range []string{"percent_rank", "percentile"} {
		if _, ok := r.Get(name); !ok {
			t.Fatalf("registry missing %q", name)
		}
	}
}
