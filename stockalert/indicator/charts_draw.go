package indicator

import (
	"fmt"
	"math"
)

// What Charts draws that the engine didn't give yet (reit-viz/docs/one-indicator-library-plan.md step 3 part 2): Aroon's
// two lines and the SAR's trend, which Charts colours its dots by. Each is Charts' own arithmetic, so its line is the one
// Charts drew before it read the engine.

// aroonLines are Aroon Up and Aroon Down as Charts draws them: over the bar and the period before it, how many bars ago
// the highest high and the lowest low were, as 100·(period − bars ago)/period. A tie goes to the more recent bar.
// TA-Lib writes the same reading as (100/period)·(period − bars ago), which can differ in the last bit, so aroon_osc
// (TA-Lib's, read by alerts) is left as it is. A window with no high (or no low) has no reading.
func aroonLines(data *OHLCV, params map[string]interface{}) (up, down []float64, err error) {
	period := paramInt(params, "timeperiod", 14)
	if period < 1 {
		return nil, nil, fmt.Errorf("aroon timeperiod must be >= 1, got %d", period)
	}
	n := data.Len()
	up, down = nanSliceF(n), nanSliceF(n)
	hi := latestExtremeIndex(data.High, period+1, true)
	lo := latestExtremeIndex(data.Low, period+1, false)
	p := float64(period)
	for i := period; i < n; i++ {
		if hi[i] >= 0 {
			up[i] = (100 * (p - float64(i-hi[i]))) / p
		}
		if lo[i] >= 0 {
			down[i] = (100 * (p - float64(i-lo[i]))) / p
		}
	}
	return up, down, nil
}

// latestExtremeIndex gives, for each bar, the index of the highest (isMax) or lowest value among the last w values, the
// most recent on a tie, NaN skipped; -1 where the window holds none. A queue of candidates, as slidingExtreme keeps.
func latestExtremeIndex(x []float64, w int, isMax bool) []int {
	out := make([]int, len(x))
	q := make([]int, 0, w)
	for i, v := range x {
		for len(q) > 0 && q[0] <= i-w {
			q = q[1:]
		}
		if !math.IsNaN(v) {
			// A newer value equal to an older one wins the tie, so the older one can go.
			for len(q) > 0 && ((isMax && x[q[len(q)-1]] <= v) || (!isMax && x[q[len(q)-1]] >= v)) {
				q = q[:len(q)-1]
			}
			q = append(q, i)
		}
		out[i] = -1
		if len(q) > 0 {
			out[i] = q[0]
		}
	}
	return out
}

// AroonUp returns Aroon Up, 0 to 100: 100 on a bar that makes the period's high.
// Params: timeperiod (int, default 14).
func AroonUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	up, _, err := aroonLines(data, params)
	return up, err
}

// AroonDown returns Aroon Down, 0 to 100: 100 on a bar that makes the period's low.
// Params: timeperiod (int, default 14).
func AroonDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, down, err := aroonLines(data, params)
	return down, err
}

// sarSeries is go-talib's Sar (talib.Sar, which SAR returns) step for step, with the trend each bar's SAR belongs to:
// +1 below the price (rising), −1 above it. On a reversal bar the trend is the new one, as the dot sits on its side.
// The first bar has neither. TestSARTrendIsTalibsSar holds the values to talib.Sar bit for bit.
func sarSeries(high, low []float64, accel, maxAccel float64) (sar, trend []float64) {
	n := len(high)
	sar, trend = nanSliceF(n), nanSliceF(n)
	if n < 2 {
		return sar, trend
	}
	af := accel
	if af > maxAccel {
		af, accel = maxAccel, maxAccel
	}
	// TA-Lib's MINUS_DM over one bar: the first trend is down when the second bar's low fell further than its high rose.
	isLong := true
	if fell, rose := low[0]-low[1], high[1]-high[0]; fell > 0 && rose < fell {
		isLong = false
	}
	var s, ep float64
	if isLong {
		ep, s = high[1], low[0]
	} else {
		ep, s = low[1], high[0]
	}
	newLow, newHigh := low[1], high[1]
	for i := 1; i < n; i++ {
		prevLow, prevHigh := newLow, newHigh
		newLow, newHigh = low[i], high[i]
		if isLong {
			if newLow <= s {
				isLong = false
				s = ep
				if s < prevHigh {
					s = prevHigh
				}
				if s < newHigh {
					s = newHigh
				}
				sar[i], trend[i] = s, -1
				af = accel
				ep = newLow
				s = s + af*(ep-s)
				if s < prevHigh {
					s = prevHigh
				}
				if s < newHigh {
					s = newHigh
				}
			} else {
				sar[i], trend[i] = s, 1
				if newHigh > ep {
					ep = newHigh
					af += accel
					if af > maxAccel {
						af = maxAccel
					}
				}
				s = s + af*(ep-s)
				if s > prevLow {
					s = prevLow
				}
				if s > newLow {
					s = newLow
				}
			}
		} else if newHigh >= s {
			isLong = true
			s = ep
			if s > prevLow {
				s = prevLow
			}
			if s > newLow {
				s = newLow
			}
			sar[i], trend[i] = s, 1
			af = accel
			ep = newHigh
			s = s + af*(ep-s)
			if s > prevLow {
				s = prevLow
			}
			if s > newLow {
				s = newLow
			}
		} else {
			sar[i], trend[i] = s, -1
			if newLow < ep {
				ep = newLow
				af += accel
				if af > maxAccel {
					af = maxAccel
				}
			}
			s = s + af*(ep-s)
			if s < prevHigh {
				s = prevHigh
			}
			if s < newHigh {
				s = newHigh
			}
		}
	}
	return sar, trend
}

// SARTrend returns the trend of sar(...)'s dot each bar: +1 below the price (rising), −1 above it (falling).
// Params: acceleration (float64, default 0.02), max_acceleration (float64, default 0.2), as sar's.
func SARTrend(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	accel := paramFloat(params, "acceleration", 0.02)
	maxAccel := paramFloat(params, "max_acceleration", 0.2)
	_, trend := sarSeries(data.High, data.Low, accel, maxAccel)
	return trend, nil
}

// AnchoredVWAP returns the volume-weighted average of the typical price (H+L+C)/3 from the first bar to each bar: an
// anchored VWAP. With a volume of 1 on every bar it is the running average of a line since its first bar, which is the
// "VWAP" the pairs MiniChart draws on a series with no volume. A bar with no price or volume adds nothing and has no
// reading, and there is none until some volume has traded.
func AnchoredVWAP(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	n := len(data.Close)
	out := nanSliceF(n)
	var pv, vol float64
	for i := 0; i < n; i++ {
		tp := (data.High[i] + data.Low[i] + data.Close[i]) / 3
		v := data.Volume[i]
		if math.IsNaN(tp) || math.IsNaN(v) || math.IsInf(tp, 0) || math.IsInf(v, 0) {
			continue
		}
		pv += tp * v
		vol += v
		if vol != 0 {
			out[i] = pv / vol
		}
	}
	return out, nil
}
