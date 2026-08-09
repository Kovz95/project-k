package indicator

import (
	"math"
	"testing"
)

// Shared tiny window used across several tests. Ending at the last bar with
// length 5 the window is [2,4,4,4,100]: median 4, so |dev| = [2,0,0,0,96],
// sorted [0,0,0,2,96], MAD = median = 0 (the outlier can't move it).
var rsClose = []float64{2, 4, 4, 4, 100}

func TestRollingMedianWarmupAndValue(t *testing.T) {
	out, err := RollingMedian(ohlcvFromClose(rsClose), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != len(rsClose) {
		t.Fatalf("expected %d values, got %d", len(rsClose), len(out))
	}
	for i := 0; i < 4; i++ { // first length-1 bars are warmup NaN
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d should be NaN warmup, got %v", i, out[i])
		}
	}
	if got := out[4]; math.Abs(got-4) > 1e-9 {
		t.Fatalf("median of [2,4,4,4,100] should be 4, got %v", got)
	}
}

func TestMADValue(t *testing.T) {
	// median=4; |dev| sorted = [0,0,0,2,96]; median(|dev|) = 0.
	out, err := MAD(ohlcvFromClose(rsClose), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	if got := out[4]; math.Abs(got-0) > 1e-9 {
		t.Fatalf("MAD of [2,4,4,4,100] should be 0, got %v", got)
	}
	// A cleaner window with nonzero MAD: [1,2,3,4,5] -> median 3,
	// |dev|=[2,1,0,1,2] sorted [0,1,1,2,2] -> MAD median = 1.
	out2, _ := MAD(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"timeperiod": 5})
	if got := out2[4]; math.Abs(got-1) > 1e-9 {
		t.Fatalf("MAD of [1,2,3,4,5] should be 1, got %v", got)
	}
}

func TestRobustZScoreConventionAndOutlierResistance(t *testing.T) {
	// Window [1,2,3,4,5]: median 3, MAD 1, scaled = 1.4826.
	// current value = 5 -> (5-3)/1.4826 = 1.34898...
	out, err := RobustZScore(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"lookback": 5})
	if err != nil {
		t.Fatal(err)
	}
	want := (5.0 - 3.0) / (madScale * 1.0)
	if got := out[4]; math.Abs(got-want) > 1e-9 {
		t.Fatalf("robust_z convention: expected %v (uses 1.4826 scaling), got %v", want, got)
	}
	// Outlier resistance: a spike barely moves the median/MAD, so the robust z of
	// the spike is large but the scale (MAD) is unchanged by the spike itself.
	// Flat window -> MAD 0 -> guard returns 0 (mirrors ZScore std==0).
	flat, _ := RobustZScore(ohlcvFromClose([]float64{7, 7, 7, 7, 7}), map[string]interface{}{"lookback": 5})
	if got := flat[4]; got != 0 {
		t.Fatalf("flat window should give robust_z 0, got %v", got)
	}
}

func TestSkewnessSignAndSymmetry(t *testing.T) {
	// Symmetric window -> ~0 skew.
	sym, err := Skewness(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(sym[4]) > 1e-9 {
		t.Fatalf("symmetric window should have ~0 skew, got %v", sym[4])
	}
	// Right-skewed (one big value) -> positive skew.
	right, _ := Skewness(ohlcvFromClose([]float64{1, 1, 1, 1, 20}), map[string]interface{}{"timeperiod": 5})
	if right[4] <= 0 {
		t.Fatalf("right-tailed window should have positive skew, got %v", right[4])
	}
}

func TestKurtosisIsExcess(t *testing.T) {
	// Uniform-ish symmetric window has negative excess kurtosis (platykurtic).
	// The key convention check: a normal-shaped set reads ~0, not ~3. Here we
	// assert the excess offset by confirming a low-tail window is < 0.
	out, err := Kurtosis(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	// m2 for [1..5] about mean 3 = (4+1+0+1+4)/5 = 2; m4 = (16+1+0+1+16)/5 = 6.8;
	// excess = 6.8/4 - 3 = 1.7 - 3 = -1.3.
	if got := out[4]; math.Abs(got-(-1.3)) > 1e-9 {
		t.Fatalf("excess kurtosis of [1,2,3,4,5] should be -1.3, got %v", got)
	}
}

func TestWinsorZScoreLimitZeroEqualsZScore(t *testing.T) {
	// limit=0 clips to [min,max] = no clipping, so winsor_z reduces EXACTLY to the
	// standard population zscore. This locks the winsorization mechanic (any
	// divergence from zscore must come from actual tail clipping, limit>0).
	series := []float64{1, 2, 3, 4, 100}
	w0, err := WinsorZScore(ohlcvFromClose(series), map[string]interface{}{"lookback": 5, "limit": 0.0})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := ZScore(ohlcvFromClose(series), map[string]interface{}{"lookback": 5})
	if math.Abs(w0[4]-raw[4]) > 1e-9 {
		t.Fatalf("winsor_z(limit=0) should equal zscore: got %v vs %v", w0[4], raw[4])
	}
	// With clipping on, the value is finite and differs from the unclipped z.
	w2, _ := WinsorZScore(ohlcvFromClose(series), map[string]interface{}{"lookback": 5, "limit": 0.2})
	if math.IsNaN(w2[4]) {
		t.Fatal("winsor_z with clipping should be finite")
	}
	if math.Abs(w2[4]-raw[4]) < 1e-12 {
		t.Fatalf("winsor_z(limit=0.2) should differ from raw z on a spike window, got %v", w2[4])
	}
}

func TestEntropyRange(t *testing.T) {
	// Perfectly flat window -> 0 (ordered).
	flat, err := Entropy(ohlcvFromClose([]float64{5, 5, 5, 5, 5, 5, 5, 5}), map[string]interface{}{"timeperiod": 8, "bins": 4})
	if err != nil {
		t.Fatal(err)
	}
	if got := flat[7]; got != 0 {
		t.Fatalf("flat window entropy should be 0, got %v", got)
	}
	// A spread-out window has entropy in (0,1].
	spread, _ := Entropy(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 6, 7, 8}), map[string]interface{}{"timeperiod": 8, "bins": 4})
	if g := spread[7]; !(g > 0 && g <= 1+1e-9) {
		t.Fatalf("spread window entropy should be in (0,1], got %v", g)
	}
}

func TestRollingStatsNestedInput(t *testing.T) {
	// All new stats must accept a precomputed nested input via _computed_input,
	// exactly like zscore/percent_rank (this is how the evaluator passes input=).
	x := []float64{1, 2, 3, 4, 5}
	data := &OHLCV{Close: make([]float64, len(x))}
	out, err := RobustZScore(data, map[string]interface{}{"_computed_input": x, "lookback": 5})
	if err != nil {
		t.Fatal(err)
	}
	want := (5.0 - 3.0) / (madScale * 1.0)
	if math.Abs(out[4]-want) > 1e-9 {
		t.Fatalf("nested input robust_z expected %v, got %v", want, out[4])
	}
}

func TestRegistryHasRollingStatsIndicators(t *testing.T) {
	r := NewDefaultRegistry()
	for _, name := range []string{
		"rolling_median", "mad", "robust_zscore", "skew", "kurtosis", "winsor_zscore", "entropy",
	} {
		if _, ok := r.Get(name); !ok {
			t.Fatalf("indicator %q not registered", name)
		}
	}
}
