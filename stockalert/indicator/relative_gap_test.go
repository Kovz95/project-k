package indicator

import (
	"math"
	"testing"
)

// A constant gap of 10 reads as 1x its usual size, then halving it reads 0.5x
// on the bar it happens because the typical gap excludes the current bar.
func TestRelativeGapIsMultipleOfOwnTypicalGap(t *testing.T) {
	n := 60
	a := make([]float64, n)
	for i := range a {
		a[i] = 110
	}
	a[n-1] = 105
	out, err := RelativeGap(dataN(n), map[string]interface{}{"_computed_a": a, "b": 100.0, "length": 3})
	if err != nil {
		t.Fatal(err)
	}
	if !approx(out[n-2], 1) {
		t.Fatalf("steady gap: got %v want 1", out[n-2])
	}
	if !approx(out[n-1], 0.5) {
		t.Fatalf("halved gap: got %v want 0.5", out[n-1])
	}
}

// The same shape at 100x the price gives the same ratio.
func TestRelativeGapIsScaleFree(t *testing.T) {
	n := 60
	a, big := make([]float64, n), make([]float64, n)
	for i := range a {
		a[i] = 100 + 5 + math.Sin(float64(i)/3)
		big[i] = a[i] * 100
	}
	lo, _ := RelativeGap(dataN(n), map[string]interface{}{"_computed_a": a, "b": 100.0})
	hi, _ := RelativeGap(dataN(n), map[string]interface{}{"_computed_a": big, "b": 10000.0})
	for i := range lo {
		if math.IsNaN(lo[i]) != math.IsNaN(hi[i]) || (!math.IsNaN(lo[i]) && !approx(lo[i], hi[i])) {
			t.Fatalf("bar %d: %v vs %v", i, lo[i], hi[i])
		}
	}
}

// A cross blanks the signal for `length` bars, then it comes back.
func TestRelativeGapBlankAfterCross(t *testing.T) {
	n, flip, length := 60, 40, 3
	a := make([]float64, n)
	for i := range a {
		a[i] = 101
		if i >= flip {
			a[i] = 99
		}
	}
	out, _ := RelativeGap(dataN(n), map[string]interface{}{"_computed_a": a, "b": 100.0, "length": length})
	if math.IsNaN(out[flip-1]) {
		t.Fatal("before the cross: want a value")
	}
	for i := flip; i < flip+length; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d: within %d bars of the cross, want NaN, got %v", i, length, out[i])
		}
	}
	if math.IsNaN(out[flip+length]) {
		t.Fatal("after the blank: want a value")
	}
}

// Zero-valued warmup in an operand must not seed the typical gap with the whole
// of the other operand.
func TestRelativeGapIgnoresLeadingZeroWarmup(t *testing.T) {
	n, warm := 80, 30
	a, b := make([]float64, n), make([]float64, n)
	for i := range a {
		a[i] = 110
		if i >= warm {
			b[i] = 100
		}
	}
	out, _ := RelativeGap(dataN(n), map[string]interface{}{"_computed_a": a, "_computed_b": b})
	if !approx(out[n-1], 1) {
		t.Fatalf("got %v want 1", out[n-1])
	}
	for i := 0; i < warm+relativeGapMinSamples; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("bar %d: warmup should be NaN, got %v", i, out[i])
		}
	}
}

func TestRelativeGapMissingOperandIsAllNaN(t *testing.T) {
	out, _ := RelativeGap(dataN(30), map[string]interface{}{"b": 100.0})
	for i, v := range out {
		if !math.IsNaN(v) {
			t.Fatalf("bar %d: got %v", i, v)
		}
	}
}

// Donchian at offset 0 contains the current bar, so a close can never clear it;
// offset 1 is what the UI's breakout presets compare against.
func TestDonchianBreakoutNeedsPriorChannel(t *testing.T) {
	n := 30
	d := dataN(n)
	for i := 0; i < n; i++ {
		d.High[i], d.Low[i], d.Close[i] = 101, 99, 100
	}
	d.High[n-1], d.Close[n-1] = 106, 105
	same, _ := DonchianUpper(d, map[string]interface{}{"length": 20})
	prior, _ := DonchianUpper(d, map[string]interface{}{"length": 20, "offset": 1})
	if d.Close[n-1] > same[n-1] {
		t.Fatalf("offset 0: close %v cleared its own channel %v", d.Close[n-1], same[n-1])
	}
	if !(d.Close[n-1] > prior[n-1]) {
		t.Fatalf("offset 1: close %v should clear %v", d.Close[n-1], prior[n-1])
	}
}
