package expr

import (
	"math"
	"strings"
	"testing"

	"stockalert/indicator"
)

func lineBars(n int) *indicator.OHLCV {
	o := &indicator.OHLCV{}
	p := 40.0
	for i := 0; i < n; i++ {
		open := p
		p *= 1 + 0.02*math.Sin(float64(i)/4) + 0.003*math.Cos(float64(i)/1.7)
		o.Open = append(o.Open, open)
		o.High = append(o.High, math.Max(open, p)*1.01)
		o.Low = append(o.Low, math.Min(open, p)*0.99)
		o.Close = append(o.Close, p)
		o.Volume = append(o.Volume, 1e5+float64(i%17)*1e4)
	}
	return o
}

// A line is the evaluator's series, named and placed; what has no line, or reads what the bars lack, says why.
func TestComputeLine(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	d := lineBars(300)
	l := ComputeLine(eval, d, " rsi(14) ", LacksNothing)
	op, _ := ParseWholeOperand("rsi(14)")
	want, _ := eval.ComputeOperandSeries(d, op, nil)
	if l.Error != "" || !sameLine(l.Values, want) || l.Label == "" || l.Pane == "price" {
		t.Fatalf("rsi(14): %+v", l.Error)
	}
	if l := ComputeLine(eval, d, "vidya()", LacksNothing); l.Error != "" || l.Pane != "price" {
		t.Fatalf("vidya(): pane %q, %s", l.Pane, l.Error)
	}
	// Closes standing in: a close-only function draws, one reading highs or volume is refused; no volume likewise.
	closes := &indicator.OHLCV{Open: d.Close, High: d.Close, Low: d.Close, Close: d.Close, Volume: make([]float64, d.Len())}
	if l := ComputeLine(eval, closes, "rsi(14)", LacksCandles); l.Error != "" {
		t.Fatalf("rsi on closes: %s", l.Error)
	}
	for expr, lack := range map[string]BarsLack{"atr(14)": LacksCandles, "mfi(14)": LacksCandles} {
		if l := ComputeLine(eval, closes, expr, lack); !strings.Contains(l.Error, "only closes") || l.Values != nil {
			t.Errorf("%s on closes: %q", expr, l.Error)
		}
	}
	noVol := *d
	noVol.Volume = make([]float64, d.Len())
	if l := ComputeLine(eval, &noVol, "mfi(14)", LacksVolume); !strings.Contains(l.Error, "volume") {
		t.Errorf("mfi without volume: %q", l.Error)
	}
	if l := ComputeLine(eval, &noVol, "atr(14)", LacksVolume); l.Error != "" {
		t.Errorf("atr without volume: %q", l.Error)
	}
	for expr, says := range map[string]string{
		"":                                    "empty",
		"rsi(14) + 1":                         "arithmetic",
		"30":                                  "a number",
		"rsi(14)[-2]":                         "picks one bar",
		"ema(20)_weekly":                      "_weekly",
		"nosuch(3)":                           "",
		strings.Repeat("x", MaxLineExprLen+1): "longer than",
	} {
		l := ComputeLine(eval, d, expr, LacksNothing)
		if l.Error == "" || !strings.Contains(l.Error, says) || l.Values != nil {
			t.Errorf("%.30q: %q, want it to say %q", expr, l.Error, says)
		}
	}
}
