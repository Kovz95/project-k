package indicator

import (
	"math"
	"testing"
)

// zigzagOHLCV builds an oscillating series (period ~10 bars) on a gentle uptrend
// so that several strict pivot highs and lows form, letting both trendlines
// resolve to finite values.
func zigzagOHLCV(n int) *OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)

	for i := 0; i < n; i++ {
		wave := 10.0 * math.Sin(float64(i)*math.Pi/5.0)
		trend := float64(i) * 0.3
		mid := 100.0 + trend + wave
		open[i] = mid
		high[i] = mid + 1.0
		low[i] = mid - 1.0
		close[i] = mid
		volume[i] = 1_000_000
	}
	return &OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

func TestComputeAutoTrendlineShapeAndPulses(t *testing.T) {
	data := zigzagOHLCV(60)
	n := 2

	r := computeAutoTrendline(data, n)
	yUp, yDn, newUp, newDn := r.up, r.dn, r.newUp, r.newDn

	want := data.Len()
	for name, s := range map[string][]float64{"yUp": yUp, "yDn": yDn, "newUp": newUp, "newDn": newDn} {
		if len(s) != want {
			t.Fatalf("%s length = %d, want %d", name, len(s), want)
		}
	}

	// Pulse series must be strictly 0 or 1.
	for i := range newUp {
		if newUp[i] != 0 && newUp[i] != 1 {
			t.Fatalf("newUp[%d] = %v, want 0 or 1", i, newUp[i])
		}
		if newDn[i] != 0 && newDn[i] != 1 {
			t.Fatalf("newDn[%d] = %v, want 0 or 1", i, newDn[i])
		}
	}

	// At least one pivot of each type should be confirmed over 60 oscillating bars.
	if sum(newUp) < 1 {
		t.Fatal("expected at least one confirmed pivot high")
	}
	if sum(newDn) < 1 {
		t.Fatal("expected at least one confirmed pivot low")
	}

	// Once two pivots form, the trendline value must become finite. The first
	// few bars (before two pivots are confirmed) must be NaN.
	if !math.IsNaN(yUp[0]) {
		t.Fatalf("yUp[0] = %v, want NaN before any pivot is confirmed", yUp[0])
	}
	if math.IsNaN(yUp[want-1]) {
		t.Fatal("yUp last bar is NaN, expected a finite resistance value")
	}
	if math.IsNaN(yDn[want-1]) {
		t.Fatal("yDn last bar is NaN, expected a finite support value")
	}
}

func TestAutoTrendlineFuncsReturnFullLengthSeries(t *testing.T) {
	data := zigzagOHLCV(60)
	params := map[string]interface{}{"length": 2}

	funcs := map[string]IndicatorFunc{
		"upper":              AutoTrendlineUpper,
		"lower":              AutoTrendlineLower,
		"break_up":           AutoTrendlineBreakUp,
		"break_down":         AutoTrendlineBreakDown,
		"cross_upper":        AutoTrendlineCrossUpper,
		"cross_lower":        AutoTrendlineCrossLower,
		"cross_any":          AutoTrendlineCrossAny,
		"resistance_changed": AutoTrendlineResistanceChanged,
		"support_changed":    AutoTrendlineSupportChanged,
		"new":                AutoTrendlineNew,
	}

	for name, fn := range funcs {
		out, err := fn(data, params)
		if err != nil {
			t.Fatalf("%s returned error: %v", name, err)
		}
		if len(out) != data.Len() {
			t.Fatalf("%s length = %d, want %d", name, len(out), data.Len())
		}
	}

	// The pulse-style funcs must produce strictly 0/1 series.
	pulseFuncs := []string{"break_up", "break_down", "cross_upper", "cross_lower", "cross_any", "resistance_changed", "support_changed", "new"}
	for _, name := range pulseFuncs {
		out, _ := funcs[name](data, params)
		for i, v := range out {
			if v != 0 && v != 1 {
				t.Fatalf("%s[%d] = %v, want 0 or 1", name, i, v)
			}
		}
	}
}

func TestAutoTrendlineRegistered(t *testing.T) {
	r := NewDefaultRegistry()
	names := []string{
		"auto_trendline_upper", "auto_trendline_lower", "auto_trendline_break_up",
		"auto_trendline_break_down", "auto_trendline_cross_upper", "auto_trendline_cross_lower",
		"auto_trendline_cross_any", "auto_trendline_resistance_changed",
		"auto_trendline_support_changed", "auto_trendline_new",
	}
	for _, name := range names {
		if _, ok := r.Get(name); !ok {
			t.Fatalf("indicator %q not registered", name)
		}
	}
}

// walkOHLCV is a seeded random walk in whole cents, so closes can sit on a line's level and pivots can tie.
func walkOHLCV(n int, seed uint32) *OHLCV {
	d := &OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n), Volume: make([]float64, n)}
	rnd := func() float64 { seed = seed*1103515245 + 12345; return float64(seed>>8) / float64(1<<24) }
	px := 50.0
	for i := 0; i < n; i++ {
		o := px
		px = math.Round(px*(1+(rnd()-0.5)*0.06)*100) / 100
		d.Open[i], d.Close[i] = o, px
		d.High[i] = math.Round(math.Max(o, px)*(1+rnd()*0.01)*100) / 100
		d.Low[i] = math.Round(math.Min(o, px)*(1-rnd()*0.01)*100) / 100
		d.Volume[i] = 1000
	}
	return d
}

// referenceTrendlines is Charts' rule written out the long way (lib/fractalTrendlines.ts): at each bar, the line
// through the last two pivots known by then, and a cross as the close changing side of that line between the bar
// before and this one.
func referenceTrendlines(d *OHLCV, n int) (up, upAbove, upBelow, dn, dnAbove, dnBelow []float64) {
	L := d.Len()
	up, dn = NaN(L), NaN(L)
	upAbove, upBelow, dnAbove, dnBelow = make([]float64, L), make([]float64, L), make([]float64, L), make([]float64, L)
	isPivot := func(vals []float64, p int, high bool) bool {
		for k := 1; k <= n; k++ {
			if high && !(vals[p] > vals[p-k] && vals[p] > vals[p+k]) || !high && !(vals[p] < vals[p-k] && vals[p] < vals[p+k]) {
				return false
			}
		}
		return true
	}
	side := func(vals []float64, high bool, line, above, below []float64) {
		for i := 0; i < L; i++ {
			var ps []int
			for p := n; p+n <= i; p++ {
				if isPivot(vals, p, high) {
					ps = append(ps, p)
				}
			}
			if len(ps) < 2 {
				continue
			}
			x1, x2 := ps[len(ps)-2], ps[len(ps)-1]
			at := func(x int) float64 { return vals[x2] + (vals[x2]-vals[x1])/float64(x2-x1)*float64(x-x2) }
			line[i] = at(i)
			if i >= 1 {
				if d.Close[i-1] <= at(i-1) && d.Close[i] > at(i) {
					above[i] = 1
				} else if d.Close[i-1] >= at(i-1) && d.Close[i] < at(i) {
					below[i] = 1
				}
			}
		}
	}
	side(d.High, true, up, upAbove, upBelow)
	side(d.Low, false, dn, dnAbove, dnBelow)
	return
}

func sameSeries(t *testing.T, name string, got, want []float64) {
	t.Helper()
	for i := range want {
		if !(got[i] == want[i] || math.IsNaN(got[i]) && math.IsNaN(want[i])) {
			t.Fatalf("%s[%d] = %v, want %v", name, i, got[i], want[i])
		}
	}
}

// TestAutoTrendlineIsChartsFractalTrendlines: the lines and crosses are Charts' (indicator-gaps-plan.md step 4).
func TestAutoTrendlineIsChartsFractalTrendlines(t *testing.T) {
	oldRuleDiffers := 0
	for _, n := range []int{2, 3, 5} {
		d := walkOHLCV(500, uint32(20261220+n))
		r := computeAutoTrendline(d, n)
		up, upAbove, upBelow, dn, dnAbove, dnBelow := referenceTrendlines(d, n)
		sameSeries(t, "up", r.up, up)
		sameSeries(t, "dn", r.dn, dn)
		sameSeries(t, "upAbove", r.upAbove, upAbove)
		sameSeries(t, "upBelow", r.upBelow, upBelow)
		sameSeries(t, "dnAbove", r.dnAbove, dnAbove)
		sameSeries(t, "dnBelow", r.dnBelow, dnBelow)
		// The rule this replaced compared the close with the line of the bar before, the old line on the bar a new
		// pivot is confirmed: it saw a redrawn line as a cross, and missed a cross of a line that appears.
		for _, pair := range [][2][]float64{
			{crossUp(d.Close, r.up), r.upAbove}, {crossDown(d.Close, r.up), r.upBelow},
			{crossUp(d.Close, r.dn), r.dnAbove}, {crossDown(d.Close, r.dn), r.dnBelow},
		} {
			for i := range pair[0] {
				if pair[0][i] != pair[1][i] {
					oldRuleDiffers++
				}
			}
		}
		for name, fn := range map[string]IndicatorFunc{"break_up": AutoTrendlineBreakUp, "break_down": AutoTrendlineBreakDown} {
			got, _ := fn(d, map[string]interface{}{"length": n})
			want := upAbove
			if name == "break_down" {
				want = dnBelow
			}
			sameSeries(t, name, got, want)
		}
	}
	t.Logf("bars where the old cross rule differs: %d", oldRuleDiffers)
	if oldRuleDiffers == 0 {
		t.Fatal("the walks never told the two cross rules apart: the test proves nothing")
	}
}

// A missing value is no pivot, and keeps a neighbour from being one, as in Charts.
func TestAutoTrendlineMissingValueIsNoPivot(t *testing.T) {
	d := zigzagOHLCV(60)
	base := computeAutoTrendline(d, 2)
	var p int
	for i := range base.newUp {
		if base.newUp[i] == 1 {
			p = i - 2
			break
		}
	}
	d.High[p+1] = math.NaN()
	if computeAutoTrendline(d, 2).newUp[p+2] != 0 {
		t.Fatal("a pivot with a missing neighbour was confirmed")
	}
	d.High[p+1] = d.High[p] - 1
	d.High[p] = math.NaN()
	if computeAutoTrendline(d, 2).newUp[p+2] != 0 {
		t.Fatal("a missing high was confirmed as a pivot")
	}
}

func sum(s []float64) float64 {
	total := 0.0
	for _, v := range s {
		total += v
	}
	return total
}
