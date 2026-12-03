package indicator

import (
	"math"
	"testing"
)

// dataN returns an OHLCV whose Close is length n (values unused by transforms
// that read a pre-computed input, but Len()/constSeries need the right length).
func dataN(n int) *OHLCV {
	return &OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
	}
}

func approx(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

// assertSeries compares out against want, treating NaN==NaN as equal.
func assertSeries(t *testing.T, name string, out, want []float64) {
	t.Helper()
	if len(out) != len(want) {
		t.Fatalf("%s: length %d != want %d", name, len(out), len(want))
	}
	for i := range want {
		if math.IsNaN(want[i]) {
			if !math.IsNaN(out[i]) {
				t.Errorf("%s[%d] = %v, want NaN", name, i, out[i])
			}
			continue
		}
		if math.IsNaN(out[i]) || !approx(out[i], want[i]) {
			t.Errorf("%s[%d] = %v, want %v", name, i, out[i], want[i])
		}
	}
}

func TestCrossFamily(t *testing.T) {
	a := []float64{1, 2, 3, 2, 1}
	data := dataN(5)

	over, _ := Crossover(data, map[string]interface{}{"_computed_a": a, "b": 2.5})
	assertSeries(t, "crossover", over, []float64{0, 0, 1, 0, 0})

	under, _ := Crossunder(data, map[string]interface{}{"_computed_a": a, "b": 2.5})
	assertSeries(t, "crossunder", under, []float64{0, 0, 0, 1, 0})

	any, _ := Cross(data, map[string]interface{}{"_computed_a": a, "b": 2.5})
	assertSeries(t, "cross", any, []float64{0, 0, 1, 1, 0})
}

func TestCrossTwoSeries(t *testing.T) {
	a := []float64{1, 3, 2, 4}
	b := []float64{2, 2, 3, 3}
	data := dataN(4)
	over, _ := Crossover(data, map[string]interface{}{"_computed_a": a, "_computed_b": b})
	// i=1: 1<=2 & 3>2 → 1; i=2: 3>=2 & 2<3 → not up; i=3: 2<=3 & 4>3 → 1
	assertSeries(t, "crossover2", over, []float64{0, 1, 0, 1})
}

func TestChangeAndSlope(t *testing.T) {
	a := []float64{1, 2, 3, 2, 1}
	data := dataN(5)

	chg, _ := Change(data, map[string]interface{}{"_computed_input": a, "length": 1})
	assertSeries(t, "change", chg, []float64{math.NaN(), 1, 1, -1, -1})

	// Slope over length 2 reduces to the first difference.
	sl, _ := Slope(data, map[string]interface{}{"_computed_input": a, "length": 2})
	assertSeries(t, "slope", sl, []float64{math.NaN(), 1, 1, -1, -1})
}

func TestHighestLowest(t *testing.T) {
	a := []float64{1, 2, 3, 2, 1}
	data := dataN(5)
	hi, _ := Highest(data, map[string]interface{}{"_computed_input": a, "length": 2})
	assertSeries(t, "highest", hi, []float64{math.NaN(), 2, 3, 3, 2})
	lo, _ := Lowest(data, map[string]interface{}{"_computed_input": a, "length": 2})
	assertSeries(t, "lowest", lo, []float64{math.NaN(), 1, 2, 2, 1})
}

func TestRisingFalling(t *testing.T) {
	a := []float64{1, 2, 3, 2, 1}
	data := dataN(5)
	r1, _ := Rising(data, map[string]interface{}{"_computed_input": a, "length": 1})
	assertSeries(t, "rising1", r1, []float64{math.NaN(), 1, 1, 0, 0})
	r2, _ := Rising(data, map[string]interface{}{"_computed_input": a, "length": 2})
	assertSeries(t, "rising2", r2, []float64{math.NaN(), math.NaN(), 1, 0, 0})
	f1, _ := Falling(data, map[string]interface{}{"_computed_input": a, "length": 1})
	assertSeries(t, "falling1", f1, []float64{math.NaN(), 0, 0, 1, 1})
}

func TestBarsSinceStreak(t *testing.T) {
	data := dataN(5)
	bs, _ := BarsSince(data, map[string]interface{}{"_computed_input": []float64{0, 1, 0, 0, 1}})
	assertSeries(t, "bars_since", bs, []float64{math.NaN(), 0, 1, 2, 0})
	st, _ := Streak(data, map[string]interface{}{"_computed_input": []float64{0, 1, 1, 0, 1}})
	assertSeries(t, "streak", st, []float64{0, 1, 2, 0, 1})
}

func TestSeriesArgConstantAndColumn(t *testing.T) {
	data := testOHLCV(10)
	// Constant broadcast.
	s := seriesArg(data, map[string]interface{}{"b": 42.0}, "b")
	if len(s) != 10 || !approx(s[0], 42) || !approx(s[9], 42) {
		t.Fatalf("constant seriesArg wrong: %v", s)
	}
	// Column by (lowercase) name.
	c := seriesArg(data, map[string]interface{}{"a": "close"}, "a")
	if len(c) != 10 || !approx(c[9], data.Close[9]) {
		t.Fatalf("column seriesArg wrong: got %v want last %v", c, data.Close[9])
	}
}
