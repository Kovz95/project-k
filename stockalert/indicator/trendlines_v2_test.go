package indicator

import (
	"math"
	"testing"
)

var trendlinesV2Fns = map[string]IndicatorFunc{
	"trendlines_v2_break_up": TrendlinesV2BreakUp, "trendlines_v2_break_down": TrendlinesV2BreakDown,
	"trendlines_v2_support": TrendlinesV2Support, "trendlines_v2_resistance": TrendlinesV2Resistance,
	"trendlines_v2_support_pct": TrendlinesV2SupportPct, "trendlines_v2_resistance_pct": TrendlinesV2ResistancePct,
}

func sameReading(a, b float64) bool {
	if math.IsNaN(a) || math.IsNaN(b) {
		return math.IsNaN(a) && math.IsNaN(b)
	}
	return a == b
}

// Each bar's reading is the one the bars up to it give: a pivot counts from the bar that confirms it, and a line
// stands until a close crosses it (indicator-gaps-plan.md step 6). Also with closes that are missing.
func TestTrendlinesV2ReadsEachBarOnTheBarsUpToIt(t *testing.T) {
	gaps := randomOHLCV(600, 22)
	for _, i := range []int{50, 51, 300} {
		gaps.Close[i] = math.NaN()
	}
	gaps.High[200] = math.NaN()
	events := 0
	for name, d := range map[string]*OHLCV{"walk": randomOHLCV(600, 21), "with gaps": gaps} {
		for fn, f := range trendlinesV2Fns {
			for _, params := range []map[string]interface{}{{}, {"period": 5.0, "pivots": 6.0}, {"period": 3.0, "pivots": 2.0}} {
				whole, _ := f(d, params)
				for n := 1; n <= len(d.Close); n += 7 {
					part, _ := f(headOf(d, n), params)
					if a, b := whole[n-1], part[n-1]; !sameReading(a, b) {
						t.Errorf("%s %s %v: bar %d reads %v on the whole series, %v on the bars up to it", name, fn, params, n-1, a, b)
					}
				}
				if fn == "trendlines_v2_break_up" || fn == "trendlines_v2_break_down" {
					for _, v := range whole {
						if v == 1 {
							events++
						}
					}
				}
			}
		}
	}
	if events < 20 {
		t.Errorf("only %d breaks on these series: the test reads too few", events)
	}
}

// A falling resistance line through two pivot highs, then a close through it: the break is on that bar, and until
// then the line is the resistance, at its value on each bar.
func TestTrendlinesV2BreaksAFallingLine(t *testing.T) {
	// Peaks at 120 (bar 10) and 110 (bar 30), troughs between, period 3; then a climb through the line.
	closes := make([]float64, 60)
	for i := range closes {
		closes[i] = 100
	}
	closes[10], closes[30] = 120, 110
	for i := 40; i < 60; i++ {
		closes[i] = 100 + float64(i-40)*1.5
	}
	d := &OHLCV{Open: closes, High: closes, Low: closes, Close: closes, Volume: make([]float64, 60)}
	p := map[string]interface{}{"period": 3.0, "pivots": 2.0}
	res, _ := TrendlinesV2Resistance(d, p)
	up, _ := TrendlinesV2BreakUp(d, p)
	line := func(x int) float64 { return 120 + (110-120)/20.0*float64(x-10) }
	brk := -1
	for i, v := range up {
		if v == 1 {
			brk = i
			break
		}
	}
	if brk < 0 || !(closes[brk] > line(brk)) || closes[brk-1] > line(brk-1) {
		t.Fatalf("the break is on bar %d (closes %v, line %v)", brk, closes[max(brk, 1)-1:max(brk, 1)+1], line(max(brk, 1)))
	}
	for i := 33; i < brk; i++ { // the line is drawn from the bar confirming the newer peak (30 + 3)
		if math.Abs(res[i]-line(i)) > 1e-9 {
			t.Errorf("bar %d: resistance %v, the line is at %v", i, res[i], line(i))
		}
	}
	if !math.IsNaN(res[brk]) {
		t.Errorf("after the break no line stands: %v", res[brk])
	}
}
