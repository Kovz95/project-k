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

// closesFromReturns is a price series whose log returns are rs: 1, then each
// close the previous one times e^r. len(rs)+1 closes.
func closesFromReturns(rs ...float64) []float64 {
	c := []float64{1}
	for _, r := range rs {
		c = append(c, c[len(c)-1]*math.Exp(r))
	}
	return c
}

// near fails on NaN, which a plain |got−want| > tol check lets through.
func near(got, want, tol float64) bool { return math.Abs(got-want) <= tol }

func TestSkewnessReadsLogReturns(t *testing.T) {
	// Five returns symmetric about their mean -> ~0 skew. The window of 5
	// returns needs 6 closes, so bar 5 is the first reading.
	sym, err := Skewness(ohlcvFromClose(closesFromReturns(0.01, 0.02, 0.03, 0.04, 0.05)), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		if !math.IsNaN(sym[i]) {
			t.Fatalf("bar %d should be NaN warmup, got %v", i, sym[i])
		}
	}
	if !near(sym[5], 0, 1e-6) {
		t.Fatalf("symmetric returns should have ~0 skew, got %v", sym[5])
	}
	// One big up move -> positive skew.
	right, _ := Skewness(ohlcvFromClose(closesFromReturns(0.01, 0.01, 0.01, 0.01, 0.2)), map[string]interface{}{"timeperiod": 5})
	if !(right[5] > 0) {
		t.Fatalf("one big up move should give positive skew, got %v", right[5])
	}
	// Returns, not levels: closes 1..6 are evenly spaced (level skew 0), but the
	// returns shrink, ln 2 down to ln 1.2, so they lean right.
	line, _ := Skewness(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 6}), map[string]interface{}{"timeperiod": 5})
	if !(line[5] > 0.5) {
		t.Fatalf("closes 1..6 have right-leaning returns, want skew > 0.5, got %v", line[5])
	}
}

func TestKurtosisIsExcessOfReturns(t *testing.T) {
	// Returns [1..5]%: m2 about the mean 3% = 2 (in %²), m4 = 6.8, excess =
	// 6.8/4 − 3 = −1.3 (kurtosis doesn't depend on scale or shift). A normal-shaped
	// set reads ~0, not ~3.
	out, err := Kurtosis(ohlcvFromClose(closesFromReturns(0.01, 0.02, 0.03, 0.04, 0.05)), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	if got := out[5]; !near(got, -1.3, 1e-6) {
		t.Fatalf("excess kurtosis of returns [1,2,3,4,5]%% should be -1.3, got %v", got)
	}
	if !math.IsNaN(out[4]) {
		t.Fatalf("bar 4 has only 4 returns and should be NaN, got %v", out[4])
	}
}

func TestWinsorZScoreMeasuresTheRawValue(t *testing.T) {
	// limit=0 clips to [min,max] = no clipping, so winsor_z is the population
	// z-score of the window (zscore itself uses the sample σ, as Charts' Z-Score).
	series := []float64{1, 2, 3, 4, 100}
	w0, err := WinsorZScore(ohlcvFromClose(series), map[string]interface{}{"lookback": 5, "limit": 0.0})
	if err != nil {
		t.Fatal(err)
	}
	mean := 22.0
	popSD := math.Sqrt(((1-mean)*(1-mean) + (2-mean)*(2-mean) + (3-mean)*(3-mean) + (4-mean)*(4-mean) + (100-mean)*(100-mean)) / 5)
	if !near(w0[4], (100-mean)/popSD, 1e-9) {
		t.Fatalf("winsor_z(limit=0) should be the population z %v, got %v", (100-mean)/popSD, w0[4])
	}
	// limit=0.2 clips the window to [1.8, 23.2] (linear percentiles 20 and 80):
	// mean 6.8, σ √67.856. The spike itself is measured as it is, as Charts does,
	// so it still reads far out (it was clipped to 23.2, z ≈ 2, until 2026-12-15).
	w2, _ := WinsorZScore(ohlcvFromClose(series), map[string]interface{}{"lookback": 5, "limit": 0.2})
	want := (100 - 6.8) / math.Sqrt(67.856)
	if !near(w2[4], want, 1e-9) {
		t.Fatalf("winsor_z(limit=0.2) of the spike should be %v, got %v", want, w2[4])
	}
}

func TestEntropyRange(t *testing.T) {
	// Equal returns (flat, or doubling each bar) -> 0 (ordered). 8 returns need 9 closes.
	for name, closes := range map[string][]float64{
		"flat":     {5, 5, 5, 5, 5, 5, 5, 5, 5},
		"doubling": {1, 2, 4, 8, 16, 32, 64, 128, 256}, // exact, so every return is exactly ln 2
	} {
		out, err := Entropy(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 8, "bins": 4})
		if err != nil {
			t.Fatal(err)
		}
		if got := out[8]; got != 0 {
			t.Fatalf("%s: equal returns should give entropy 0, got %v", name, got)
		}
		if !math.IsNaN(out[7]) {
			t.Fatalf("%s: bar 7 has only 7 returns and should be NaN, got %v", name, out[7])
		}
	}
	// Returns spread evenly over 4 bins, two each -> exactly 1.
	even, _ := Entropy(ohlcvFromClose(closesFromReturns(-0.03, -0.01, 0.01, 0.03, -0.029, -0.009, 0.011, 0.031)), map[string]interface{}{"timeperiod": 8, "bins": 4})
	if g := even[8]; !near(g, 1, 1e-9) {
		t.Fatalf("two returns in each of 4 bins should give entropy 1, got %v", g)
	}
	// A straight line of closes is NOT ordered here: its returns differ.
	line, _ := Entropy(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 6, 7, 8, 9}), map[string]interface{}{"timeperiod": 8, "bins": 4})
	if g := line[8]; !(g > 0 && g <= 1+1e-9) {
		t.Fatalf("closes 1..9 have differing returns, want entropy in (0,1], got %v", g)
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
