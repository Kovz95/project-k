package indicator

import (
	"math"
	"testing"

	"github.com/markcheno/go-talib"
)

// TestSARTrendIsTalibsSar: sarSeries is talib.Sar bit for bit, so sar_trend is the trend of the very dots sar(...)
// gives, and each dot sits on its trend's side of its bar.
func TestSARTrendIsTalibsSar(t *testing.T) {
	r := NewDefaultRegistry()
	sar, trendFn := r.MustGet("sar"), r.MustGet("sar_trend")
	for name, d := range fastWindowSeries() {
		if d.Len() < 2 {
			continue
		}
		for _, ap := range [][2]float64{{0.02, 0.2}, {0.01, 0.1}, {0.05, 0.5}, {0.3, 0.2}} {
			got, trend := sarSeries(d.High, d.Low, ap[0], ap[1])
			want := talib.Sar(d.High, d.Low, ap[0], ap[1])
			for i := 1; i < d.Len(); i++ {
				if math.Float64bits(got[i]) != math.Float64bits(want[i]) && !(math.IsNaN(got[i]) && math.IsNaN(want[i])) {
					t.Fatalf("%s %v: bar %d: sarSeries %v, talib.Sar %v", name, ap, i, got[i], want[i])
				}
				h, l := d.High[i], d.Low[i]
				if math.IsNaN(h) || math.IsNaN(l) || math.IsNaN(got[i]) {
					continue
				}
				if (trend[i] == 1 && got[i] > l) || (trend[i] == -1 && got[i] < h) || (trend[i] != 1 && trend[i] != -1) {
					t.Fatalf("%s %v: bar %d: trend %v with the dot at %v, bar %v to %v", name, ap, i, trend[i], got[i], l, h)
				}
			}
			p := map[string]interface{}{"acceleration": ap[0], "max_acceleration": ap[1]}
			reg, _ := sar(d, p)
			tr, _ := trendFn(d, p)
			for i := 1; i < d.Len(); i++ {
				if !math.IsNaN(reg[i]) && reg[i] != got[i] {
					t.Fatalf("%s %v: bar %d: sar(...) %v, sarSeries %v", name, ap, i, reg[i], got[i])
				}
				if math.Float64bits(tr[i]) != math.Float64bits(trend[i]) {
					t.Fatalf("%s %v: bar %d: sar_trend %v, want %v", name, ap, i, tr[i], trend[i])
				}
			}
			if !math.IsNaN(tr[0]) {
				t.Fatalf("%s: sar_trend has a reading on the first bar", name)
			}
		}
	}
}

// chartsAroon is Charts' computeAroon (reit-viz/client/src/lib/indicators.ts) as it was written: the window's highest
// high and lowest low by strict compares from the current bar back, so the more recent wins a tie.
func chartsAroon(d *OHLCV, period int) (up, down []float64) {
	n := d.Len()
	up, down = nanSliceF(n), nanSliceF(n)
	for i := period; i < n; i++ {
		hh, ll := math.Inf(-1), math.Inf(1)
		hIdx, lIdx, hOk, lOk := 0, 0, false, false
		for j := 0; j <= period; j++ {
			if h := d.High[i-j]; h > hh {
				hh, hIdx, hOk = h, j, true
			}
			if l := d.Low[i-j]; l < ll {
				ll, lIdx, lOk = l, j, true
			}
		}
		if hOk {
			up[i] = (100 * float64(period-hIdx)) / float64(period)
		}
		if lOk {
			down[i] = (100 * float64(period-lIdx)) / float64(period)
		}
	}
	return up, down
}

// TestAroonUpAndDown: Charts' own Aroon, bit for bit, and TA-Lib's oscillator is their difference. The functions
// themselves: the registry's also blank a frozen window (E1, frozen.go), which TestFrozenPriceHasNoMadeUpReading holds.
func TestAroonUpAndDown(t *testing.T) {
	upFn, downFn := AroonUp, AroonDown
	for name, d := range fastWindowSeries() {
		for _, period := range []int{1, 2, 14, 25} {
			p := map[string]interface{}{"timeperiod": period}
			up, _ := upFn(d, p)
			down, _ := downFn(d, p)
			wantUp, wantDown := chartsAroon(d, period)
			for i := 0; i < d.Len(); i++ {
				if math.Float64bits(up[i]) != math.Float64bits(wantUp[i]) || math.Float64bits(down[i]) != math.Float64bits(wantDown[i]) {
					t.Fatalf("%s period %d bar %d: up %v down %v, Charts %v %v", name, period, i, up[i], down[i], wantUp[i], wantDown[i])
				}
			}
			if name != "walk700" || period < 2 {
				continue
			}
			// TA-Lib doesn't skip a NaN high as Charts does: compare the windows that hold none.
			osc := talib.AroonOsc(d.High, d.Low, period)
			nans := nanCounts(d.High)
			for i := period; i < d.Len(); i++ {
				if hasNaN(nans, i-period, i) || math.IsNaN(up[i]) || math.IsNaN(down[i]) {
					continue
				}
				if math.Abs(up[i]-down[i]-osc[i]) > 1e-9 {
					t.Fatalf("period %d bar %d: up − down = %v, aroon_osc %v", period, i, up[i]-down[i], osc[i])
				}
			}
		}
	}
	if _, err := upFn(fastWindowSeries()["walk49"], map[string]interface{}{"timeperiod": 0}); err == nil {
		t.Fatal("aroon_up(0) gave a line")
	}
}

// TestAutocorrOfALevel: source='level' is Charts' rollingAutocorrOfSeries on the line's own values.
func TestAutocorrOfALevel(t *testing.T) {
	fn := NewDefaultRegistry().MustGet("autocorr")
	d := fastWindowSeries()["walk700"]
	x := d.Close
	for _, lw := range [][2]int{{1, 63}, {6, 63}, {5, 20}} {
		lag, window := lw[0], lw[1]
		got, err := fn(d, map[string]interface{}{"lag": lag, "timeperiod": window, "source": "level"})
		if err != nil {
			t.Fatal(err)
		}
		pairs := window - lag
		for i := range x {
			if i < window-1 {
				if !math.IsNaN(got[i]) {
					t.Fatalf("lag %d window %d: a reading at bar %d", lag, window, i)
				}
				continue
			}
			var sx, sy float64
			for j := i - pairs + 1; j <= i; j++ {
				sx += x[j-lag]
				sy += x[j]
			}
			mx, my := sx/float64(pairs), sy/float64(pairs)
			var cov, vx, vy float64
			for j := i - pairs + 1; j <= i; j++ {
				dx, dy := x[j-lag]-mx, x[j]-my
				cov += dx * dy
				vx += dx * dx
				vy += dy * dy
			}
			want := 0.0
			if den := math.Sqrt(vx * vy); den != 0 {
				want = math.Round(cov/den*10000) / 10000
			}
			if math.Abs(got[i]-want) > 1e-12 {
				t.Fatalf("lag %d window %d bar %d: %v, want %v", lag, window, i, got[i], want)
			}
		}
	}
}

// TestMADistanceOnSLSMAStartsWithIt: % from an SLSMA starts on the bar slsma(n) does, not n − 1 bars sooner on the inner
// regression's warm-up zeros.
func TestMADistanceOnSLSMAStartsWithIt(t *testing.T) {
	r := NewDefaultRegistry()
	d := fastWindowSeries()["walk700"]
	for _, n := range []int{5, 21, 50} {
		dist, err := r.MustGet("ma_distance_pct")(d, map[string]interface{}{"timeperiod": n, "ma_type": "SLSMA", "sign": "signed"})
		if err != nil {
			t.Fatal(err)
		}
		line, _ := r.MustGet("slsma")(d, map[string]interface{}{"length": n})
		if a, b := LeadingNaN(dist), LeadingNaN(line); a != b || a != 2*(n-1) {
			t.Fatalf("SLSMA %d: %% from it starts at bar %d, the line at %d, want %d", n, a, b, 2*(n-1))
		}
		for i := 2 * (n - 1); i < d.Len(); i++ {
			want := (d.Close[i] - line[i]) / line[i] * 100
			if math.Abs(dist[i]-want) > 1e-9*math.Max(1, math.Abs(want)) {
				t.Fatalf("SLSMA %d bar %d: %v, want %v", n, i, dist[i], want)
			}
		}
	}
}
