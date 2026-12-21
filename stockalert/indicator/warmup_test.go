package indicator

import (
	"fmt"
	"math"
	"math/rand"
	"sort"
	"testing"

	"github.com/markcheno/go-talib"
)

// randomOHLCV is a random walk with real highs, lows and volume: no flat stretch, so a 0 there is a warm-up, not a
// reading, unless it is one by chance.
func randomOHLCV(n int, seed int64) *OHLCV {
	rng := rand.New(rand.NewSource(seed))
	d := &OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n), Volume: make([]float64, n)}
	p := 100.0
	for i := 0; i < n; i++ {
		o := p
		p *= 1 + rng.NormFloat64()*0.015
		d.Open[i], d.Close[i] = o, p
		d.High[i] = math.Max(o, p) * (1 + rng.Float64()*0.01)
		d.Low[i] = math.Min(o, p) * (1 - rng.Float64()*0.01)
		d.Volume[i] = 1e6 * (0.5 + rng.Float64())
	}
	return d
}

func callSafely(fn IndicatorFunc, d *OHLCV, params map[string]interface{}) (out []float64, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	return fn(d, params)
}

// zeroWarmupKept: registered functions whose first values are still 0 on every series, and why.
var zeroWarmupKept = map[string]string{
	"harsi_ma":                 "HARSI keeps TA-Lib's warm-up: Charts' HARSI (alert version) copies it, and live alerts read harsi_flip",
	"macd_sr_resistance_count": "a count: 0 levels is a reading",
	"macd_sr_support_count":    "a count: 0 levels is a reading",
	"pivot_sr":                 "a signal: 0 is no level, a reading",
	"td_setup":                 "a count: 0 is no setup, a reading",
	"td_countdown":             "a count: 0 is no countdown, a reading",
	"td_combo":                 "a count: 0 is no combo, a reading",
	"drawdown":                 "a reading: the first bar is the highest so far, 0% below it, as Charts draws it",
	"kalman_trend_slope":       "the filter's own start: Kalman Trend begins with no slope and Charts draws it at 0",
}

// Every registered function's warm-up is empty, not go-talib's zeros (warmup.go). A 0 that comes first on three
// different random series is a warm-up: a reading of 0 would come first by chance on one of them at most.
func TestNoZeroWarmup(t *testing.T) {
	r := NewDefaultRegistry()
	names := r.Names()
	sort.Strings(names)
	registered := map[string]bool{}
	for _, n := range names {
		registered[n] = true
	}
	for name := range zeroWarmupKept {
		if !registered[name] {
			t.Errorf("zeroWarmupKept lists %q, which isn't registered any more", name)
		}
	}
	series := []*OHLCV{randomOHLCV(400, 7), randomOHLCV(400, 8), randomOHLCV(400, 9)}
	for _, name := range names {
		if _, ok := zeroWarmupKept[name]; ok {
			continue
		}
		fn, _ := r.Get(name)
		zeroFirst := true
		for _, d := range series {
			out, err := callSafely(fn, d, map[string]interface{}{})
			if err != nil || len(out) == 0 {
				zeroFirst = false // needs settings it wasn't given: not this test's business
				break
			}
			distinct := map[float64]bool{}
			for _, v := range out {
				if !math.IsNaN(v) {
					distinct[v] = true
				}
			}
			if len(distinct) <= 4 {
				zeroFirst = false // a signal (−1/0/1, 0/1): 0 is a reading
				break
			}
			i := LeadingNaN(out)
			if i >= len(out) || out[i] != 0 {
				zeroFirst = false
				break
			}
		}
		if zeroFirst {
			t.Errorf("%s: its first values are 0 on every series, go-talib's warm-up rather than readings. Make them NaN "+
				"(warmup.go), or list it in zeroWarmupKept with why", name)
		}
	}
}

// The oscillators that sit at exactly 0 blank TA-Lib's lookback, no more and no less: go-talib's output is 0 on
// every bar before it on every series, and not 0 on the bar itself on at least one, and after it nothing changes.
func TestOscillatorWarmupIsTALibLookback(t *testing.T) {
	type tc struct {
		name   string
		params map[string]interface{}
		raw    func(d *OHLCV) []float64
		lb     int
	}
	stochK := func(fk, sk, sd int) func(d *OHLCV) []float64 {
		return func(d *OHLCV) []float64 {
			k, _ := talib.Stoch(d.High, d.Low, d.Close, fk, sk, talib.SMA, sd, talib.SMA)
			return k
		}
	}
	stochD := func(fk, sk, sd int) func(d *OHLCV) []float64 {
		return func(d *OHLCV) []float64 {
			_, v := talib.Stoch(d.High, d.Low, d.Close, fk, sk, talib.SMA, sd, talib.SMA)
			return v
		}
	}
	stochRsi := func(p, fk, fd int, wantD bool) func(d *OHLCV) []float64 {
		return func(d *OHLCV) []float64 {
			k, v := talib.StochRsi(d.Close, p, fk, fd, talib.SMA)
			if wantD {
				return v
			}
			return k
		}
	}
	period := func(p int) map[string]interface{} { return map[string]interface{}{"timeperiod": p} }
	cases := []tc{
		{"stoch_k", nil, stochK(5, 3, 3), 8},
		{"stoch_k", map[string]interface{}{"fast_k_period": 9, "slow_k_period": 4, "slow_d_period": 2}, stochK(9, 4, 2), 12},
		{"stoch_d", nil, stochD(5, 3, 3), 8},
		{"stoch_d", map[string]interface{}{"fast_k_period": 9, "slow_k_period": 4, "slow_d_period": 2}, stochD(9, 4, 2), 12},
		{"slow_stoch_k", nil, stochK(14, 3, 3), 17},
		{"slow_stoch_d", map[string]interface{}{"smooth_k": 10, "smooth_d": 5}, stochD(10, 3, 5), 15},
		{"stoch_rsi_k", nil, stochRsi(14, 5, 3, false), 20},
		{"stoch_rsi_k", map[string]interface{}{"timeperiod": 10, "fast_k_period": 3, "fast_d_period": 2}, stochRsi(10, 3, 2, false), 13},
		{"stoch_rsi_d", nil, stochRsi(14, 5, 3, true), 20},
		{"mfi", period(14), func(d *OHLCV) []float64 { return talib.Mfi(d.High, d.Low, d.Close, d.Volume, 14) }, 14},
		{"mom", period(10), func(d *OHLCV) []float64 { return talib.Mom(d.Close, 10) }, 10},
		{"cmo", period(9), func(d *OHLCV) []float64 { return talib.Cmo(d.Close, 9) }, 9},
		{"roc", period(10), func(d *OHLCV) []float64 { return talib.Roc(d.Close, 10) }, 10},
		{"willr", period(14), func(d *OHLCV) []float64 { return talib.WillR(d.High, d.Low, d.Close, 14) }, 13},
		{"aroon_osc", period(14), func(d *OHLCV) []float64 { return talib.AroonOsc(d.High, d.Low, 14) }, 14},
		{"plus_di", period(14), func(d *OHLCV) []float64 { return talib.PlusDI(d.High, d.Low, d.Close, 14) }, 14},
		{"minus_di", period(7), func(d *OHLCV) []float64 { return talib.MinusDI(d.High, d.Low, d.Close, 7) }, 7},
	}
	r := NewDefaultRegistry()
	for _, c := range cases {
		t.Run(fmt.Sprintf("%s%v", c.name, c.params), func(t *testing.T) {
			fn, ok := r.Get(c.name)
			if !ok {
				t.Fatalf("%s isn't registered", c.name)
			}
			readingAtLookback := false
			for seed := int64(1); seed <= 20; seed++ {
				d := randomOHLCV(300, seed)
				raw := c.raw(d)
				for i := 0; i < c.lb; i++ {
					if raw[i] != 0 {
						t.Fatalf("seed %d: go-talib has a value (%g) on bar %d, inside the lookback %d: the lookback is too long", seed, raw[i], i, c.lb)
					}
				}
				readingAtLookback = readingAtLookback || raw[c.lb] != 0
				out, err := fn(d, c.params)
				if err != nil {
					t.Fatal(err)
				}
				for i := range out {
					switch {
					case i < c.lb && !math.IsNaN(out[i]):
						t.Fatalf("seed %d: bar %d is %g, inside the warm-up", seed, i, out[i])
					case i >= c.lb && out[i] != raw[i]:
						t.Fatalf("seed %d: bar %d is %g, go-talib %g: only the warm-up may change", seed, i, out[i], raw[i])
					}
				}
			}
			if !readingAtLookback {
				t.Errorf("go-talib is 0 on bar %d on every series: still warming up, so the lookback is too short", c.lb)
			}
		})
	}
}

// Donchian's and Ichimoku's lines are empty until their channels exist: the Kijun from bar 25, Span A when both the
// Tenkan and the Kijun do (before, it averaged a 0 Kijun, half the price), the cloud when Span B does, and visual=True
// moves each displacement bars on.
func TestChannelWarmup(t *testing.T) {
	d := randomOHLCV(300, 7)
	r := NewDefaultRegistry()
	visual := func(p map[string]interface{}) map[string]interface{} {
		p["visual"] = true
		return p
	}
	cases := []struct {
		name   string
		params map[string]interface{}
		first  int
	}{
		{"donchian_upper", map[string]interface{}{}, 19},
		{"donchian_lower", map[string]interface{}{"length": 10}, 9},
		{"donchian_basis", map[string]interface{}{}, 19},
		{"donchian_width", map[string]interface{}{}, 19},
		{"donchian_position", map[string]interface{}{}, 19},
		{"ichimoku_conversion", map[string]interface{}{}, 8},
		{"ichimoku_base", map[string]interface{}{}, 25},
		{"ichimoku_span_a", map[string]interface{}{}, 25},
		{"ichimoku_span_a", visual(map[string]interface{}{}), 51},
		{"ichimoku_span_b", map[string]interface{}{}, 51},
		{"ichimoku_span_b", visual(map[string]interface{}{"periods": 44, "displacement": 22}), 65},
		{"ichimoku_cloud_top", map[string]interface{}{}, 51},
		{"ichimoku_cloud_bottom", visual(map[string]interface{}{}), 77},
		{"ichimoku_cloud_signal", map[string]interface{}{}, 51},
		{"ichimoku_cloud_signal", visual(map[string]interface{}{}), 77},
	}
	for _, c := range cases {
		fn, _ := r.Get(c.name)
		out, err := fn(d, c.params)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got := LeadingNaN(out); got != c.first {
			t.Errorf("%s%v: first reading on bar %d, want %d", c.name, c.params, got, c.first)
		}
		for i := c.first; i < len(out); i++ {
			if math.IsNaN(out[i]) {
				t.Errorf("%s%v: bar %d has no reading, after the warm-up", c.name, c.params, i)
				break
			}
		}
	}
}

// A function that only looks back over a window gives, from its first reading, what it gives on the same bars of a
// longer history. One that doesn't has a partial warm-up: HMA's 2·WMA(n/2) − 0 while WMA(n) still warmed up, Span A's
// average with a 0 Kijun, a slope across an average's zeros. (Recursive ones, EMA, Wilder's RSI, are left out: they
// start from a seed, as Charts and TradingView do, and converge.)
func TestWindowedFunctionsStartWhole(t *testing.T) {
	full := randomOHLCV(500, 7)
	const cut = 120
	late := full.From(cut)
	r := NewDefaultRegistry()
	none := map[string]interface{}{}
	cases := []struct {
		name   string
		params map[string]interface{}
	}{
		{"hma", none}, {"slope_hma", none}, {"slope_sma", none}, {"slsma", none}, {"lsma", none}, {"linear_reg", none},
		{"linear_reg_slope", none}, {"stddev", none}, {"bbands", none}, {"mom", none}, {"roc", none}, {"willr", none},
		{"aroon_osc", none}, {"mfi", none}, {"stoch_k", none}, {"stoch_d", none}, {"slow_stoch_k", none}, {"slow_stoch_d", none},
		{"ma_spread_zscore", none}, {"ma_spread_zscore", map[string]interface{}{"ma_type": "HMA"}},
		{"ma_distance_pct", map[string]interface{}{"ma_type": "HMA"}},
		{"ichimoku_conversion", none}, {"ichimoku_base", none}, {"ichimoku_span_a", none}, {"ichimoku_span_b", none},
		{"ichimoku_cloud_top", none}, {"ichimoku_cloud_bottom", none}, {"ichimoku_cloud_signal", none},
		{"ichimoku_span_a", map[string]interface{}{"visual": true}},
		{"donchian_upper", none}, {"donchian_lower", none}, {"donchian_basis", none}, {"donchian_width", none}, {"donchian_position", none},
	}
	for _, c := range cases {
		fn, _ := r.Get(c.name)
		a, err1 := fn(full, c.params)
		b, err2 := fn(late, c.params)
		if err1 != nil || err2 != nil {
			t.Fatalf("%s%v: %v %v", c.name, c.params, err1, err2)
		}
		first := LeadingNaN(b)
		if first >= len(b) {
			t.Fatalf("%s%v: no reading at all", c.name, c.params)
		}
		for j := first; j < len(b); j++ {
			if math.Abs(b[j]-a[cut+j]) > 1e-9*math.Max(1, math.Abs(a[cut+j])) {
				t.Errorf("%s%v: bar %d after the history starts is %g, %g on the longer history: a partial warm-up", c.name, c.params, j, b[j], a[cut+j])
				break
			}
		}
	}
}
