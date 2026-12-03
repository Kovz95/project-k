// Package indicator: TD Sequential + TDST (Tom DeMark).
//
// Classic DeMark definitions:
//
//   TD Buy Setup:  a "bearish price flip" (close < close[4], preceded by a bar
//     with close >= close[4]) followed by 9 consecutive closes each < close[4].
//   TD Sell Setup: mirror — a "bullish price flip" then 9 consecutive closes
//     each > close[4].
//   Perfection (buy): min(low[9], low[8]) <= min(low[7], low[6]) of the setup
//     bars, checked at completion. Sell mirrors on highs.
//   TDST: after a completed buy setup, resistance = highest high of the 9 setup
//     bars; after a sell setup, support = lowest low. The level carries forward
//     until the next completed setup replaces it.
//   TD Countdown (buy): begins at buy-setup completion; count bars where
//     close <= low[2] (standard) or low <= low[2] (aggressive), up to 13. The
//     standard 13th bar also requires low <= the close of countdown bar 8
//     (deferred otherwise). A completed opposite setup cancels the countdown; a
//     new same-direction setup recycles (restarts) it.
//
// Outputs are signed: positive = buy side, negative = sell side, 0 = inactive.
// td_countdown reports 13 only on the completion bar (then clears) so a
// "== 13" alert is one-shot. Deferred perfection and TDST-based countdown
// cancellation are intentionally not modeled in this version.
package indicator

import "math"

// tdSetupState computes the signed setup count, signed perfection flag, and the
// carried TDST support/resistance levels, plus per-bar buy/sell completion flags
// (consumed by the countdown).
func tdSetupState(data *OHLCV) (setup, perf, tdstRes, tdstSup []float64, buyDone, sellDone []bool) {
	c, h, l := data.Close, data.High, data.Low
	n := len(c)
	setup = make([]float64, n)
	perf = make([]float64, n)
	tdstRes = make([]float64, n)
	tdstSup = make([]float64, n)
	buyDone = make([]bool, n)
	sellDone = make([]bool, n)

	buyCount, sellCount := 0, 0
	curRes, curSup := math.NaN(), math.NaN()

	for t := 0; t < n; t++ {
		downClose := t >= 4 && c[t] < c[t-4]
		upClose := t >= 4 && c[t] > c[t-4]
		flipBuy := downClose && t >= 5 && c[t-1] >= c[t-5]
		flipSell := upClose && t >= 5 && c[t-1] <= c[t-5]

		// Buy setup run.
		if flipBuy {
			buyCount = 1
		} else if downClose && buyCount >= 1 && buyCount < 9 {
			buyCount++
		} else {
			buyCount = 0
		}
		// Sell setup run.
		if flipSell {
			sellCount = 1
		} else if upClose && sellCount >= 1 && sellCount < 9 {
			sellCount++
		} else {
			sellCount = 0
		}

		switch {
		case buyCount > 0:
			setup[t] = float64(buyCount)
		case sellCount > 0:
			setup[t] = float64(-sellCount)
		}

		if buyCount == 9 {
			buyDone[t] = true
			if t >= 3 && math.Min(l[t], l[t-1]) <= math.Min(l[t-2], l[t-3]) {
				perf[t] = 1
			}
			hi := h[t]
			for k := t - 8; k < t; k++ {
				if k >= 0 && h[k] > hi {
					hi = h[k]
				}
			}
			curRes = hi
		}
		if sellCount == 9 {
			sellDone[t] = true
			if t >= 3 && math.Max(h[t], h[t-1]) >= math.Max(h[t-2], h[t-3]) {
				perf[t] = -1
			}
			lo := l[t]
			for k := t - 8; k < t; k++ {
				if k >= 0 && l[k] < lo {
					lo = l[k]
				}
			}
			curSup = lo
		}
		tdstRes[t] = curRes
		tdstSup[t] = curSup
	}
	return
}

// tdCountdown computes the signed TD Countdown series. aggressive selects the
// aggressive variant (low<=low[2], no bar-8 deferral) instead of standard.
func tdCountdown(data *OHLCV, aggressive bool) []float64 {
	c, h, l := data.Close, data.High, data.Low
	n := len(c)
	_, _, _, _, buyDone, sellDone := tdSetupState(data)
	out := make([]float64, n)

	buyCd, sellCd := 0, 0
	buyArmed, sellArmed := false, false
	buyCd8, sellCd8 := math.NaN(), math.NaN()

	for t := 0; t < n; t++ {
		// A completed setup arms/recycles its side and cancels the opposite.
		if buyDone[t] {
			buyArmed, buyCd, buyCd8 = true, 0, math.NaN()
			sellArmed, sellCd = false, 0
		}
		if sellDone[t] {
			sellArmed, sellCd, sellCd8 = true, 0, math.NaN()
			buyArmed, buyCd = false, 0
		}

		if buyArmed && buyCd < 13 && t >= 2 {
			qualifies := c[t] <= l[t-2]
			if aggressive {
				qualifies = l[t] <= l[t-2]
			}
			if qualifies {
				if !aggressive && buyCd == 12 {
					if !math.IsNaN(buyCd8) && l[t] <= buyCd8 {
						buyCd = 13
					}
				} else {
					buyCd++
					if buyCd == 8 {
						buyCd8 = c[t]
					}
				}
			}
		}
		if sellArmed && sellCd < 13 && t >= 2 {
			qualifies := c[t] >= h[t-2]
			if aggressive {
				qualifies = h[t] >= h[t-2]
			}
			if qualifies {
				if !aggressive && sellCd == 12 {
					if !math.IsNaN(sellCd8) && h[t] >= sellCd8 {
						sellCd = 13
					}
				} else {
					sellCd++
					if sellCd == 8 {
						sellCd8 = c[t]
					}
				}
			}
		}

		switch {
		case buyCd > 0:
			out[t] = float64(buyCd)
		case sellCd > 0:
			out[t] = float64(-sellCd)
		}

		// 13 is emitted once; clear + disarm so a "== 13" alert is one-shot.
		if buyCd == 13 {
			buyArmed, buyCd = false, 0
		}
		if sellCd == 13 {
			sellArmed, sellCd = false, 0
		}
	}
	return out
}

// TDSetup returns the signed TD Setup count (+1..+9 buy, -1..-9 sell, 0 idle).
func TDSetup(data *OHLCV, _ map[string]interface{}) ([]float64, error) {
	setup, _, _, _, _, _ := tdSetupState(data)
	return setup, nil
}

// TDPerfection returns +1 on a perfected buy-setup completion bar, -1 on a
// perfected sell-setup completion bar, 0 otherwise.
func TDPerfection(data *OHLCV, _ map[string]interface{}) ([]float64, error) {
	_, perf, _, _, _, _ := tdSetupState(data)
	return perf, nil
}

// TDSTResistance returns the carried TDST resistance level (NaN before the first
// completed buy setup).
func TDSTResistance(data *OHLCV, _ map[string]interface{}) ([]float64, error) {
	_, _, res, _, _, _ := tdSetupState(data)
	return res, nil
}

// TDSTSupport returns the carried TDST support level (NaN before the first
// completed sell setup).
func TDSTSupport(data *OHLCV, _ map[string]interface{}) ([]float64, error) {
	_, _, _, sup, _, _ := tdSetupState(data)
	return sup, nil
}

// TDCountdown returns the signed TD Countdown. Param: flavor ("standard" |
// "aggressive"), default "standard".
func TDCountdown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	aggressive := paramString(params, "flavor", "standard") == "aggressive"
	return tdCountdown(data, aggressive), nil
}
