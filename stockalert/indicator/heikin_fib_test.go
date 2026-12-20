package indicator

import (
	"math"
	"testing"
)

// The numbers themselves are held to Charts' code by the parity fixture (expr/testdata/indicator_parity.json). These
// hold what its bars never have: a missing value.

// without returns d with bar k taken out.
func without(d *OHLCV, k int) *OHLCV {
	cut := func(v []float64) []float64 { return append(append([]float64{}, v[:k]...), v[k+1:]...) }
	return &OHLCV{Open: cut(d.Open), High: cut(d.High), Low: cut(d.Low), Close: cut(d.Close), Volume: cut(d.Volume)}
}

// Charts builds its Heikin-Ashi candles from the close line's points: a bar without a close is left out, the next
// candle opens on the close before it, and a run of one colour goes on past it.
func TestHeikinAshiLeavesOutAMissingClose(t *testing.T) {
	const k = 300
	full := walkOHLCV(600, 7)
	holed := walkOHLCV(600, 7)
	holed.Close[k] = math.NaN()
	cut := without(full, k)
	for _, params := range []map[string]interface{}{{}, {"smooth": "ema", "period": 10.0}, {"smooth": "sma", "period": 5.0}} {
		for name, fn := range map[string]func(*OHLCV, map[string]interface{}) ([]float64, error){"ha_color": HAColor, "ha_flip": HAFlip, "ha_streak": HAStreak} {
			got, err := fn(holed, params)
			if err != nil {
				t.Fatal(err)
			}
			want, err := fn(cut, params)
			if err != nil {
				t.Fatal(err)
			}
			if !math.IsNaN(got[k]) {
				t.Errorf("%s %v: the bar without a close reads %v", name, params, got[k])
			}
			sameSeries(t, name, append(append([]float64{}, got[:k]...), got[k+1:]...), want)
		}
	}
}

// A missing high or low is skipped wherever it sits in the swing's window: on the window's first bar it once blanked
// the swing (Charts' computeFibSwing started from that bar).
func TestFibSwingSkipsAMissingValue(t *testing.T) {
	const lookback, k = 50, 200
	holed := walkOHLCV(400, 11)
	holed.High[k], holed.Low[k] = math.NaN(), math.NaN()
	cut := without(walkOHLCV(400, 11), k)
	for name, fn := range map[string]func(*OHLCV, map[string]interface{}) ([]float64, error){"fib_direction": FibDirection, "fib_depth": FibDepth, "fib_nearest": FibNearest} {
		got, err := fn(holed, map[string]interface{}{"lookback": float64(lookback)})
		if err != nil {
			t.Fatal(err)
		}
		// The window ending at t holds bar k first: without it, it is the cut series' window of lookback-1 ending at t-1.
		short, err := fn(cut, map[string]interface{}{"lookback": float64(lookback - 1)})
		if err != nil {
			t.Fatal(err)
		}
		at := k + lookback - 1
		if math.IsNaN(got[at]) || got[at] != short[at-1] {
			t.Errorf("%s: a missing value first in the window reads %v, without the bar %v", name, got[at], short[at-1])
		}
		// Anywhere else in the window it is as if the bar weren't there.
		at = k + 10
		want, _ := fn(cut, map[string]interface{}{"lookback": float64(lookback - 1)})
		if got[at] != want[at-1] {
			t.Errorf("%s: a missing value inside the window reads %v, without the bar %v", name, got[at], want[at-1])
		}
	}
}
