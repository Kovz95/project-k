package expr

import (
	"math"
	"testing"

	"stockalert/indicator"
)

// frozenMiddle moves for 300 bars, holds one price for 60, then moves again for 300.
func frozenMiddle() *indicator.OHLCV {
	d := &indicator.OHLCV{}
	p := 40.0
	for i := 0; i < 660; i++ {
		o := p
		if i < 300 || i >= 360 {
			p *= 1 + 0.02*math.Sin(float64(i)/5) + 0.008*math.Cos(float64(i)/11)
		}
		hi, lo := math.Max(o, p), math.Min(o, p)
		if i >= 300 && i < 360 {
			o, hi, lo = p, p, p
		}
		d.Open, d.High, d.Low, d.Close = append(d.Open, o), append(d.High, hi), append(d.Low, lo), append(d.Close, p)
		d.Volume = append(d.Volume, 1000)
	}
	return d
}

// A frozen spell leaves RSI with no reading for a while (indicator/frozen.go). A function of it built on a running sum
// has readings again after the spell, from the RSI's first reading on: the gap restarts it.
func TestNestedInputRestartsAfterAFrozenSpell(t *testing.T) {
	d := frozenMiddle()
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	rsi, err := ev.ComputeOperandSeries(d, mustOperand(t, "rsi(14)"), nil)
	if err != nil {
		t.Fatal(err)
	}
	gapStart, gapEnd := -1, -1
	for i := 300; i < len(rsi); i++ {
		if math.IsNaN(rsi[i]) && gapStart < 0 {
			gapStart = i
		}
		if gapStart >= 0 && !math.IsNaN(rsi[i]) {
			gapEnd = i
			break
		}
	}
	if gapStart < 0 || gapEnd < 0 {
		t.Fatalf("expected RSI(14) to have no reading during the freeze, and one after (gap %d..%d)", gapStart, gapEnd)
	}
	for _, e := range []string{"sma(period=5, input=rsi(14))", "hma(20, input=rsi(14))", "zscore(rsi(14), lookback=20)"} {
		v, err := ev.ComputeOperandSeries(d, mustOperand(t, e), nil)
		if err != nil {
			t.Fatalf("%s: %v", e, err)
		}
		if !math.IsNaN(v[gapStart]) {
			t.Errorf("%s: reads %g in the gap", e, v[gapStart])
		}
		after := 0
		for i := gapEnd; i < len(v); i++ {
			if !math.IsNaN(v[i]) {
				after++
			}
		}
		if after < len(v)-gapEnd-40 {
			t.Errorf("%s: %d readings after the gap, of %d bars", e, after, len(v)-gapEnd)
		}
	}
	// After the gap it is the function on that stretch alone.
	v, _ := ev.ComputeOperandSeries(d, mustOperand(t, "sma(period=5, input=rsi(14))"), nil)
	tail := rsi[gapEnd:]
	want, _ := indicator.NewDefaultRegistry().MustGet("sma")(d.From(gapEnd), map[string]interface{}{"timeperiod": 5, "_computed_input": tail})
	for i := range want {
		a, b := v[gapEnd+i], want[i]
		if math.IsNaN(a) != math.IsNaN(b) || (!math.IsNaN(a) && math.Abs(a-b) > 1e-9) {
			t.Fatalf("bar %d after the gap: %g, want %g", i, a, b)
		}
	}
}

func mustOperand(t *testing.T, e string) *Operand {
	t.Helper()
	op, err := ParseWholeOperand(e)
	if err != nil {
		t.Fatalf("%s: %v", e, err)
	}
	return op
}
