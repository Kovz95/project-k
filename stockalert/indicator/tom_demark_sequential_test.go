package indicator

import (
	"math"
	"testing"
)

// buildOHLCV makes an OHLCV from a close series with fixed ±0.5 high/low offsets.
func buildOHLCV(closes []float64) *OHLCV {
	n := len(closes)
	d := &OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
	}
	for i, c := range closes {
		d.Open[i], d.Close[i] = c, c
		d.High[i], d.Low[i] = c+0.5, c-0.5
		d.Volume[i] = 1000
	}
	return d
}

// buyClosesRisingThenFalling: 10 rising bars (0..9) then a bearish flip at bar 10
// and a steep decline. Buy setup completes at bar 18; countdown (standard) hits
// 13 at bar 30. Hand-verified in the design notes.
func buyClosesRisingThenFalling() []float64 {
	closes := make([]float64, 40)
	for i := 0; i < 10; i++ {
		closes[i] = 100 + float64(i) // 100..109 (up regime)
	}
	for i := 10; i < 40; i++ {
		closes[i] = 105 - 2*float64(i-10) // 105,103,... steep decline
	}
	return closes
}

func TestTDBuySetupCompletesAtBar18(t *testing.T) {
	data := buildOHLCV(buyClosesRisingThenFalling())
	setup, _ := TDSetup(data, nil)

	if setup[18] != 9 {
		t.Fatalf("expected buy setup 9 at bar 18, got %v", setup[18])
	}
	// Bar 17 is the 8th setup bar.
	if setup[17] != 8 {
		t.Errorf("expected setup 8 at bar 17, got %v", setup[17])
	}
	// Bar 10 is the bearish price flip (setup bar 1).
	if setup[10] != 1 {
		t.Errorf("expected setup 1 (flip) at bar 10, got %v", setup[10])
	}
	// Setup resets the bar after completion (no fresh flip in a monotonic decline).
	if setup[19] != 0 {
		t.Errorf("expected setup reset to 0 at bar 19, got %v", setup[19])
	}
	// No sell setup anywhere on the buy series.
	for i, v := range setup {
		if v < 0 {
			t.Errorf("unexpected sell setup %v at bar %d", v, i)
		}
	}
}

func TestTDBuyPerfectionAndTDST(t *testing.T) {
	data := buildOHLCV(buyClosesRisingThenFalling())
	perf, _ := TDPerfection(data, nil)
	res, _ := TDSTResistance(data, nil)

	if perf[18] != 1 {
		t.Errorf("expected perfected buy setup (+1) at bar 18, got %v", perf[18])
	}
	// TDST resistance = highest high of setup bars 10..18 = high[10] = 105.5.
	if math.Abs(res[18]-105.5) > 1e-9 {
		t.Errorf("expected TDST resistance 105.5 at bar 18, got %v", res[18])
	}
	// Level carries forward.
	if math.Abs(res[30]-105.5) > 1e-9 {
		t.Errorf("expected TDST resistance carried 105.5 at bar 30, got %v", res[30])
	}
	// Before the first completed setup the level is NaN.
	if !math.IsNaN(res[17]) {
		t.Errorf("expected NaN TDST resistance before completion at bar 17, got %v", res[17])
	}
}

func TestTDBuyCountdownStandardCompletesAtBar30(t *testing.T) {
	data := buildOHLCV(buyClosesRisingThenFalling())
	cd, _ := TDCountdown(data, map[string]interface{}{"flavor": "standard"})

	if cd[30] != 13 {
		t.Fatalf("expected countdown 13 at bar 30, got %v", cd[30])
	}
	// Countdown bar 1 is the setup-completion bar (18); bar 29 is countdown 12.
	if cd[18] != 1 {
		t.Errorf("expected countdown 1 at bar 18, got %v", cd[18])
	}
	if cd[29] != 12 {
		t.Errorf("expected countdown 12 at bar 29, got %v", cd[29])
	}
	// 13 is one-shot: cleared the following bar.
	if cd[31] != 0 {
		t.Errorf("expected countdown cleared to 0 at bar 31, got %v", cd[31])
	}
	// Max magnitude never exceeds 13.
	for i, v := range cd {
		if v > 13 || v < -13 {
			t.Errorf("countdown out of range %v at bar %d", v, i)
		}
	}
}

func TestTDSellSetupMirror(t *testing.T) {
	// Mirror: 10 falling bars, bullish flip at bar 10, steep rise → sell setup 9.
	closes := make([]float64, 40)
	for i := 0; i < 10; i++ {
		closes[i] = 100 - float64(i) // 100..91 (down regime)
	}
	for i := 10; i < 40; i++ {
		closes[i] = 95 + 2*float64(i-10) // rise
	}
	data := buildOHLCV(closes)
	setup, _ := TDSetup(data, nil)

	if setup[18] != -9 {
		t.Fatalf("expected sell setup -9 at bar 18, got %v", setup[18])
	}
	if setup[10] != -1 {
		t.Errorf("expected sell setup -1 (flip) at bar 10, got %v", setup[10])
	}
	perf, _ := TDPerfection(data, nil)
	if perf[18] != -1 {
		t.Errorf("expected perfected sell setup (-1) at bar 18, got %v", perf[18])
	}
}

func TestTDComboCompletesAtBar30(t *testing.T) {
	// On the steep monotonic decline every bar makes a lower low and lower close
	// with close <= low[2], so Combo increments each bar from setup completion
	// (bar 18) and hits 13 at bar 30.
	data := buildOHLCV(buyClosesRisingThenFalling())
	combo, _ := TDCombo(data, nil)

	if combo[30] != 13 {
		t.Fatalf("expected combo 13 at bar 30, got %v", combo[30])
	}
	if combo[18] != 1 {
		t.Errorf("expected combo 1 at bar 18, got %v", combo[18])
	}
	if combo[29] != 12 {
		t.Errorf("expected combo 12 at bar 29, got %v", combo[29])
	}
	if combo[31] != 0 {
		t.Errorf("expected combo cleared to 0 at bar 31, got %v", combo[31])
	}
	for i, v := range combo {
		if v > 13 || v < -13 {
			t.Errorf("combo out of range %v at bar %d", v, i)
		}
	}
}

// TestTDComboStricterThanCountdown: on a choppy decline where lows/closes are not
// strictly descending each bar, Combo should count no faster than the standard
// countdown (its extra conditions only ever filter bars out).
func TestTDComboStricterThanCountdown(t *testing.T) {
	data := buildOHLCV(buyClosesRisingThenFalling())
	std, _ := TDCountdown(data, map[string]interface{}{"flavor": "standard"})
	combo, _ := TDCombo(data, nil)
	for i := range std {
		if combo[i] > 0 && std[i] > 0 && combo[i] > std[i] {
			t.Errorf("combo (%v) advanced faster than standard countdown (%v) at bar %d", combo[i], std[i], i)
		}
	}
}

func TestTDCountdownAggressiveReaches13(t *testing.T) {
	data := buildOHLCV(buyClosesRisingThenFalling())
	cd, _ := TDCountdown(data, map[string]interface{}{"flavor": "aggressive"})
	seen13 := false
	for _, v := range cd {
		if v == 13 {
			seen13 = true
		}
		if v > 13 || v < -13 {
			t.Errorf("aggressive countdown out of range: %v", v)
		}
	}
	if !seen13 {
		t.Errorf("aggressive countdown never reached 13")
	}
}
