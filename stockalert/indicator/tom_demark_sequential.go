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
//
// Charts' TD Sequential and TDST draw other versions by default, and each side
// offers the other's as a setting (reit-viz/docs/indicator-gaps-plan.md §3.1):
// td_countdown(deferral='off') counts 13 on the next qualifying bar, as Charts'
// countdown does unless its 13th bar "Needs bar 8"; tdst_*(hl='true_range') takes
// each setup bar's true high or low (the prior close counts), Charts' default.
package indicator

import (
	"fmt"
	"math"
)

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
// aggressive variant (low<=low[2], no bar-8 deferral) instead of standard; bar8
// holds the standard count at 12 until the bar-8 rule is met.
func tdCountdown(data *OHLCV, aggressive, bar8 bool) []float64 {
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
				if !aggressive && bar8 && buyCd == 12 {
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
				if !aggressive && bar8 && sellCd == 12 {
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
// Param: hl ('bar' | 'true_range'), default 'bar'.
func TDSTResistance(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	res, _, err := tdstLevels(data, params)
	return res, err
}

// TDSTSupport returns the carried TDST support level (NaN before the first
// completed sell setup). Param: hl ('bar' | 'true_range'), default 'bar'.
func TDSTSupport(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, sup, err := tdstLevels(data, params)
	return sup, err
}

// tdstLevels returns the carried TDST levels. hl='bar' (the default) takes each
// setup bar's own high (resistance, after a buy setup) or low (support, after a
// sell setup); hl='true_range' its true high or low, where the prior close
// counts, as Charts' TDST draws by default.
func tdstLevels(data *OHLCV, params map[string]interface{}) (res, sup []float64, err error) {
	hl, err := paramChoice(params, "hl", "bar", "bar", "true_range")
	if err != nil {
		return nil, nil, fmt.Errorf("tdst: %w", err)
	}
	if hl == "bar" {
		_, _, res, sup, _, _ = tdSetupState(data)
		return res, sup, nil
	}
	c, h, l := data.Close, data.High, data.Low
	_, _, _, _, buyDone, sellDone := tdSetupState(data)
	n := len(c)
	res, sup = make([]float64, n), make([]float64, n)
	curRes, curSup := math.NaN(), math.NaN()
	for t := 0; t < n; t++ {
		if buyDone[t] {
			curRes = math.Inf(-1)
			for k := max(t-8, 0); k <= t; k++ {
				v := h[k]
				if k > 0 {
					v = math.Max(v, c[k-1])
				}
				curRes = math.Max(curRes, v)
			}
		}
		if sellDone[t] {
			curSup = math.Inf(1)
			for k := max(t-8, 0); k <= t; k++ {
				v := l[k]
				if k > 0 {
					v = math.Min(v, c[k-1])
				}
				curSup = math.Min(curSup, v)
			}
		}
		res[t], sup[t] = curRes, curSup
	}
	return res, sup, nil
}

// TDCountdown returns the signed TD Countdown. Params: flavor ("standard" |
// "aggressive"), default "standard"; deferral ('bar8' | 'off'), default
// 'bar8': 'off' counts the standard 13 on the next qualifying bar.
func TDCountdown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	aggressive := paramString(params, "flavor", "standard") == "aggressive"
	deferral, err := paramChoice(params, "deferral", "bar8", "bar8", "off")
	if err != nil {
		return nil, fmt.Errorf("td_countdown: %w", err)
	}
	return tdCountdown(data, aggressive, deferral == "bar8"), nil
}
