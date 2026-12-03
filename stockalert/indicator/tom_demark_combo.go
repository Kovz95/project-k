// Package indicator: TD Combo (Tom DeMark) — a stricter countdown variant.
//
// Unlike the standard TD Countdown (which only needs close <= low[2] and defers
// its 13th bar on a close-of-bar-8 rule), TD Combo requires each countdown bar
// to satisfy THREE conditions simultaneously, so counts advance only on clean
// momentum bars:
//
//   Buy Combo bar:  close <= low[2]  AND  low < low[1]  AND  close < close[1]
//   Sell Combo bar: close >= high[2] AND  high > high[1] AND close > close[1]
//
// Like TD Countdown it arms at setup completion, is cancelled by a completed
// opposite setup, and recycles on a new same-side setup. 13 is emitted once
// (then cleared) so a "== 13" alert is one-shot.
package indicator

// tdCombo computes the signed TD Combo countdown (+1..+13 buy, -1..-13 sell).
func tdCombo(data *OHLCV) []float64 {
	c, h, l := data.Close, data.High, data.Low
	n := len(c)
	_, _, _, _, buyDone, sellDone := tdSetupState(data)
	out := make([]float64, n)

	buyCd, sellCd := 0, 0
	buyArmed, sellArmed := false, false

	for t := 0; t < n; t++ {
		if buyDone[t] {
			buyArmed, buyCd = true, 0
			sellArmed, sellCd = false, 0
		}
		if sellDone[t] {
			sellArmed, sellCd = true, 0
			buyArmed, buyCd = false, 0
		}

		if buyArmed && buyCd < 13 && t >= 2 {
			if c[t] <= l[t-2] && l[t] < l[t-1] && c[t] < c[t-1] {
				buyCd++
			}
		}
		if sellArmed && sellCd < 13 && t >= 2 {
			if c[t] >= h[t-2] && h[t] > h[t-1] && c[t] > c[t-1] {
				sellCd++
			}
		}

		switch {
		case buyCd > 0:
			out[t] = float64(buyCd)
		case sellCd > 0:
			out[t] = float64(-sellCd)
		}

		if buyCd == 13 {
			buyArmed, buyCd = false, 0
		}
		if sellCd == 13 {
			sellArmed, sellCd = false, 0
		}
	}
	return out
}

// TDCombo returns the signed TD Combo countdown.
func TDCombo(data *OHLCV, _ map[string]interface{}) ([]float64, error) {
	return tdCombo(data), nil
}
