package indicator

import (
	"math"
	"testing"
)

// Hand-worked numbers for the Charts ports; indicator_parity.json (expr) holds Charts' own line for each.

func expectSeries(t *testing.T, name string, got, want []float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d values, want %d", name, len(got), len(want))
	}
	for i := range want {
		if math.IsNaN(want[i]) {
			if !math.IsNaN(got[i]) {
				t.Errorf("%s[%d] = %v, want no reading", name, i, got[i])
			}
			continue
		}
		if math.Abs(got[i]-want[i]) > 1e-12 {
			t.Errorf("%s[%d] = %v, want %v", name, i, got[i], want[i])
		}
	}
}

func TestBollingerPercentBAndWidth(t *testing.T) {
	nan := math.NaN()
	data := ohlcvFromClose([]float64{1, 2, 3, 3, 3, 3})
	// Window [1 2 3]: mean 2, sample σ 1, bands 0 and 4 at 2σ. Window [2 3 3]: mean 8/3, σ √(1/3).
	sd := math.Sqrt(1.0 / 3)
	p := map[string]interface{}{"timeperiod": 3, "std_dev": 2.0}
	b, err := BBPercentB(data, p)
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "bb_percent_b", b, []float64{nan, nan, 0.75, (3 - (8.0/3 - 2*sd)) / (4 * sd), nan, nan}) // flat [3 3 3]: no reading
	w, err := BBWidth(data, p)
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "bb_width", w, []float64{nan, nan, 200, 4 * sd / (8.0 / 3) * 100, 0, 0})

	if _, err := BBPercentB(data, map[string]interface{}{"timeperiod": 2}); err == nil {
		t.Error("bb_percent_b(2): want an error, as Charts draws nothing under 3 bars")
	}
}

func TestDrawdown(t *testing.T) {
	data := ohlcvFromClose([]float64{10, 12, 9, 12, 6})
	got, err := Drawdown(data, map[string]interface{}{"timeperiod": 3})
	if err != nil {
		t.Fatal(err)
	}
	// From the first bar, over the bars there are until the window fills (Charts' line).
	expectSeries(t, "drawdown", got, []float64{0, 0, -25, 0, -50})
}

func TestEfficiencyRatioAndVHF(t *testing.T) {
	nan := math.NaN()
	data := ohlcvFromClose([]float64{1, 2, 1, 2, 3, 3, 3})
	er, err := EfficiencyRatio(data, map[string]interface{}{"timeperiod": 2})
	if err != nil {
		t.Fatal(err)
	}
	// 1→2→1 goes nowhere (0); 1→2→3 is a straight line (1); 3→3→3 has no path (no reading).
	expectSeries(t, "efficiency_ratio", er, []float64{nan, nan, 0, 0, 1, 1.0 / 1, nan})
	vhf, err := VHF(data, map[string]interface{}{"timeperiod": 2})
	if err != nil {
		t.Fatal(err)
	}
	// The range of the window's two bars ÷ the two moves into them: [2 1] after 1→2→1 is 1 ÷ 2.
	expectSeries(t, "vhf", vhf, []float64{nan, nan, 0.5, 0.5, 0.5, 0.0 / 1, nan})
}

func TestChartsPortsReadTheirInput(t *testing.T) {
	data := ohlcvFromClose([]float64{10, 12, 9, 12, 6})
	data.High = []float64{20, 24, 18, 24, 12}
	got, err := Drawdown(data, map[string]interface{}{"timeperiod": 3, "input": "High"})
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "drawdown(input=High)", got, []float64{0, 0, -25, 0, -50})
}

func TestMinMaxNormAndIQRPosition(t *testing.T) {
	nan := math.NaN()
	mm, err := MinMaxNorm(ohlcvFromClose([]float64{1, 3, 2, 5, 4, 4, 4}), map[string]interface{}{"timeperiod": 3})
	if err != nil {
		t.Fatal(err)
	}
	// [1 3 2]: 2 is halfway; [3 2 5]: 5 is the high; [2 5 4]: 2/3 of the way; [5 4 4]: the low; [4 4 4]: no range.
	expectSeries(t, "minmax_norm", mm, []float64{nan, nan, 50, 100, 200.0 / 3, 0, nan})

	// Quartiles of 1..5 by linear interpolation: Q1 2, Q3 4.
	iqr, err := IQRPosition(ohlcvFromClose([]float64{5, 1, 4, 2, 3, 6}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	// [5 1 4 2 3]: 3 is halfway from Q1 to Q3 (50); [1 4 2 3 6]: Q1 2, Q3 4, so 6 reads 200.
	expectSeries(t, "iqr_position", iqr, []float64{nan, nan, nan, nan, 50, 200})
}

func TestRankROCAndPersistence(t *testing.T) {
	nan := math.NaN()
	roc, err := RankROC(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 1}), map[string]interface{}{"timeperiod": 5, "lookback": 1})
	if err != nil {
		t.Fatal(err)
	}
	// Ranks: 5 tops [1..5] (100), then 1 is the bottom of [2 3 4 5 1] (0).
	expectSeries(t, "rank_roc", roc, []float64{nan, nan, nan, nan, nan, -100})

	p, err := BandPersistence(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 6, 7, 3, 5}), map[string]interface{}{"timeperiod": 5, "pct": 20.0})
	if err != nil {
		t.Fatal(err)
	}
	// Three new highs in the top band, a drop to the bottom of its window, then the middle (rank 50).
	expectSeries(t, "band_persistence", p, []float64{nan, nan, nan, nan, 1, 2, 3, -1, 0})
}

func TestPctlDispersion(t *testing.T) {
	nan := math.NaN()
	got, err := PctlDispersion(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	// P90 4.6, P10 1.4, median 3: a width of 3.2 is 106.67% of it.
	expectSeries(t, "pctl_dispersion", got, []float64{nan, nan, nan, nan, 3.2 / 3 * 100})
	if _, err := PctlDispersion(ohlcvFromClose([]float64{1, 2, 3}), map[string]interface{}{"timeperiod": 4}); err == nil {
		t.Error("pctl_dispersion(4): want an error, as Charts draws nothing under 5 bars")
	}
}
