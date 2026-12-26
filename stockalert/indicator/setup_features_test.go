package indicator

import (
	"math"
	"strings"
	"testing"
)

// featureBars is a walk with a frozen stretch (bars 200–259) and volume, weekdays aside.
func featureBars(n int) *OHLCV {
	d := &OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n), Volume: make([]float64, n)}
	seed := uint64(11)
	rnd := func() float64 {
		seed = seed*6364136223846793005 + 1442695040888963407
		return float64(seed>>11) / (1 << 53)
	}
	c := 50.0
	for i := 0; i < n; i++ {
		frozen := i >= 200 && i < 260
		o := c
		if !frozen {
			c *= math.Exp((rnd() - 0.5) * 0.04)
		}
		d.Open[i], d.Close[i] = o, c
		d.High[i], d.Low[i] = math.Max(o, c)*(1+rnd()*0.01), math.Min(o, c)*(1-rnd()*0.01)
		d.Volume[i] = 1000 + 500*rnd()
		if frozen {
			d.Open[i], d.High[i], d.Low[i], d.Volume[i] = c, c, c, 0
		}
	}
	return d
}

func featureColumn(t *testing.T, d *OHLCV, key string, extra []float64) []float64 {
	t.Helper()
	rows, width, err := Records("setup_features", d, map[string]interface{}{"keys": key}, extra)
	if err != nil || width != 1 {
		t.Fatalf("%s: width %d, %v", key, width, err)
	}
	return rows
}

func TestSetupFeaturesColumnsInOrder(t *testing.T) {
	d := featureBars(600)
	names := SetupFeatureNames()
	if len(names) != 95 {
		t.Fatalf("%d features, Similar Setups has 95", len(names))
	}
	bench := featureBars(600).Close
	rows, width, err := Records("setup_features", d, map[string]interface{}{"keys": strings.Join(names, ",")}, bench)
	if err != nil || width != len(names) || len(rows) != width*d.Len() {
		t.Fatalf("width %d, %d values, %v", width, len(rows), err)
	}
	// Each column is the feature asked for alone.
	for k, name := range names {
		alone := featureColumn(t, d, name, bench)
		for i := 0; i < d.Len(); i++ {
			a, b := rows[i*width+k], alone[i]
			if !(a == b || (math.IsNaN(a) && math.IsNaN(b))) {
				t.Fatalf("%s, bar %d: %v together, %v alone", name, i, a, b)
			}
		}
	}
}

func TestSetupFeaturesRefuse(t *testing.T) {
	d := featureBars(300)
	if _, _, err := Records("setup_features", d, map[string]interface{}{"keys": "rsi14,nope"}, nil); err == nil {
		t.Fatal("an unknown feature is refused")
	}
	if _, _, err := Records("setup_features", d, map[string]interface{}{"keys": "relStr20"}, make([]float64, 10)); err == nil {
		t.Fatal("a benchmark of other bars is refused")
	}
	// Without a benchmark, the benchmark's features have no reading.
	for _, v := range featureColumn(t, d, "rollBeta60Bench", nil) {
		if !math.IsNaN(v) {
			t.Fatal("rollBeta60Bench without a benchmark")
		}
	}
}

// Bars too few for a period: a go-talib function panics, which in the browser's engine would stop the engine. The
// feature has no reading instead, and the rest answer.
func TestSetupFeaturesShortSeries(t *testing.T) {
	d := featureBars(30)
	names := SetupFeatureNames()
	rows, width, err := Records("setup_features", d, map[string]interface{}{"keys": strings.Join(names, ",")}, nil)
	if err != nil {
		t.Fatal(err)
	}
	read := map[string]bool{}
	for k, name := range names {
		for i := 0; i < d.Len(); i++ {
			if !math.IsNaN(rows[i*width+k]) {
				read[name] = true
			}
		}
	}
	if !read["rsi14"] || read["smaDist200"] {
		t.Fatalf("on 30 bars: rsi14 %v, smaDist200 %v", read["rsi14"], read["smaDist200"])
	}
}

func TestRecordsTurnsAPanicIntoAnError(t *testing.T) {
	recordFuncs["test_panics"] = func(*OHLCV, map[string]interface{}, []float64) ([]float64, int, error) { panic("index out of range") }
	defer delete(recordFuncs, "test_panics")
	if _, _, err := Records("test_panics", featureBars(10), nil, nil); err == nil || !strings.Contains(err.Error(), "too short") {
		t.Fatalf("got %v", err)
	}
}

// E1: where the last 20 closes are one price, Bollinger's width is 0 (a frozen price's deviation) and %B has no
// reading, as bb_percent_b; TA-Lib's running variance would leave both noise.
func TestSetupFeaturesBandsOnAFrozenPrice(t *testing.T) {
	d := featureBars(400)
	width, pctB := featureColumn(t, d, "bbWidth20", nil), featureColumn(t, d, "bbPctB20", nil)
	run := frozenRun(frozenInput, d, map[string]interface{}{})
	frozen := 0
	for i := range run {
		if run[i] < 20 {
			if i > 40 && (math.IsNaN(width[i]) || math.IsNaN(pctB[i])) {
				t.Fatalf("bar %d moved: width %v, %%B %v", i, width[i], pctB[i])
			}
			continue
		}
		frozen++
		if width[i] != 0 || !math.IsNaN(pctB[i]) {
			t.Fatalf("bar %d frozen: width %v, %%B %v", i, width[i], pctB[i])
		}
	}
	if frozen < 30 {
		t.Fatalf("%d frozen bars", frozen)
	}
}

// The indicators a feature reads are the registry's own, E1 included.
func TestSetupFeaturesReadTheRegistry(t *testing.T) {
	d := featureBars(600)
	reg := NewDefaultRegistry()
	for _, c := range []struct {
		feature, name string
		params        map[string]interface{}
	}{
		{"rsi14", "rsi", map[string]interface{}{"timeperiod": 14}},
		{"cci20", "cci", map[string]interface{}{"timeperiod": 20}},
		{"adx14", "adx", map[string]interface{}{"timeperiod": 14}},
		{"macd_hist", "macd_histogram", map[string]interface{}{"fast": 12, "slow": 26, "signal": 9}},
		{"ultOsc", "ult_osc", map[string]interface{}{"period1": 7, "period2": 14, "period3": 28}},
		{"donchianPct20", "donchian_position", map[string]interface{}{"length": 20}},
	} {
		fn, _ := reg.Get(c.name)
		want, err := fn(d, c.params)
		if err != nil {
			t.Fatal(err)
		}
		got := featureColumn(t, d, c.feature, nil)
		blank := 0
		for i := range want {
			if !(got[i] == want[i] || (math.IsNaN(got[i]) && math.IsNaN(want[i]))) {
				t.Fatalf("%s, bar %d: %v, %s %v", c.feature, i, got[i], c.name, want[i])
			}
			if i >= 230 && i < 260 && math.IsNaN(got[i]) {
				blank++
			}
		}
		if c.feature == "rsi14" && blank == 0 {
			t.Fatal("rsi14 reads a frozen price (E1)")
		}
	}
}

// The days since the window's high or low (a queue) are the scan's: of equal extremes the first, 0 where the bar's own
// close is the extreme, and only finite closes count.
func TestSetupFeaturesDaysSinceExtremeIsTheScan(t *testing.T) {
	scan := func(x []float64, period int, high bool) []float64 {
		out := nanSeries(len(x))
		for o := period - 1; o < len(x); o++ {
			idx, best := o, x[o]
			for s := o - period + 1; s <= o; s++ {
				if c := x[s]; finiteNum(c) && (high && c > best || !high && c < best) {
					best, idx = c, s
				}
			}
			out[o] = float64(o - idx)
		}
		return out
	}
	for name, d := range fastWindowSeries() {
		for _, period := range []int{1, 2, 5, 20, 252} {
			for _, high := range []bool{true, false} {
				want, got := scan(d.Close, period, high), ssDaysSinceExtreme(d.Close, period, high)
				for i := range want {
					if !(want[i] == got[i] || math.IsNaN(want[i]) && math.IsNaN(got[i])) {
						t.Fatalf("%s, %d bars, high %v, bar %d: %v, the scan %v", name, period, high, i, got[i], want[i])
					}
				}
			}
		}
	}
}

// Benchmarks: go test -run XXX -bench SetupFeatures (the browser runs these about 2.4 times slower).
func benchFeatures(b *testing.B, keys string) {
	d := featureBars(2500)
	bench := featureBars(2500).Close
	p := map[string]interface{}{"keys": keys}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, _, err := Records("setup_features", d, p, bench); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkSetupFeaturesDefault(b *testing.B) {
	benchFeatures(b, "smaDist50,smaDist200,ret20,ret63,vol30,rsi14")
}
func BenchmarkSetupFeaturesAll(b *testing.B) {
	benchFeatures(b, strings.Join(SetupFeatureNames(), ","))
}

func BenchmarkSetupFeaturesKitchenSink(b *testing.B) {
	benchFeatures(b, "smaDist50,smaDist200,ret20,ret63,ret252,rsi14,macd_hist,stochRsi14,vol30,bbPctB20,drawdown,relStr63,rollCorr60Bench,skew60,adx14,linreg_slope60,volumeZ20,cmf20")
}
