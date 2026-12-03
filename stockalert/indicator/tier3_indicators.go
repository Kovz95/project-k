// Package indicator: additional base indicators.
//
// Coppock Curve, Elder Ray (Bull/Bear Power), Klinger Volume Oscillator (+
// signal line), Historical Volatility, and the TTM Squeeze (state + momentum).
// Standard contract: len(out) == len(data.Close); leading warmup bars are NaN.
package indicator

import "math"

// Coppock computes the Coppock Curve: a weighted moving average of the sum of
// two rates of change. Classic long-horizon momentum (Coppock 1962).
// Params: wma_period (int, 10), roc1 (int, 14), roc2 (int, 11), input ("Close").
func Coppock(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	wmaP := paramInt(params, "wma_period", 10)
	roc1 := paramInt(params, "roc1", 14)
	roc2 := paramInt(params, "roc2", 11)
	x := resolveInput(data, params)
	n := len(x)
	sum := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < roc1 || i < roc2 || x[i-roc1] == 0 || x[i-roc2] == 0 {
			sum[i] = math.NaN()
			continue
		}
		r1 := 100 * (x[i] - x[i-roc1]) / x[i-roc1]
		r2 := 100 * (x[i] - x[i-roc2]) / x[i-roc2]
		sum[i] = r1 + r2
	}
	return wmaNaNAware(sum, wmaP), nil
}

// wmaNaNAware is a weighted moving average that emits NaN for any window that
// contains a NaN (the WMA helper in types.go assumes finite input).
func wmaNaNAware(x []float64, period int) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			continue
		}
		wsum, denom := 0.0, 0.0
		bad := false
		for j := 0; j < period; j++ {
			v := x[i-period+1+j]
			if math.IsNaN(v) {
				bad = true
				break
			}
			w := float64(j + 1)
			wsum += v * w
			denom += w
		}
		if bad {
			out[i] = math.NaN()
			continue
		}
		out[i] = wsum / denom
	}
	return out
}

// ElderBull computes Elder-Ray Bull Power: High - EMA(period) of Close.
// Params: period (int, 13).
func ElderBull(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return elderRay(data, params, true), nil
}

// ElderBear computes Elder-Ray Bear Power: Low - EMA(period) of Close.
// Params: period (int, 13).
func ElderBear(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return elderRay(data, params, false), nil
}

func elderRay(data *OHLCV, params map[string]interface{}, bull bool) []float64 {
	period := paramInt(params, "period", 13)
	ema := EWM(data.Close, period)
	n := len(data.Close)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 || math.IsNaN(ema[i]) {
			out[i] = math.NaN()
			continue
		}
		if bull {
			out[i] = data.High[i] - ema[i]
		} else {
			out[i] = data.Low[i] - ema[i]
		}
	}
	return out
}

// klingerVF computes the Klinger volume force series used by both the oscillator
// and its signal line.
func klingerVF(data *OHLCV) []float64 {
	n := len(data.Close)
	vf := make([]float64, n)
	if n == 0 {
		return vf
	}
	hlc := make([]float64, n)
	for i := 0; i < n; i++ {
		hlc[i] = (data.High[i] + data.Low[i] + data.Close[i]) / 3
	}
	trend := 1.0
	cm := 0.0
	prevDM := data.High[0] - data.Low[0]
	prevTrend := 1.0
	for i := 0; i < n; i++ {
		dm := data.High[i] - data.Low[i]
		if i > 0 {
			if hlc[i] > hlc[i-1] {
				trend = 1
			} else if hlc[i] < hlc[i-1] {
				trend = -1
			} // else carry previous trend
			if trend == prevTrend {
				cm += dm
			} else {
				cm = prevDM + dm
			}
		} else {
			cm = dm
		}
		var vfi float64
		if cm != 0 {
			vfi = data.Volume[i] * math.Abs(2*(dm/cm-1)) * trend * 100
		}
		vf[i] = vfi
		prevDM = dm
		prevTrend = trend
	}
	return vf
}

// klingerKVO returns the raw Klinger Volume Oscillator (EMA(fast) - EMA(slow) of
// the volume force), finite from index 0, plus the slow period. Kept unmasked so
// the signal EMA can smooth it without a leading NaN poisoning the recursion.
func klingerKVO(data *OHLCV, params map[string]interface{}) (raw []float64, slow int) {
	fast := paramInt(params, "fast", 34)
	slow = paramInt(params, "slow", 55)
	vf := klingerVF(data)
	ef := EWM(vf, fast)
	es := EWM(vf, slow)
	n := len(vf)
	raw = make([]float64, n)
	for i := 0; i < n; i++ {
		raw[i] = ef[i] - es[i]
	}
	return raw, slow
}

// Klinger computes the Klinger Volume Oscillator: EMA(fast) - EMA(slow) of the
// volume force. Params: fast (int, 34), slow (int, 55).
func Klinger(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	raw, slow := klingerKVO(data, params)
	return maskWarmup(raw, slow-1), nil
}

// KlingerSignal computes the EMA(signal) of the Klinger oscillator.
// Params: fast (int, 34), slow (int, 55), signal (int, 13).
func KlingerSignal(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	signal := paramInt(params, "signal", 13)
	raw, slow := klingerKVO(data, params)
	sig := EWM(raw, signal)
	return maskWarmup(sig, slow-1), nil
}

// maskWarmup returns a copy of s with the first `warmup` bars set to NaN.
func maskWarmup(s []float64, warmup int) []float64 {
	out := make([]float64, len(s))
	copy(out, s)
	for i := 0; i < warmup && i < len(out); i++ {
		out[i] = math.NaN()
	}
	return out
}

// HistVol computes annualized historical volatility: the standard deviation of
// log returns over `timeperiod` bars, scaled by sqrt(annual) and expressed as a
// percent. Params: timeperiod (int, 20), annual (float, 252).
func HistVol(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	annual := paramFloat(params, "annual", 252)
	x := resolveInput(data, params)
	n := len(x)
	logret := make([]float64, n)
	for i := 0; i < n; i++ {
		if i == 0 || x[i-1] <= 0 || x[i] <= 0 {
			logret[i] = math.NaN()
			continue
		}
		logret[i] = math.Log(x[i] / x[i-1])
	}
	out := make([]float64, n)
	scale := math.Sqrt(annual) * 100
	for i := 0; i < n; i++ {
		if i < period {
			out[i] = math.NaN()
			continue
		}
		sum, cnt := 0.0, 0
		for j := i - period + 1; j <= i; j++ {
			if !math.IsNaN(logret[j]) {
				sum += logret[j]
				cnt++
			}
		}
		if cnt < 2 {
			out[i] = math.NaN()
			continue
		}
		mean := sum / float64(cnt)
		variance := 0.0
		for j := i - period + 1; j <= i; j++ {
			if !math.IsNaN(logret[j]) {
				d := logret[j] - mean
				variance += d * d
			}
		}
		out[i] = math.Sqrt(variance/float64(cnt-1)) * scale
	}
	return out, nil
}

// --- TTM Squeeze ---

// squeezeBands computes the Bollinger and Keltner band edges shared by the
// squeeze state functions.
func squeezeBands(data *OHLCV, params map[string]interface{}) (upperBB, lowerBB, upperKC, lowerKC []float64) {
	bbLen := paramInt(params, "bb_length", 20)
	bbMult := paramFloat(params, "bb_mult", 2.0)
	kcLen := paramInt(params, "kc_length", 20)
	kcMult := paramFloat(params, "kc_mult", 1.5)

	basis := RollingMean(data.Close, bbLen)
	dev := RollingStd(data.Close, bbLen)
	n := len(data.Close)
	upperBB = make([]float64, n)
	lowerBB = make([]float64, n)
	for i := 0; i < n; i++ {
		upperBB[i] = basis[i] + bbMult*dev[i]
		lowerBB[i] = basis[i] - bbMult*dev[i]
	}

	maKC := RollingMean(data.Close, kcLen)
	rangeMA := RollingMean(TrueRange(data.High, data.Low, data.Close), kcLen)
	upperKC = make([]float64, n)
	lowerKC = make([]float64, n)
	for i := 0; i < n; i++ {
		upperKC[i] = maKC[i] + kcMult*rangeMA[i]
		lowerKC[i] = maKC[i] - kcMult*rangeMA[i]
	}
	return
}

// SqueezeOn returns 1.0 when volatility is compressed (Bollinger Bands inside
// the Keltner Channel), else 0.0.
// Params: bb_length (20), bb_mult (2.0), kc_length (20), kc_mult (1.5).
func SqueezeOn(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	uBB, lBB, uKC, lKC := squeezeBands(data, params)
	n := len(data.Close)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if math.IsNaN(uBB[i]) || math.IsNaN(uKC[i]) {
			out[i] = math.NaN()
			continue
		}
		if lBB[i] > lKC[i] && uBB[i] < uKC[i] {
			out[i] = 1
		}
	}
	return out, nil
}

// SqueezeOff returns 1.0 when volatility has expanded (Bollinger Bands outside
// the Keltner Channel — the "squeeze fired"), else 0.0.
func SqueezeOff(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	uBB, lBB, uKC, lKC := squeezeBands(data, params)
	n := len(data.Close)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if math.IsNaN(uBB[i]) || math.IsNaN(uKC[i]) {
			out[i] = math.NaN()
			continue
		}
		if lBB[i] < lKC[i] && uBB[i] > uKC[i] {
			out[i] = 1
		}
	}
	return out, nil
}

// SqueezeMomentum computes the TTM Squeeze momentum histogram: the linear-
// regression value over `kc_length` bars of the difference between Close and the
// midpoint of the recent range. Positive = bullish momentum, negative = bearish.
// Params: kc_length (20).
func SqueezeMomentum(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "kc_length", 20)
	if length < 2 {
		length = 2
	}
	n := len(data.Close)
	hh := RollingMax(data.High, length)
	ll := RollingMin(data.Low, length)
	sma := RollingMean(data.Close, length)
	src := make([]float64, n)
	for i := 0; i < n; i++ {
		if math.IsNaN(hh[i]) || math.IsNaN(ll[i]) || math.IsNaN(sma[i]) {
			src[i] = math.NaN()
			continue
		}
		src[i] = data.Close[i] - ((hh[i]+ll[i])/2+sma[i])/2
	}
	return linregValue(src, length), nil
}

// linregValue returns, for each bar, the fitted value at the end of a trailing
// least-squares linear regression over `length` points (y = a + b*k evaluated at
// k = length-1). Windows containing a NaN are NaN.
func linregValue(x []float64, length int) []float64 {
	n := len(x)
	out := make([]float64, n)
	m := float64(length)
	sumX := m * (m - 1) / 2
	sumXX := (m - 1) * m * (2*m - 1) / 6
	denom := m*sumXX - sumX*sumX
	for i := 0; i < n; i++ {
		if i < length-1 || denom == 0 {
			out[i] = math.NaN()
			continue
		}
		var sumY, sumXY float64
		bad := false
		for k := 0; k < length; k++ {
			y := x[i-length+1+k]
			if math.IsNaN(y) {
				bad = true
				break
			}
			sumY += y
			sumXY += float64(k) * y
		}
		if bad {
			out[i] = math.NaN()
			continue
		}
		b := (m*sumXY - sumX*sumY) / denom
		a := (sumY - b*sumX) / m
		out[i] = a + b*(m-1)
	}
	return out
}
