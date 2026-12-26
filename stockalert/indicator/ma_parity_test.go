package indicator

import (
	"math"
	"testing"
)

// flatHalfBars: 70 bars with range, then a halt (high = low = 120) on bars 40–51. The same series is in
// reit-viz/scripts/indicator-parity.test.ts, pinned to the same numbers, which Charts' maEngine computes.
func flatHalfBars() *OHLCV {
	d := &OHLCV{}
	for i := 0; i < 70; i++ {
		h, l := 120.0, 120.0
		if i < 40 || i >= 52 {
			c := float64(100 + (i*7)%11 - 5)
			h, l = c+1+float64(i%3), c-1-float64(i%2)
		}
		d.Open = append(d.Open, (h+l)/2)
		d.High = append(d.High, h)
		d.Low = append(d.Low, l)
		d.Close = append(d.Close, (h+l)/2)
		d.Volume = append(d.Volume, 0)
	}
	return d
}

// A FRAMA half with no range has no fractal dimension, and the last one carries on. Until 2026-12-15 the previous
// FRAMA value (a price, here about 110) was read as the dimension, which pinned the average to its slowest: on bars
// 48–52, whose first half is all halt, it crept toward 120 at 1% a bar.
func TestFRAMAFlatHalfKeepsTheLastDimension(t *testing.T) {
	out, err := FRAMA(flatHalfBars(), map[string]interface{}{"length": 16})
	if err != nil {
		t.Fatal(err)
	}
	charts := []float64{107.06774109653941, 108.66557715189879, 110.06599370932936, 114.03736684235288,
		116.42108197514814, 117.8518460066284, 118.71062551665197, 119.22608594940641, 110.14075174310375,
		110.06443437122427, 109.93727880432301, 109.52881121940119}
	for k, want := range charts {
		if got := out[44+k]; math.Abs(got-want) > 1e-9 {
			t.Errorf("bar %d: FRAMA %v, Charts %v", 44+k, got, want)
		}
	}
}

// T3's warm-up is empty, not zeros (Close > t3 held on every warm-up bar), and a history shorter than it is no
// reading, not an error (go-talib panics there).
func TestT3WarmupIsEmptyAndShortHistoriesHaveNoReading(t *testing.T) {
	d := flatHalfBars()
	out, err := T3(d, map[string]interface{}{"length": 8, "input": "HL2"})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 42; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d: %v before T3(8)'s first value at bar 42", i, out[i])
		}
	}
	// Charts' t3Series on the same (high+low)/2.
	for k, want := range []float64{105.50308540749779, 108.19069903913248, 110.91359185175332, 113.47175194212292} {
		if got := out[42+k]; math.Abs(got-want) > 1e-9 {
			t.Errorf("bar %d: T3 %v, Charts %v", 42+k, got, want)
		}
	}
	short := &OHLCV{Open: d.Open[:42], High: d.High[:42], Low: d.Low[:42], Close: d.Close[:42], Volume: d.Volume[:42]}
	out, err = T3(short, map[string]interface{}{"length": 8})
	if err != nil {
		t.Fatalf("42 bars for T3(8): %v", err)
	}
	for i, v := range out {
		if !math.IsNaN(v) {
			t.Fatalf("42 bars for T3(8), bar %d: %v", i, v)
		}
	}
}
