package indicator

import (
	"math"
	"testing"
)

func fseries(vals ...float64) []float64 { return vals }

// linearApproach: A = 100 − t, B = 90. The gap is 10 − t, positive until t=10,
// zero at t=10, negative after. Every window predicts the cross exactly.
func TestBarsToCrossLinearApproachIsExact(t *testing.T) {
	n := 16
	a := make([]float64, n)
	for i := range a {
		a[i] = 100 - float64(i)
	}
	data := dataN(n)
	for _, w := range []int{1, 2, 3, 5} {
		out, _ := BarsToCross(data, map[string]interface{}{"_computed_a": a, "b": 90.0, "length": w})
		conv, _ := Converging(data, map[string]interface{}{"_computed_a": a, "b": 90.0, "length": w})
		for i := 0; i < n; i++ {
			switch {
			case i < w:
				if !math.IsNaN(out[i]) || !math.IsNaN(conv[i]) {
					t.Fatalf("w=%d bar %d: warmup should be NaN, got %v / %v", w, i, out[i], conv[i])
				}
			case i < 10:
				want := float64(10 - i)
				if !approx(out[i], want) || conv[i] != 1 {
					t.Fatalf("w=%d bar %d: bars_to_cross=%v want %v, converging=%v", w, i, out[i], want, conv[i])
				}
			default:
				// gap is 0 at t=10 and negative after; sign changed inside the
				// window (or gap == 0) → not converging, projection NaN.
				if i-w <= 10 {
					if !math.IsNaN(out[i]) || conv[i] != 0 {
						t.Fatalf("w=%d bar %d: crossed inside window, want NaN/0, got %v/%v", w, i, out[i], conv[i])
					}
				}
			}
		}
	}
}

func TestConvergeDivergingFlatAndWrongSign(t *testing.T) {
	data := dataN(6)
	diverging := fseries(1, 2, 3, 4, 5, 6) // gap grows
	out, _ := BarsToCross(data, map[string]interface{}{"_computed_a": diverging, "b": 0.0, "length": 2})
	conv, _ := Converging(data, map[string]interface{}{"_computed_a": diverging, "b": 0.0, "length": 2})
	for i := 2; i < 6; i++ {
		if !math.IsNaN(out[i]) || conv[i] != 0 {
			t.Fatalf("diverging bar %d: want NaN/0, got %v/%v", i, out[i], conv[i])
		}
	}
	flat := fseries(3, 3, 3, 3, 3, 3)
	out, _ = BarsToCross(data, map[string]interface{}{"_computed_a": flat, "b": 0.0, "length": 2})
	for i := 2; i < 6; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("flat bar %d: want NaN, got %v", i, out[i])
		}
	}
	// Net shrink with one noisy bar still counts as converging (not strictly monotonic).
	noisy := fseries(10, 8, 9, 6) // |gap| 10→6 over 3 bars, bumped at bar 2
	out, _ = BarsToCross(dataN(4), map[string]interface{}{"_computed_a": noisy, "b": 0.0, "length": 3})
	conv, _ = Converging(dataN(4), map[string]interface{}{"_computed_a": noisy, "b": 0.0, "length": 3})
	if conv[3] != 1 || !approx(out[3], 6/((10.0-6)/3)) {
		t.Fatalf("noisy net-shrink: converging=%v bars=%v", conv[3], out[3])
	}
}

func TestConvergeNaNPropagation(t *testing.T) {
	data := dataN(6)
	a := fseries(5, math.NaN(), 3, 2, 1, 0.5)
	out, _ := BarsToCross(data, map[string]interface{}{"_computed_a": a, "b": 0.0, "length": 2})
	// bar 2 and 3 have a NaN inside their window → NaN; bar 4 (window 2..4) is fine.
	if !math.IsNaN(out[2]) || !math.IsNaN(out[3]) {
		t.Fatalf("NaN inside window should give NaN: %v %v", out[2], out[3])
	}
	if math.IsNaN(out[4]) {
		t.Fatalf("bar 4 window is clean, want a projection")
	}
	g, _ := Gap(data, map[string]interface{}{"_computed_a": a, "b": 1.0})
	if !math.IsNaN(g[1]) || !approx(g[0], 4) {
		t.Fatalf("gap: %v", g)
	}
	// Missing operand → all NaN, no panic.
	g, _ = Gap(data, map[string]interface{}{"b": 1.0})
	for _, v := range g {
		if !math.IsNaN(v) {
			t.Fatal("missing operand should yield NaN")
		}
	}
}

func TestGapPctMatchesMADistancePctAndSignsZeroDenominator(t *testing.T) {
	data := zigzagOHLCV(120)
	gp, _ := GapPct(data, map[string]interface{}{"a": "Close", "_computed_b": mustSMA(data, 20)})
	dist, _ := MADistancePct(data, map[string]interface{}{"timeperiod": 20})
	g, _ := Gap(data, map[string]interface{}{"a": "Close", "_computed_b": mustSMA(data, 20)})
	for i := 19; i < data.Len(); i++ {
		if math.IsNaN(dist[i]) {
			continue
		}
		if !approx(math.Abs(gp[i]), dist[i]) {
			t.Fatalf("bar %d: |gap_pct|=%v ma_distance_pct=%v", i, math.Abs(gp[i]), dist[i])
		}
		if (gp[i] < 0) != (g[i] < 0) {
			t.Fatalf("bar %d: gap_pct sign disagrees with gap", i)
		}
	}
	zero, _ := GapPct(dataN(3), map[string]interface{}{"_computed_a": fseries(1, 2, 3), "b": 0.0})
	for _, v := range zero {
		if !math.IsNaN(v) {
			t.Fatal("gap_pct with b == 0 must be NaN")
		}
	}
}

func mustSMA(data *OHLCV, period int) []float64 {
	out, err := SMA(data, map[string]interface{}{"timeperiod": period})
	if err != nil {
		panic(err)
	}
	return out
}

func TestConvergeRegisteredAndShaped(t *testing.T) {
	data := zigzagOHLCV(120)
	reg := NewDefaultRegistry()
	for _, name := range []string{"gap", "gap_pct", "converging", "bars_to_cross"} {
		fn, ok := reg.Get(name)
		if !ok {
			t.Fatalf("%s not registered", name)
		}
		out, err := fn(data, map[string]interface{}{"a": "Close", "_computed_b": mustSMA(data, 10), "length": 3})
		if err != nil || len(out) != data.Len() {
			t.Fatalf("%s: err=%v len=%d", name, err, len(out))
		}
	}
}
