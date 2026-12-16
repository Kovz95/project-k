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
