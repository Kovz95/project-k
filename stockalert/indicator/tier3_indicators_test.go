package indicator

import (
	"math"
	"testing"
)

// finiteLast asserts the last element of a series is a finite number.
func finiteLast(t *testing.T, name string, s []float64) {
	t.Helper()
	if len(s) == 0 {
		t.Fatalf("%s: empty series", name)
	}
	v := s[len(s)-1]
	if math.IsNaN(v) || math.IsInf(v, 0) {
		t.Errorf("%s: last value not finite: %v", name, v)
	}
}

func TestTier3Finite(t *testing.T) {
	data := testOHLCV(300)

	cop, _ := Coppock(data, map[string]interface{}{})
	finiteLast(t, "coppock", cop)

	bull, _ := ElderBull(data, map[string]interface{}{})
	bear, _ := ElderBear(data, map[string]interface{}{})
	finiteLast(t, "elder_bull", bull)
	finiteLast(t, "elder_bear", bear)

	kvo, _ := Klinger(data, map[string]interface{}{})
	sig, _ := KlingerSignal(data, map[string]interface{}{})
	finiteLast(t, "klinger", kvo)
	finiteLast(t, "klinger_signal", sig)

	hv, _ := HistVol(data, map[string]interface{}{"timeperiod": 20})
	finiteLast(t, "hist_vol", hv)
	if hv[len(hv)-1] < 0 {
		t.Errorf("hist_vol negative: %v", hv[len(hv)-1])
	}

	mom, _ := SqueezeMomentum(data, map[string]interface{}{})
	finiteLast(t, "squeeze_momentum", mom)

	// Squeeze state functions return 0/1 (finite) at the end, never NaN once warm.
	on, _ := SqueezeOn(data, map[string]interface{}{})
	off, _ := SqueezeOff(data, map[string]interface{}{})
	finiteLast(t, "squeeze_on", on)
	finiteLast(t, "squeeze_off", off)
	last := len(on) - 1
	if on[last] != 0 && on[last] != 1 {
		t.Errorf("squeeze_on not boolean: %v", on[last])
	}
	if off[last] != 0 && off[last] != 1 {
		t.Errorf("squeeze_off not boolean: %v", off[last])
	}
}

// TestElderRaySign: on a steady uptrend, High-EMA (bull power) is positive.
func TestElderBullPositiveInUptrend(t *testing.T) {
	data := testOHLCV(100)
	bull, _ := ElderBull(data, map[string]interface{}{"period": 13})
	if bull[len(bull)-1] <= 0 {
		t.Errorf("expected positive bull power in uptrend, got %v", bull[len(bull)-1])
	}
}
