package indicator

import (
	"math"
	"testing"
)

// maExtConstOHLCV builds an OHLCV of length n where every OHLC value equals c
// and every volume equals vol. Handy for constant-series sanity checks (any MA
// of a constant series equals that constant once warmed up).
func maExtConstOHLCV(n int, c, vol float64) *OHLCV {
	o := make([]float64, n)
	h := make([]float64, n)
	l := make([]float64, n)
	cl := make([]float64, n)
	v := make([]float64, n)
	for i := 0; i < n; i++ {
		o[i], h[i], l[i], cl[i], v[i] = c, c, c, c, vol
	}
	return &OHLCV{Open: o, High: h, Low: l, Close: cl, Volume: v}
}

// maExtRampOHLCV builds an OHLCV whose close rises linearly from 100 by step.
func maExtRampOHLCV(n int, step, vol float64) *OHLCV {
	o := make([]float64, n)
	h := make([]float64, n)
	l := make([]float64, n)
	cl := make([]float64, n)
	v := make([]float64, n)
	for i := 0; i < n; i++ {
		p := 100 + float64(i)*step
		o[i], h[i], l[i], cl[i], v[i] = p, p, p, p, vol
	}
	return &OHLCV{Open: o, High: h, Low: l, Close: cl, Volume: v}
}

type maExtFn func(*OHLCV, map[string]interface{}) ([]float64, error)

// checkLen asserts the output length matches the close length.
func checkLen(t *testing.T, name string, out []float64, data *OHLCV) {
	t.Helper()
	if len(out) != len(data.Close) {
		t.Fatalf("%s: length = %d, want %d", name, len(out), len(data.Close))
	}
}

// checkNoLeadingZero asserts that no leading value is an exact 0 (warmup must be
// NaN, never 0) for a positive-price series.
func checkNoLeadingZero(t *testing.T, name string, out []float64) {
	t.Helper()
	for i, v := range out {
		if v == 0 {
			t.Errorf("%s: index %d is exact 0 (warmup should be NaN, not 0)", name, i)
		}
		if !math.IsNaN(v) {
			break
		}
	}
}

// checkConstConverges asserts the last value equals the constant (within tol)
// for a constant-series input.
func checkConstConverges(t *testing.T, name string, out []float64, want, tol float64) {
	t.Helper()
	last := out[len(out)-1]
	if math.IsNaN(last) {
		t.Fatalf("%s: last value is NaN on constant series", name)
	}
	if math.Abs(last-want) > tol {
		t.Errorf("%s: last = %v, want ~%v", name, last, want)
	}
}

func TestMAExtConstantSeries(t *testing.T) {
	const n = 80
	const c = 50.0
	data := maExtConstOHLCV(n, c, 1000)

	cases := []struct {
		name string
		fn   maExtFn
	}{
		{"kalman", Kalman},
		{"vwma", VWMA},
		{"alma", ALMA},
		{"zlema", ZLEMA},
		{"vidya", VIDYA},
		{"mcginley", McGinley},
		{"dema", DEMA},
		{"tema", TEMA},
		{"wma", WMAIndicator},
		{"trima", TRIMA},
	}

	for _, tc := range cases {
		out, err := tc.fn(data, map[string]interface{}{})
		if err != nil {
			t.Fatalf("%s: unexpected error: %v", tc.name, err)
		}
		checkLen(t, tc.name, out, data)
		checkNoLeadingZero(t, tc.name, out)
		// Every MA of a constant series must equal that constant once defined.
		checkConstConverges(t, tc.name, out, c, 1e-6)
	}
}

// TestMAExtWarmupNaN checks that the period-based MAs have NaN warmup regions
// (not zeros) at their leading indices. Kalman and McGinley are seeded from bar
// 0 and are intentionally excluded.
func TestMAExtWarmupNaN(t *testing.T) {
	data := maExtRampOHLCV(60, 1.0, 1000)

	cases := []struct {
		name  string
		fn    maExtFn
		param map[string]interface{}
		// index that must be NaN (inside warmup)
		nanIdx int
	}{
		{"vwma", VWMA, map[string]interface{}{"timeperiod": 20}, 18},
		{"alma", ALMA, map[string]interface{}{"timeperiod": 9}, 7},
		{"zlema", ZLEMA, map[string]interface{}{"timeperiod": 20}, 18},
		{"vidya", VIDYA, map[string]interface{}{"timeperiod": 14}, 5},
		{"dema", DEMA, map[string]interface{}{"timeperiod": 20}, 5},
		{"tema", TEMA, map[string]interface{}{"timeperiod": 20}, 5},
		{"wma", WMAIndicator, map[string]interface{}{"timeperiod": 20}, 5},
		{"trima", TRIMA, map[string]interface{}{"timeperiod": 20}, 5},
	}

	for _, tc := range cases {
		out, err := tc.fn(data, tc.param)
		if err != nil {
			t.Fatalf("%s: unexpected error: %v", tc.name, err)
		}
		checkLen(t, tc.name, out, data)
		if !math.IsNaN(out[tc.nanIdx]) {
			t.Errorf("%s: index %d = %v, want NaN (warmup)", tc.name, tc.nanIdx, out[tc.nanIdx])
		}
	}
}

// TestVWMAEqualsSMAOnEqualVolume verifies that with constant volume VWMA reduces
// to a plain SMA of the price.
func TestVWMAEqualsSMAOnEqualVolume(t *testing.T) {
	data := maExtRampOHLCV(50, 2.0, 500)
	params := map[string]interface{}{"timeperiod": 10}

	vwma, err := VWMA(data, params)
	if err != nil {
		t.Fatalf("VWMA error: %v", err)
	}
	sma, err := SMA(data, params)
	if err != nil {
		t.Fatalf("SMA error: %v", err)
	}
	if len(vwma) != len(sma) {
		t.Fatalf("length mismatch: vwma %d sma %d", len(vwma), len(sma))
	}
	for i := range vwma {
		if math.IsNaN(vwma[i]) || math.IsNaN(sma[i]) {
			continue
		}
		if math.Abs(vwma[i]-sma[i]) > 1e-6 {
			t.Errorf("index %d: vwma %v != sma %v", i, vwma[i], sma[i])
		}
	}
}

// TestVWMAZeroVolumeIsNaN verifies a window whose total volume is zero yields NaN.
func TestVWMAZeroVolumeIsNaN(t *testing.T) {
	data := maExtRampOHLCV(30, 1.0, 0) // all volumes zero
	out, err := VWMA(data, map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatalf("VWMA error: %v", err)
	}
	for i := 4; i < len(out); i++ {
		if !math.IsNaN(out[i]) {
			t.Errorf("index %d = %v, want NaN (zero volume window)", i, out[i])
		}
	}
}

// TestKalmanSeededFromBarZero verifies Kalman is defined from bar 0 and tracks a
// constant exactly.
func TestKalmanSeededFromBarZero(t *testing.T) {
	data := maExtConstOHLCV(20, 42.0, 100)
	out, err := Kalman(data, map[string]interface{}{})
	if err != nil {
		t.Fatalf("Kalman error: %v", err)
	}
	if math.IsNaN(out[0]) || out[0] != 42.0 {
		t.Errorf("Kalman[0] = %v, want 42", out[0])
	}
	if math.Abs(out[len(out)-1]-42.0) > 1e-9 {
		t.Errorf("Kalman last = %v, want 42", out[len(out)-1])
	}
}

// TestMcGinleySeededFromBarZero verifies McGinley is defined from bar 0.
func TestMcGinleySeededFromBarZero(t *testing.T) {
	data := maExtConstOHLCV(20, 7.5, 100)
	out, err := McGinley(data, map[string]interface{}{"timeperiod": 14})
	if err != nil {
		t.Fatalf("McGinley error: %v", err)
	}
	if math.IsNaN(out[0]) || out[0] != 7.5 {
		t.Errorf("McGinley[0] = %v, want 7.5", out[0])
	}
	if math.Abs(out[len(out)-1]-7.5) > 1e-9 {
		t.Errorf("McGinley last = %v, want 7.5", out[len(out)-1])
	}
}

// TestMAExtRespectsInputParam verifies resolveInput is honored (input=High).
func TestMAExtRespectsInputParam(t *testing.T) {
	n := 40
	data := maExtRampOHLCV(n, 1.0, 100)
	// Bump High above Close so an input=High MA differs from the default.
	for i := range data.High {
		data.High[i] = data.Close[i] + 10
	}
	def, _ := WMAIndicator(data, map[string]interface{}{"timeperiod": 10})
	hi, _ := WMAIndicator(data, map[string]interface{}{"timeperiod": 10, "input": "High"})
	last := n - 1
	if math.Abs((hi[last]-def[last])-10) > 1e-6 {
		t.Errorf("input=High not honored: hi %v vs def %v", hi[last], def[last])
	}
}
