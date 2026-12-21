package indicator

import (
	"math"
	"testing"
)

// The readings are held to Charts' code by the parity fixture (expr/testdata/indicator_parity.json). These hold what
// its bars never show.

// basesSeries is legs and sideways boxes, with now and then a bar that pokes out of a box and comes back, so bases
// form, break both ways and fail.
func basesSeries(n int, seed uint32) *OHLCV {
	rnd := func() float64 { seed = seed*1103515245 + 12345; return float64(seed>>8) / float64(1<<24) }
	d := &OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n), Volume: make([]float64, n)}
	px := 50.0
	for i := 0; i < n; {
		drift := 0.006
		if rnd() < 0.5 {
			drift = -drift
		}
		for j, leg := 0, 30+int(rnd()*50); j < leg && i < n; j, i = j+1, i+1 {
			px *= 1 + drift + (rnd()-0.5)*0.02
			d.Close[i] = math.Round(px*100) / 100
		}
		lvl := px
		for j, box := 0, 60+int(rnd()*140); j < box && i < n; j, i = j+1, i+1 {
			px = lvl * (1 + (rnd()-0.5)*0.08)
			if rnd() < 0.02 {
				px = lvl * (1 + math.Copysign(0.09, rnd()-0.5))
			}
			d.Close[i] = math.Round(px*100) / 100
		}
	}
	for i, c := range d.Close {
		d.Open[i], d.High[i], d.Low[i], d.Volume[i] = c, c, c, 1000
	}
	return d
}

var basesFns = map[string]func(*OHLCV, map[string]interface{}) ([]float64, error){
	"base_open": BaseOpen, "base_bars": BaseBars, "base_top_pct": BaseTopPct, "base_bottom_pct": BaseBottomPct, "base_break": BaseBreak,
}

// Each bar is read on the bars up to it: the series cut at any bar reads what the whole one read there.
func TestBasesReadEachBarOnTheBarsUpToIt(t *testing.T) {
	d := basesSeries(1500, 7)
	params := map[string]interface{}{"min_bars": 40.0}
	kinds := map[int]int{}
	events, _ := walkBases(d.Close, 40, 0.5, 40)
	for _, e := range events {
		kinds[e.kind]++
	}
	for kind, name := range map[int]string{baseConfirmed: "confirmed", baseUp: "up", baseDown: "down", baseFailed: "failed"} {
		if kinds[kind] < 2 {
			t.Fatalf("only %d %s events on the series: the test reads too little", kinds[kind], name)
		}
	}
	for name, fn := range basesFns {
		whole, _ := fn(d, params)
		for _, end := range []int{39, 40, 120, 333, 700, 1001, 1499} {
			part, _ := fn(d.Slice(end+1), params)
			sameSeries(t, name, part, whole[:end+1])
		}
	}
}

// A series around zero has no bases, as of each bar: no reading where more than 2% of the closes so far aren't above
// 0; before then, what the series read without them.
func TestBasesSeriesAroundZero(t *testing.T) {
	clean := basesSeries(900, 11)
	zeros := basesSeries(900, 11)
	for i := 400; i < 420; i++ {
		zeros.Close[i] = 0
	}
	for name, fn := range basesFns {
		want, _ := fn(clean, map[string]interface{}{"min_bars": 40.0})
		got, _ := fn(zeros, map[string]interface{}{"min_bars": 40.0})
		bad := 0
		for i := range got {
			if !(zeros.Close[i] > 0) {
				bad++
			}
			if float64(bad) > float64(i+1)*0.02 {
				if !math.IsNaN(got[i]) {
					t.Fatalf("%s[%d] = %v with %d of %d closes at 0", name, i, got[i], bad, i+1)
				}
			} else if i < 400 && !(got[i] == want[i] || math.IsNaN(got[i]) && math.IsNaN(want[i])) {
				t.Fatalf("%s[%d] = %v, want %v", name, i, got[i], want[i])
			}
		}
		if bad != 20 {
			t.Fatalf("%d bad closes", bad)
		}
	}
}

// A bar without a close carries the previous one, as Charts' walk does: the walk goes on as if the close hadn't
// moved, and only the distances to the edges, which need a close, have no reading there.
func TestBasesCarryAMissingClose(t *testing.T) {
	const k = 600
	held := basesSeries(1200, 3)
	held.Close[k] = held.Close[k-1]
	holed := basesSeries(1200, 3)
	holed.Close[k] = math.NaN()
	params := map[string]interface{}{"min_bars": 40.0}
	for name, fn := range basesFns {
		want, _ := fn(held, params)
		got, _ := fn(holed, params)
		if name == "base_top_pct" || name == "base_bottom_pct" {
			if !math.IsNaN(got[k]) {
				t.Errorf("%s reads %v on the bar without a close", name, got[k])
			}
			got[k] = want[k]
		}
		sameSeries(t, name, got, want)
	}
}
