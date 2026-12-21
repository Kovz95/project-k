package indicator

import (
	"math"
	"testing"
)

var kalmanTrendFns = map[string]IndicatorFunc{
	"kalman_trend": KalmanTrend, "kalman_trend_upper": KalmanTrendUpper,
	"kalman_trend_lower": KalmanTrendLower, "kalman_trend_slope": KalmanTrendSlope,
}

func headOf(d *OHLCV, n int) *OHLCV {
	return &OHLCV{Open: d.Open[:n], High: d.High[:n], Low: d.Low[:n], Close: d.Close[:n], Volume: d.Volume[:n]}
}

// Each bar's reading is the one the bars up to it give: the noise is the returns' variance as known then, not over the
// whole series (indicator-gaps-plan.md step 6). Also with closes that aren't above 0, which the filter skips.
func TestKalmanTrendReadsEachBarOnTheBarsUpToIt(t *testing.T) {
	gaps := randomOHLCV(400, 12)
	for _, i := range []int{3, 40, 41, 200, 399} {
		gaps.Close[i] = 0
	}
	gaps.Close[120] = math.NaN()
	for name, d := range map[string]*OHLCV{"walk": randomOHLCV(400, 11), "with gaps": gaps} {
		for fn, f := range kalmanTrendFns {
			for _, params := range []map[string]interface{}{{}, {"window": 10.0, "band": 3.0}} {
				whole, _ := f(d, params)
				for _, n := range []int{9, 10, 11, 12, 30, 41, 42, 121, 250, 399} {
					part, _ := f(headOf(d, n), params)
					a, b := whole[n-1], part[n-1]
					if math.IsNaN(a) != math.IsNaN(b) || (!math.IsNaN(a) && math.Abs(a-b) > 1e-12*math.Max(1, math.Abs(a))) {
						t.Errorf("%s %s %v: bar %d reads %v on the whole series, %v on the bars up to it", name, fn, params, n-1, a, b)
					}
				}
			}
		}
	}
}

// The filter starts on the 10th close above 0 and has no reading on a close it skips.
func TestKalmanTrendStartsOnTheTenthClose(t *testing.T) {
	d := randomOHLCV(60, 13)
	d.Close[4] = 0
	d.Close[30] = -1
	v, _ := KalmanTrend(d, map[string]interface{}{})
	for i, x := range v {
		want := i >= 10 && i != 30 // the 10th close above 0 is bar 10, as bar 4 isn't one
		if !math.IsNaN(x) != want {
			t.Errorf("bar %d: reading %v, want one: %v", i, x, want)
		}
	}
	if math.Abs(v[10]-d.Close[10]) > 1e-12*d.Close[10] {
		t.Errorf("the first reading is the close it starts on: %v vs %v", v[10], d.Close[10])
	}
	s, _ := KalmanTrendSlope(d, map[string]interface{}{})
	if s[10] != 0 {
		t.Errorf("the filter starts with no slope, got %v", s[10])
	}
}

// The bands sit either side of the trend, wider for a larger multiple, and the trend follows a rising price up.
func TestKalmanTrendBandsAndSlope(t *testing.T) {
	d := randomOHLCV(300, 14)
	for i := range d.Close {
		d.Close[i] = 100 * math.Exp(0.004*float64(i)) * (1 + 0.003*math.Sin(float64(i)))
	}
	tr, _ := KalmanTrend(d, map[string]interface{}{})
	up, _ := KalmanTrendUpper(d, map[string]interface{}{})
	lo, _ := KalmanTrendLower(d, map[string]interface{}{})
	up3, _ := KalmanTrendUpper(d, map[string]interface{}{"band": 3.0})
	sl, _ := KalmanTrendSlope(d, map[string]interface{}{})
	for i := 10; i < len(tr); i++ {
		if !(lo[i] < tr[i] && tr[i] < up[i] && up[i] < up3[i]) {
			t.Fatalf("bar %d: lower %v, trend %v, upper %v, upper at 3σ %v", i, lo[i], tr[i], up[i], up3[i])
		}
	}
	if last := sl[len(sl)-1]; math.Abs(last-0.4) > 0.05 {
		t.Errorf("the slope of a price rising 0.4%% a bar reads %v%% a bar", last)
	}
}
