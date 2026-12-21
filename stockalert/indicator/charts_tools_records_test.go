package indicator

import (
	"math"
	"math/rand"
	"testing"
)

// The record functions Charts' own tools draw from (one-indicator-library step 8 part 2). Their numbers are held to
// the door's stored ones by reit-viz's engine-charts and engine-research tests; these hold what those can't show.

// own_deciles is the rank it says: among every value seen so far, ties counted half, a missing value skipped.
func TestOwnDecilesIsTheRankItSays(t *testing.T) {
	rng := rand.New(rand.NewSource(11))
	const n, minHistory = 700, 25
	c := make([]float64, n)
	for i := range c {
		if i%37 == 5 {
			c[i] = math.NaN()
		} else {
			c[i] = float64(rng.Intn(40)) // many ties
		}
	}
	rows, width, err := Records("own_deciles", &OHLCV{Open: c, High: c, Low: c, Close: c, Volume: make([]float64, n)}, map[string]interface{}{"min_history": float64(minHistory)}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if width != 1 || len(rows) != n {
		t.Fatalf("width %d, %d rows", width, len(rows))
	}
	var seen []float64
	for i, x := range c {
		got := rows[i]
		if math.IsNaN(x) {
			if !math.IsNaN(got) {
				t.Fatalf("bar %d has no value but reads %v", i, got)
			}
			continue
		}
		seen = append(seen, x)
		if len(seen) < minHistory {
			if !math.IsNaN(got) {
				t.Fatalf("bar %d reads %v before %d values", i, got, minHistory)
			}
			continue
		}
		below, same := 0, 0
		for _, y := range seen {
			if y < x {
				below++
			} else if y == x {
				same++
			}
		}
		want := math.Max(0, math.Min(9, math.Floor((float64(below)+float64(same)/2)/float64(len(seen))*10)))
		if got != want {
			t.Fatalf("bar %d: decile %v, want %v", i, got, want)
		}
	}
}

// kalman_trend_lines is the four kalman_trend functions, bit for bit.
func TestKalmanTrendLinesAreTheFourFunctions(t *testing.T) {
	data := walkOHLCV(900, 3)
	data.Close[200] = math.NaN()
	data.Close[201] = 0
	for _, params := range []map[string]interface{}{{}, {"window": 20.0, "band": 1.5}, {"window": 200.0, "band": 3.0}} {
		rows, width, err := Records("kalman_trend_lines", data, params, nil)
		if err != nil {
			t.Fatal(err)
		}
		for k, fn := range []func(*OHLCV, map[string]interface{}) ([]float64, error){KalmanTrend, KalmanTrendUpper, KalmanTrendLower, KalmanTrendSlope} {
			want, err := fn(data, params)
			if err != nil {
				t.Fatal(err)
			}
			read := 0
			for i, w := range want {
				got := rows[i*width+k]
				if math.IsNaN(w) != math.IsNaN(got) || (!math.IsNaN(w) && got != w) {
					t.Fatalf("%v line %d bar %d: %v, the function %v", params, k, i, got, w)
				}
				if !math.IsNaN(w) {
					read++
				}
			}
			if read < 800 {
				t.Fatalf("%v line %d: only %d readings", params, k, read)
			}
		}
	}
}

// ha_candles' colours are ha_color's, and each candle holds its open and close.
func TestHACandlesAreHAColorsCandles(t *testing.T) {
	data := walkOHLCV(800, 5)
	data.Close[400] = math.NaN()
	for _, params := range []map[string]interface{}{{}, {"smooth": "ema", "period": 10.0}, {"smooth": "sma", "period": 5.0}, {"smooth": "wma", "period": 7.0}} {
		rows, width, err := Records("ha_candles", data, params, nil)
		if err != nil {
			t.Fatal(err)
		}
		colors, err := HAColor(data, params)
		if err != nil {
			t.Fatal(err)
		}
		candles := 0
		for i := range colors {
			o, h, l, c := rows[i*width], rows[i*width+1], rows[i*width+2], rows[i*width+3]
			if math.IsNaN(o) {
				if !math.IsNaN(colors[i]) {
					t.Fatalf("%v bar %d: no candle but colour %v", params, i, colors[i])
				}
				continue
			}
			candles++
			want := -1.0
			if c >= o {
				want = 1
			}
			if colors[i] != want {
				t.Fatalf("%v bar %d: candle colour %v, ha_color %v", params, i, want, colors[i])
			}
			if h < math.Max(o, c) || l > math.Min(o, c) {
				t.Fatalf("%v bar %d: high %v and low %v don't hold open %v and close %v", params, i, h, l, o, c)
			}
		}
		if candles < 700 {
			t.Fatalf("%v: only %d candles", params, candles)
		}
	}
}
