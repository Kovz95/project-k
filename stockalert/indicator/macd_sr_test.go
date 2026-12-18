package indicator

import (
	"math"
	"testing"

	"github.com/markcheno/go-talib"
)

// macdSRWave is a 10-bar zigzag modulated by a slow swing, so later troughs
// undercut earlier ones (supports break) and later peaks overrun earlier ones
// (resistances break).
func macdSRWave(n int) *OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)
	for i := 0; i < n; i++ {
		mid := 100.0 + 10.0*math.Sin(float64(i)*math.Pi/5.0) + 8.0*math.Sin(float64(i)*math.Pi/37.0)
		open[i] = mid
		high[i] = mid + 1.0
		low[i] = mid - 1.0
		close[i] = mid
		volume[i] = 1_000_000
	}
	return &OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

func macdSRTestParams() map[string]interface{} {
	// Short periods so the 10-bar zigzag produces several crosses in 120 bars.
	return map[string]interface{}{"fast": 3, "slow": 6, "signal": 3, "lookback": 3, "max_levels": 100}
}

func TestMaSMASeededMatchesTalib(t *testing.T) {
	data := zigzagOHLCV(80)
	for _, period := range []int{3, 9, 26} {
		gotSMA := maSMASeeded(data.Close, period, true)
		wantSMA := talib.Sma(data.Close, period)
		gotEMA := maSMASeeded(data.Close, period, false)
		wantEMA := talib.Ema(data.Close, period)
		for i := 0; i < period-1; i++ {
			if !math.IsNaN(gotSMA[i]) || !math.IsNaN(gotEMA[i]) {
				t.Fatalf("period %d: warmup index %d should be NaN", period, i)
			}
		}
		for i := period - 1; i < len(data.Close); i++ {
			if math.Abs(gotSMA[i]-wantSMA[i]) > 1e-9 {
				t.Fatalf("SMA(%d)[%d] = %v, talib %v", period, i, gotSMA[i], wantSMA[i])
			}
			if math.Abs(gotEMA[i]-wantEMA[i]) > 1e-9 {
				t.Fatalf("EMA(%d)[%d] = %v, talib %v", period, i, gotEMA[i], wantEMA[i])
			}
		}
	}
}

func TestMaSMASeededSkipsLeadingNaN(t *testing.T) {
	src := []float64{math.NaN(), math.NaN(), 1, 2, 3, 4, 5}
	out := maSMASeeded(src, 3, true)
	for i := 0; i < 4; i++ {
		if !math.IsNaN(out[i]) {
			t.Fatalf("out[%d] = %v, want NaN", i, out[i])
		}
	}
	if out[4] != 2 || out[5] != 3 || out[6] != 4 {
		t.Fatalf("unexpected SMA tail %v", out[4:])
	}
}

// With EMA on both lines and default periods the MACD lines must converge on
// talib.Macd (which the existing macd_line / macd_signal indicators use), so
// macd_sr crosses line up with the user's other MACD alerts. The two differ
// only in warmup: Pine (and this port) seed the fast EMA from bar 0, TA-Lib
// seeds it alongside the slow EMA; the gap decays geometrically.
func TestMACDSRLinesMatchTalibMACD(t *testing.T) {
	data := zigzagOHLCV(300)
	p := mustMACDSRParams(map[string]interface{}{})
	line, sig := macdSRLines(data.Close, p)
	wantLine, wantSig, _ := talib.Macd(data.Close, 12, 26, 9)
	for i := 150; i < data.Len(); i++ {
		if math.Abs(line[i]-wantLine[i]) > 1e-6 || math.Abs(sig[i]-wantSig[i]) > 1e-6 {
			t.Fatalf("bar %d: line %v/%v signal %v/%v", i, line[i], wantLine[i], sig[i], wantSig[i])
		}
	}
}

func TestMACDSRLevelBookInvariants(t *testing.T) {
	data := macdSRWave(160)
	r := computeMACDSR(data, mustMACDSRParams(macdSRTestParams()))
	n := data.Len()

	hi := RollingMax(data.High, 3)
	lo := RollingMin(data.Low, 3)

	newSup, newRes, brokeDown, brokeUp := 0, 0, 0, 0
	for i := 0; i < n; i++ {
		for name, s := range map[string][]float64{
			"newSupport": r.newSupport, "newResistance": r.newResistance,
			"breakDown": r.breakDown, "breakUp": r.breakUp,
		} {
			if s[i] != 0 && s[i] != 1 {
				t.Fatalf("%s[%d] = %v, want 0 or 1", name, i, s[i])
			}
		}

		// A freshly stamped level is always the nearest one (older live
		// levels of the same side cannot sit on the far side of it).
		if r.newSupport[i] == 1 {
			newSup++
			if r.support[i] != lo[i] {
				t.Fatalf("bar %d: new support %v != rolling low %v", i, r.support[i], lo[i])
			}
		}
		if r.newResistance[i] == 1 {
			newRes++
			if r.resistance[i] != hi[i] {
				t.Fatalf("bar %d: new resistance %v != rolling high %v", i, r.resistance[i], hi[i])
			}
		}

		// Live levels are never on the wrong side of the bar that kept them.
		if !math.IsNaN(r.support[i]) && r.support[i] > data.Low[i] {
			t.Fatalf("bar %d: support %v above low %v", i, r.support[i], data.Low[i])
		}
		if !math.IsNaN(r.resistance[i]) && r.resistance[i] < data.High[i] {
			t.Fatalf("bar %d: resistance %v below high %v", i, r.resistance[i], data.High[i])
		}

		// Counts agree with the price series being present.
		if (r.supportCount[i] > 0) != !math.IsNaN(r.support[i]) {
			t.Fatalf("bar %d: supportCount %v vs support %v", i, r.supportCount[i], r.support[i])
		}
		if (r.resistCount[i] > 0) != !math.IsNaN(r.resistance[i]) {
			t.Fatalf("bar %d: resistCount %v vs resistance %v", i, r.resistCount[i], r.resistance[i])
		}

		// Distances are non-negative % of close.
		if !math.IsNaN(r.supportDist[i]) && r.supportDist[i] < 0 {
			t.Fatalf("bar %d: negative support distance %v", i, r.supportDist[i])
		}
		if !math.IsNaN(r.resistanceDist[i]) && r.resistanceDist[i] < 0 {
			t.Fatalf("bar %d: negative resistance distance %v", i, r.resistanceDist[i])
		}

		// Breaks fire exactly when price trades through the previous bar's nearest level.
		if i > 0 {
			if !math.IsNaN(r.support[i-1]) && data.Low[i] < r.support[i-1] && r.breakDown[i] != 1 {
				t.Fatalf("bar %d: low %v broke support %v but no breakDown pulse", i, data.Low[i], r.support[i-1])
			}
			if !math.IsNaN(r.resistance[i-1]) && data.High[i] > r.resistance[i-1] && r.breakUp[i] != 1 {
				t.Fatalf("bar %d: high %v broke resistance %v but no breakUp pulse", i, data.High[i], r.resistance[i-1])
			}
		}
		brokeDown += int(r.breakDown[i])
		brokeUp += int(r.breakUp[i])
	}

	if newSup == 0 || newRes == 0 {
		t.Fatalf("zigzag produced no crosses: newSup=%d newRes=%d", newSup, newRes)
	}
	if brokeDown == 0 || brokeUp == 0 {
		t.Fatalf("zigzag never broke a level: down=%d up=%d", brokeDown, brokeUp)
	}
}

func TestMACDSRMaxLevelsCap(t *testing.T) {
	data := zigzagOHLCV(120)
	params := macdSRTestParams()
	params["max_levels"] = 1
	r := computeMACDSR(data, mustMACDSRParams(params))
	for i := range r.supportCount {
		if r.supportCount[i]+r.resistCount[i] > 1 {
			t.Fatalf("bar %d: %v live levels with max_levels=1", i, r.supportCount[i]+r.resistCount[i])
		}
	}
}

func TestMACDSRMATypeIsHonoured(t *testing.T) {
	data := zigzagOHLCV(120)
	emaLine, emaSig := macdSRLines(data.Close, mustMACDSRParams(macdSRTestParams()))
	smaParams := macdSRTestParams()
	smaParams["ma_type"] = "SMA"
	smaParams["signal_ma_type"] = "sma"
	p := mustMACDSRParams(smaParams)
	if !p.oscSMA || !p.sigSMA {
		t.Fatalf("ma_type params not parsed: %+v", p)
	}
	smaLine, smaSig := macdSRLines(data.Close, p)
	wantSMALine := make([]float64, data.Len())
	fast := talib.Sma(data.Close, 3)
	slow := talib.Sma(data.Close, 6)
	for i := range wantSMALine {
		wantSMALine[i] = fast[i] - slow[i]
	}
	lineDiffers, sigDiffers := false, false
	for i := 10; i < data.Len(); i++ {
		if math.Abs(smaLine[i]-wantSMALine[i]) > 1e-9 {
			t.Fatalf("bar %d: SMA MACD line %v, want %v", i, smaLine[i], wantSMALine[i])
		}
		if math.Abs(smaLine[i]-emaLine[i]) > 1e-9 {
			lineDiffers = true
		}
		if math.Abs(smaSig[i]-emaSig[i]) > 1e-9 {
			sigDiffers = true
		}
	}
	if !lineDiffers || !sigDiffers {
		t.Fatal("SMA and EMA variants produced identical lines; ma_type is being ignored")
	}
}

func TestMACDSRRegisteredAndShaped(t *testing.T) {
	data := zigzagOHLCV(120)
	reg := NewDefaultRegistry()
	for _, name := range []string{
		"macd_sr_support", "macd_sr_resistance", "macd_sr_support_dist", "macd_sr_resistance_dist",
		"macd_sr_break_down", "macd_sr_break_up", "macd_sr_new_support", "macd_sr_new_resistance",
		"macd_sr_new_level", "macd_sr_support_count", "macd_sr_resistance_count",
		"macd_sr_line", "macd_sr_signal",
	} {
		fn, ok := reg.Get(name)
		if !ok {
			t.Fatalf("%s not registered", name)
		}
		out, err := fn(data, macdSRTestParams())
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(out) != data.Len() {
			t.Fatalf("%s: len %d != %d", name, len(out), data.Len())
		}
	}
}

// TestMACDSRNewLevelIsUnionOfCrosses checks the either-direction pulse is
// exactly new_support OR new_resistance, bar for bar, and fires at least once.
func TestMACDSRNewLevelIsUnionOfCrosses(t *testing.T) {
	data := macdSRWave(300)
	r := computeMACDSR(data, mustMACDSRParams(macdSRTestParams()))
	fired := 0
	for i := range r.newLevel {
		want := 0.0
		if r.newSupport[i] == 1 || r.newResistance[i] == 1 {
			want = 1
		}
		if r.newLevel[i] != want {
			t.Fatalf("bar %d: new_level=%v, new_support=%v new_resistance=%v", i, r.newLevel[i], r.newSupport[i], r.newResistance[i])
		}
		if want == 1 {
			fired++
		}
	}
	if fired == 0 {
		t.Fatal("new_level never fired on the test wave")
	}
}

// mustMACDSRParams is parseMACDSRParams for settings a test knows are good.
func mustMACDSRParams(params map[string]interface{}) macdSRParams {
	p, err := parseMACDSRParams(params)
	if err != nil {
		panic(err)
	}
	return p
}
