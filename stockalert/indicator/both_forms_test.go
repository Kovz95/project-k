package indicator

import (
	"math"
	"strings"
	"testing"
)

// Gap 3 (reit-viz/docs/indicator-gaps-plan.md §3.1): each of the five that differed from Charts takes Charts' form
// as a keyword, its default staying the engine's own. The numbers against Charts' are proven by
// expr/indicator_parity_test.go; these check what each form means and that a bad value is an error.

func seriesOf(t *testing.T, f IndicatorFunc, data *OHLCV, p map[string]interface{}) []float64 {
	t.Helper()
	out, err := f(data, p)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestBothFormsTDREIFilterOff(t *testing.T) {
	data := randomOHLCV(300, 7)
	on := seriesOf(t, TDREI, data, map[string]interface{}{})
	off := seriesOf(t, TDREI, data, map[string]interface{}{"filter": "off"})
	// Without the filter the first reading comes 4 bars sooner (nothing reads 5–6 bars back), and every bar counts.
	if math.IsNaN(off[6]) || !math.IsNaN(off[5]) || !math.IsNaN(on[9]) {
		t.Fatalf("warm-up: off[5]=%v off[6]=%v on[9]=%v", off[5], off[6], on[9])
	}
	differ := 0
	for i := 10; i < len(on); i++ {
		if on[i] != off[i] {
			differ++
		}
	}
	if differ == 0 {
		t.Fatal("filter='off' changed nothing")
	}
	// A steady rise: every bar's range clears the one 5–6 bars back, so DeMark's filter reads 0 and the plain one 100.
	closes := make([]float64, 60)
	for i := range closes {
		closes[i] = 100 * math.Pow(1.05, float64(i))
	}
	trend := buildOHLCV(closes)
	if v := seriesOf(t, TDREI, trend, map[string]interface{}{})[50]; v != 0 {
		t.Errorf("steady rise, DeMark filter: %v, want 0", v)
	}
	if v := seriesOf(t, TDREI, trend, map[string]interface{}{"filter": "OFF"})[50]; v != 100 {
		t.Errorf("steady rise, no filter: %v, want 100", v)
	}
}

func TestBothFormsCountdownDeferralOff(t *testing.T) {
	data := randomOHLCV(2000, 7)
	bar8 := seriesOf(t, TDCountdown, data, map[string]interface{}{})
	off := seriesOf(t, TDCountdown, data, map[string]interface{}{"deferral": "off"})
	thirteens := func(s []float64) int {
		n := 0
		for _, v := range s {
			if math.Abs(v) == 13 {
				n++
			}
		}
		return n
	}
	if thirteens(off) == 0 || thirteens(off) < thirteens(bar8) {
		t.Fatalf("13s: deferral off %d, bar 8 %d: dropping the rule can only complete more often", thirteens(off), thirteens(bar8))
	}
	same := true
	for i := range off {
		if off[i] != bar8[i] {
			same = false
		}
		// Up to 12 the two count alike: the rule only holds the 13th back.
		if math.Abs(bar8[i]) < 12 && math.Abs(off[i]) < 12 && off[i] != bar8[i] && i > 0 && off[i-1] == bar8[i-1] {
			t.Errorf("bar %d: counts part before 12: %v vs %v", i, off[i], bar8[i])
		}
	}
	if same {
		t.Fatal("deferral='off' changed nothing on 2000 bars")
	}
	// Aggressive has no deferral either way.
	a1 := seriesOf(t, TDCountdown, data, map[string]interface{}{"flavor": "aggressive"})
	a2 := seriesOf(t, TDCountdown, data, map[string]interface{}{"flavor": "aggressive", "deferral": "off"})
	for i := range a1 {
		if a1[i] != a2[i] {
			t.Fatalf("aggressive countdown read deferral at bar %d", i)
		}
	}
}

// gappedOHLCV opens each bar away from the prior close, so a true high or low can lie outside the bar.
func gappedOHLCV(n int) *OHLCV {
	d := randomOHLCV(n, 11)
	for i := 1; i < n; i++ {
		d.Open[i] = d.Close[i-1] * (1 + 0.02*math.Sin(float64(i)*1.7))
		d.High[i] = math.Max(d.Open[i], d.Close[i]) * 1.001
		d.Low[i] = math.Min(d.Open[i], d.Close[i]) * 0.999
	}
	return d
}

func TestBothFormsTDSTTrueRange(t *testing.T) {
	data := gappedOHLCV(1500)
	for _, f := range []struct {
		name  string
		fn    IndicatorFunc
		outer float64 // true range reaches at least as far: higher resistance (+1), lower support (-1)
	}{{"tdst_resistance", TDSTResistance, 1}, {"tdst_support", TDSTSupport, -1}} {
		bar := seriesOf(t, f.fn, data, map[string]interface{}{})
		tr := seriesOf(t, f.fn, data, map[string]interface{}{"hl": "true_range"})
		wider := 0
		for i := range bar {
			if math.IsNaN(bar[i]) != math.IsNaN(tr[i]) {
				t.Fatalf("%s bar %d: levels start on different bars", f.name, i)
			}
			if math.IsNaN(bar[i]) {
				continue
			}
			if (tr[i]-bar[i])*f.outer < 0 {
				t.Errorf("%s bar %d: true range %v inside the bars' own %v", f.name, i, tr[i], bar[i])
			}
			if tr[i] != bar[i] {
				wider++
			}
		}
		if wider == 0 {
			t.Errorf("%s: hl='true_range' changed nothing", f.name)
		}
	}
}

func TestBothFormsMADistanceSigned(t *testing.T) {
	data := randomOHLCV(400, 7)
	for _, ma := range []string{"SMA", "EMA", "T3", "HMA"} {
		abs := seriesOf(t, MADistancePct, data, map[string]interface{}{"timeperiod": 50, "ma_type": ma})
		signed := seriesOf(t, MADistancePct, data, map[string]interface{}{"timeperiod": 50, "ma_type": ma, "sign": "signed"})
		neg := 0
		for i := range abs {
			if math.IsNaN(abs[i]) != math.IsNaN(signed[i]) || (!math.IsNaN(abs[i]) && math.Abs(math.Abs(signed[i])-abs[i]) > 1e-9) {
				t.Fatalf("%s bar %d: |signed| %v isn't abs %v", ma, i, signed[i], abs[i])
			}
			if signed[i] < 0 {
				neg++
			}
		}
		if neg == 0 {
			t.Errorf("%s: no bar below its MA in 400", ma)
		}
	}
}

func TestBothFormsBadValuesAreErrors(t *testing.T) {
	data := randomOHLCV(100, 7)
	for _, c := range []struct {
		fn  IndicatorFunc
		key string
		v   interface{}
	}{
		{TDREI, "filter", "none"}, {TDREI, "filter", false},
		{TDCountdown, "deferral", "yes"}, {TDCountdown, "deferral", 8.0},
		{TDSTResistance, "hl", "true"}, {TDSTSupport, "hl", true},
		{MADistancePct, "sign", "+"}, {MADistancePct, "sign", true},
	} {
		if _, err := c.fn(data, map[string]interface{}{c.key: c.v}); err == nil || !strings.Contains(err.Error(), c.key) {
			t.Errorf("%s=%v: want an error naming %s, got %v", c.key, c.v, c.key, err)
		}
	}
}
