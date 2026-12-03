// Package indicator: additional oscillator / volume-flow indicators.
// New file — extends the registry with TRIX, PPO, Ultimate Oscillator, CMF,
// Chaikin Oscillator, Vortex (+/-), Choppiness Index, Fisher Transform, and
// Connors RSI. All functions honour the standard contract: the returned slice
// has len == len(data.Close) and leading un-computable bars are math.NaN().
package indicator

import (
	"math"

	"github.com/markcheno/go-talib"
)

// TRIX computes the 1-day rate-of-change of a triple-smoothed EMA (percent).
// Params: timeperiod (int, default 15), input (string, default "Close").
func TRIX(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 15)
	input := resolveInput(data, params)
	return nanFillLeadingWarmup(talib.Trix(input, period)), nil
}

// PPO computes the Percentage Price Oscillator: (EMA_fast - EMA_slow)/EMA_slow*100.
// Params: fast_period (int, default 12), slow_period (int, default 26),
// input (string, default "Close").
func PPO(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	fast := paramInt(params, "fast_period", 12)
	slow := paramInt(params, "slow_period", 26)
	input := resolveInput(data, params)
	return nanFillLeadingWarmup(talib.Ppo(input, fast, slow, talib.SMA)), nil
}

// UltOsc computes the Ultimate Oscillator (Larry Williams), a weighted blend of
// buying pressure over three timeframes (0–100).
// Params: period1 (int, 7), period2 (int, 14), period3 (int, 28).
func UltOsc(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	p1 := paramInt(params, "period1", 7)
	p2 := paramInt(params, "period2", 14)
	p3 := paramInt(params, "period3", 28)
	return nanFillLeadingWarmup(talib.UltOsc(data.High, data.Low, data.Close, p1, p2, p3)), nil
}

// CMF computes the Chaikin Money Flow: rolling sum of money-flow volume divided
// by rolling sum of volume over the period.
// Params: timeperiod (int, default 20).
func CMF(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	n := len(data.Close)
	mfv := make([]float64, n)
	for i := 0; i < n; i++ {
		h, l, c := data.High[i], data.Low[i], data.Close[i]
		rng := h - l
		var mfm float64
		if rng == 0 {
			mfm = 0
		} else {
			mfm = ((c - l) - (h - c)) / rng
		}
		mfv[i] = mfm * data.Volume[i]
	}
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			continue
		}
		sumMFV, sumVol := 0.0, 0.0
		for j := i - period + 1; j <= i; j++ {
			sumMFV += mfv[j]
			sumVol += data.Volume[j]
		}
		if sumVol == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = sumMFV / sumVol
	}
	return out, nil
}

// ChaikinOsc computes the Chaikin Oscillator: EMA(fast) - EMA(slow) of the
// Accumulation/Distribution line.
// Params: fast (int, default 3), slow (int, default 10).
func ChaikinOsc(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	fast := paramInt(params, "fast", 3)
	slow := paramInt(params, "slow", 10)
	ad := talib.Ad(data.High, data.Low, data.Close, data.Volume)
	fastEMA := talib.Ema(ad, fast)
	slowEMA := talib.Ema(ad, slow)
	n := len(ad)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < slow-1 {
			out[i] = math.NaN()
			continue
		}
		out[i] = fastEMA[i] - slowEMA[i]
	}
	return out, nil
}

// vortex computes one leg of the Vortex Indicator (VI+ if plus, else VI-).
// TR[i]      = max(H-L, |H-C[-1]|, |L-C[-1]|)
// VM+[i]     = |H[i]  - L[i-1]|,  VM-[i] = |L[i] - H[i-1]|
// VI[i]      = sum(VM, N) / sum(TR, N)  for i >= N, else NaN.
func vortex(data *OHLCV, period int, plus bool) []float64 {
	n := len(data.Close)
	out := make([]float64, n)
	if n == 0 {
		return out
	}
	tr := make([]float64, n)
	vmPlus := make([]float64, n)
	vmMinus := make([]float64, n)
	// index 0 references a non-existent previous bar; leave TR = H-L, VM = 0.
	tr[0] = data.High[0] - data.Low[0]
	for i := 1; i < n; i++ {
		hl := data.High[i] - data.Low[i]
		hc := math.Abs(data.High[i] - data.Close[i-1])
		lc := math.Abs(data.Low[i] - data.Close[i-1])
		tr[i] = math.Max(hl, math.Max(hc, lc))
		vmPlus[i] = math.Abs(data.High[i] - data.Low[i-1])
		vmMinus[i] = math.Abs(data.Low[i] - data.High[i-1])
	}
	for i := 0; i < n; i++ {
		if i < period {
			out[i] = math.NaN()
			continue
		}
		sumTR, sumVM := 0.0, 0.0
		for j := i - period + 1; j <= i; j++ {
			sumTR += tr[j]
			if plus {
				sumVM += vmPlus[j]
			} else {
				sumVM += vmMinus[j]
			}
		}
		if sumTR == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = sumVM / sumTR
	}
	return out
}

// VortexPlus returns the positive Vortex line (VI+).
// Params: timeperiod (int, default 14).
func VortexPlus(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return vortex(data, period, true), nil
}

// VortexMinus returns the negative Vortex line (VI-).
// Params: timeperiod (int, default 14).
func VortexMinus(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return vortex(data, period, false), nil
}

// Choppiness computes the Choppiness Index (0–100): high values = ranging /
// choppy, low values = trending.
// Params: timeperiod (int, default 14).
func Choppiness(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	n := len(data.Close)
	tr := TrueRange(data.High, data.Low, data.Close)
	maxHigh := talib.Max(data.High, period)
	minLow := talib.Min(data.Low, period)
	logN := math.Log10(float64(period))
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period {
			out[i] = math.NaN()
			continue
		}
		sumTR := 0.0
		for j := i - period + 1; j <= i; j++ {
			sumTR += tr[j]
		}
		denom := maxHigh[i] - minLow[i]
		if denom <= 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = 100 * math.Log10(sumTR/denom) / logN
	}
	return out, nil
}

// Fisher computes Ehlers' Fisher Transform of the normalized HL2 price.
// Params: timeperiod (int, default 9), type (string, default "fisher";
// "trigger" returns the fisher line shifted forward by one bar).
func Fisher(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 9)
	outputType := paramString(params, "type", "fisher")
	n := len(data.Close)
	hl2 := make([]float64, n)
	for i := 0; i < n; i++ {
		hl2[i] = (data.High[i] + data.Low[i]) / 2
	}
	value := make([]float64, n) // recursive normalized value, seeded at 0
	fish := make([]float64, n)  // recursive fisher line, seeded at 0
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			// value/fish stay 0 → provide the recursion seed for the first bar.
			continue
		}
		mn, mx := hl2[i], hl2[i]
		for j := i - period + 1; j <= i; j++ {
			if hl2[j] < mn {
				mn = hl2[j]
			}
			if hl2[j] > mx {
				mx = hl2[j]
			}
		}
		var prevValue, prevFish float64
		if i > 0 {
			prevValue = value[i-1]
			prevFish = fish[i-1]
		}
		var raw float64
		if mx == mn {
			raw = 0
		} else {
			raw = (hl2[i]-mn)/(mx-mn) - 0.5
		}
		v := 0.33*2*raw + 0.67*prevValue
		if v > 0.999 {
			v = 0.999
		}
		if v < -0.999 {
			v = -0.999
		}
		value[i] = v
		fish[i] = 0.5*math.Log((1+v)/(1-v)) + 0.5*prevFish
		out[i] = fish[i]
	}
	if outputType == "trigger" {
		return Shift(out, 1), nil
	}
	return out, nil
}

// ConnorsRSI computes Connors RSI = ( RSI(close, rsi_period) +
// RSI(streak, streak_period) + percentRank(ROC(close,1), rank_period) ) / 3.
// The streak series is the running count of consecutive up (+) / down (-)
// closes (0 when unchanged). percentRank is the share of the prior rank_period
// 1-bar ROC values strictly below the current one.
// Params: rsi_period (int, 3), streak_period (int, 2), rank_period (int, 100).
func ConnorsRSI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	rsiPeriod := paramInt(params, "rsi_period", 3)
	streakPeriod := paramInt(params, "streak_period", 2)
	rankPeriod := paramInt(params, "rank_period", 100)
	cl := data.Close
	n := len(cl)

	streak := make([]float64, n)
	for i := 1; i < n; i++ {
		switch {
		case cl[i] > cl[i-1]:
			if streak[i-1] > 0 {
				streak[i] = streak[i-1] + 1
			} else {
				streak[i] = 1
			}
		case cl[i] < cl[i-1]:
			if streak[i-1] < 0 {
				streak[i] = streak[i-1] - 1
			} else {
				streak[i] = -1
			}
		default:
			streak[i] = 0
		}
	}

	rsiClose := nanFillLeadingWarmup(talib.Rsi(cl, rsiPeriod))
	rsiStreak := nanFillLeadingWarmup(talib.Rsi(streak, streakPeriod))
	roc := talib.Roc(cl, 1) // roc[0] is the talib warmup zero

	pctRank := make([]float64, n)
	for i := 0; i < n; i++ {
		// Need rankPeriod prior ROC values, none of which may be the index-0
		// warmup value → require i >= rankPeriod+1.
		if i < rankPeriod+1 {
			pctRank[i] = math.NaN()
			continue
		}
		count := 0
		for j := i - rankPeriod; j < i; j++ {
			if roc[j] < roc[i] {
				count++
			}
		}
		pctRank[i] = 100 * float64(count) / float64(rankPeriod)
	}

	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if math.IsNaN(rsiClose[i]) || math.IsNaN(rsiStreak[i]) || math.IsNaN(pctRank[i]) {
			out[i] = math.NaN()
			continue
		}
		out[i] = (rsiClose[i] + rsiStreak[i] + pctRank[i]) / 3
	}
	return out, nil
}
