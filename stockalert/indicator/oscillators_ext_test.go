package indicator

import (
	"math"
	"testing"
)

// assertLenAndWarmup checks the output length matches the input and that the
// first `warmup` bars are NaN (not a spurious 0).
func assertLenAndWarmup(t *testing.T, name string, out []float64, n, warmup int) {
	t.Helper()
	if len(out) != n {
		t.Fatalf("%s: len=%d, want %d", name, len(out), n)
	}
	for i := 0; i < warmup && i < n; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("%s: warmup index %d should be NaN, got %v", name, i, out[i])
		}
	}
}

func lastFinite(out []float64) (float64, bool) {
	v := out[len(out)-1]
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return v, false
	}
	return v, true
}

func TestTRIX(t *testing.T) {
	data := testOHLCV(120)
	out, err := TRIX(data, map[string]interface{}{"timeperiod": 15})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "trix", out, 120, 15)
	if _, ok := lastFinite(out); !ok {
		t.Fatalf("trix last value not finite: %v", out[len(out)-1])
	}
}

func TestPPO(t *testing.T) {
	data := testOHLCV(120)
	out, err := PPO(data, map[string]interface{}{"fast_period": 12, "slow_period": 26})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "ppo", out, 120, 25)
	if _, ok := lastFinite(out); !ok {
		t.Fatalf("ppo last value not finite: %v", out[len(out)-1])
	}
}

func TestUltOsc(t *testing.T) {
	data := testOHLCV(120)
	out, err := UltOsc(data, map[string]interface{}{"period1": 7, "period2": 14, "period3": 28})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 120 {
		t.Fatalf("ult_osc len=%d", len(out))
	}
	v, ok := lastFinite(out)
	if !ok {
		t.Fatalf("ult_osc last value not finite: %v", v)
	}
	if v < 0 || v > 100 {
		t.Fatalf("ult_osc last value %v out of [0,100]", v)
	}
}

func TestCMF(t *testing.T) {
	data := testOHLCV(60)
	out, err := CMF(data, map[string]interface{}{"timeperiod": 20})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "cmf", out, 60, 19)
	v, ok := lastFinite(out)
	if !ok {
		t.Fatalf("cmf last value not finite: %v", v)
	}
	// CMF is bounded to [-1, 1].
	if v < -1.0001 || v > 1.0001 {
		t.Fatalf("cmf last value %v out of [-1,1]", v)
	}
}

func TestChaikinOsc(t *testing.T) {
	data := testOHLCV(60)
	out, err := ChaikinOsc(data, map[string]interface{}{"fast": 3, "slow": 10})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "chaikin_osc", out, 60, 9)
	if _, ok := lastFinite(out); !ok {
		t.Fatalf("chaikin_osc last value not finite: %v", out[len(out)-1])
	}
}

func TestVortex(t *testing.T) {
	data := testOHLCV(60)
	plus, err := VortexPlus(data, map[string]interface{}{"timeperiod": 14})
	if err != nil {
		t.Fatal(err)
	}
	minus, err := VortexMinus(data, map[string]interface{}{"timeperiod": 14})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "vortex_plus", plus, 60, 14)
	assertLenAndWarmup(t, "vortex_minus", minus, 60, 14)
	for i := 14; i < 60; i++ {
		if !math.IsNaN(plus[i]) && plus[i] < 0 {
			t.Fatalf("vortex_plus[%d]=%v should be >= 0", i, plus[i])
		}
		if !math.IsNaN(minus[i]) && minus[i] < 0 {
			t.Fatalf("vortex_minus[%d]=%v should be >= 0", i, minus[i])
		}
	}
}

func TestChoppiness(t *testing.T) {
	data := testOHLCV(60)
	out, err := Choppiness(data, map[string]interface{}{"timeperiod": 14})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "choppiness", out, 60, 14)
	v, ok := lastFinite(out)
	if !ok {
		t.Fatalf("choppiness last value not finite: %v", v)
	}
	// Choppiness index is bounded to roughly [0, 100].
	if v < -0.5 || v > 100.5 {
		t.Fatalf("choppiness last value %v out of [0,100]", v)
	}
}

func TestFisher(t *testing.T) {
	data := testOHLCV(60)
	fish, err := Fisher(data, map[string]interface{}{"timeperiod": 9})
	if err != nil {
		t.Fatal(err)
	}
	assertLenAndWarmup(t, "fisher", fish, 60, 8)
	if _, ok := lastFinite(fish); !ok {
		t.Fatalf("fisher last value not finite: %v", fish[len(fish)-1])
	}
	trigger, err := Fisher(data, map[string]interface{}{"timeperiod": 9, "type": "trigger"})
	if err != nil {
		t.Fatal(err)
	}
	if len(trigger) != 60 {
		t.Fatalf("fisher trigger len=%d", len(trigger))
	}
	// trigger is fisher shifted forward by one bar.
	if !math.IsNaN(fish[len(fish)-2]) && trigger[len(trigger)-1] != fish[len(fish)-2] {
		t.Fatalf("fisher trigger[-1]=%v should equal fisher[-2]=%v",
			trigger[len(trigger)-1], fish[len(fish)-2])
	}
}

func TestConnorsRSI(t *testing.T) {
	data := testOHLCV(150)
	out, err := ConnorsRSI(data, map[string]interface{}{"rsi_period": 3, "streak_period": 2, "rank_period": 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 150 {
		t.Fatalf("connors_rsi len=%d", len(out))
	}
	// Everything before rank_period+1 must be NaN.
	for i := 0; i < 101; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("connors_rsi warmup index %d should be NaN, got %v", i, out[i])
		}
	}
	v, ok := lastFinite(out)
	if !ok {
		t.Fatalf("connors_rsi last value not finite: %v", v)
	}
	if v < 0 || v > 100 {
		t.Fatalf("connors_rsi last value %v out of [0,100]", v)
	}
}
