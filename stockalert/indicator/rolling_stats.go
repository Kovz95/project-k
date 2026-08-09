// Package indicator: robust location/dispersion + distribution-shape statistics.
//
// The mean/σ-based family (zscore, stddev) is fragile on series with occasional
// spikes: one outlier drags the mean and inflates σ, widening bands exactly when
// you want them tight. These rolling statistics are outlier-resistant or describe
// the distribution's shape so you can see WHY percentile and σ bands disagree:
//
//   - rolling_median / mad -> robust location & dispersion (source units).
//   - robust_zscore        -> (x - median) / (1.4826 * MAD); a drop-in for zscore.
//   - skew / kurtosis      -> distribution shape (population g1; EXCESS kurtosis).
//   - winsor_zscore        -> z-score after clipping the window's tails.
//   - entropy              -> normalized Shannon entropy, 0..1 "disorder" read.
//
// All compute over a rolling window, emit math.NaN() during warmup, return a
// slice the same length as data.Close, and accept an arbitrary `input=` source
// (nested indicator / price column / default Close) via resolveInput — mirroring
// ZScore (advanced.go) and PercentRank (percentile_rank.go).

package indicator

import (
	"math"
)

// madScale is the consistency constant that makes 1.4826*MAD an unbiased
// estimator of the standard deviation for normally-distributed data, so a
// robust z-score reads on the same scale as the classic z-score.
const madScale = 1.4826

// medianOf returns the median of the window using the shared percentileOf helper
// (linear interpolation). The window must be non-empty and NaN-free.
func medianOf(window []float64) float64 {
	return percentileOf(window, 50, "linear")
}

// collectWindow copies the `length` values ending at index i (inclusive) into
// buf, returning false if any is NaN (warmup / gaps -> caller emits NaN).
func collectWindow(src []float64, i, length int, buf []float64) ([]float64, bool) {
	buf = buf[:0]
	for j := i - length + 1; j <= i; j++ {
		if math.IsNaN(src[j]) {
			return buf, false
		}
		buf = append(buf, src[j])
	}
	return buf, true
}

// RollingMedian is the rolling median of the source over `timeperiod` bars
// (current bar included), in source units. Robust location — unlike an SMA a
// single spike does not move it.
//
// Params: timeperiod (int, default 20), input (string/nested, default Close).
func RollingMedian(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 1 {
		length = 1
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		out[i] = medianOf(w)
	}
	return out, nil
}

// MAD is the rolling median absolute deviation: median(|x - median(window)|)
// over `timeperiod` bars, in source units (unscaled — see robust_zscore for the
// 1.4826 scaling). A dispersion measure that ignores outliers.
//
// Params: timeperiod (int, default 20), input (string/nested, default Close).
func MAD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 1 {
		length = 1
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	dev := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		med := medianOf(w)
		dev = dev[:0]
		for _, v := range w {
			dev = append(dev, math.Abs(v-med))
		}
		out[i] = medianOf(dev)
	}
	return out, nil
}

// RobustZScore is (x - median) / (1.4826 * MAD) over `lookback` bars — an
// outlier-resistant drop-in for ZScore. When the scaled MAD is zero (flat
// window) the output is 0, mirroring ZScore's std==0 guard. Same call signature
// as zscore so it swaps cleanly in the z-score wrap.
//
// Params: lookback (int, default 20), input (string/nested, default Close).
func RobustZScore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "lookback", 20)
	if length < 2 {
		length = 2
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	dev := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		med := medianOf(w)
		dev = dev[:0]
		for _, v := range w {
			dev = append(dev, math.Abs(v-med))
		}
		scaled := madScale * medianOf(dev)
		if scaled == 0 {
			out[i] = 0
		} else {
			out[i] = (src[i] - med) / scaled
		}
	}
	return out, nil
}

// windowMoments returns the mean and the 2nd/3rd/4th central moments (population,
// divide by N) of the window.
func windowMoments(w []float64) (mean, m2, m3, m4 float64) {
	nf := float64(len(w))
	for _, v := range w {
		mean += v
	}
	mean /= nf
	for _, v := range w {
		d := v - mean
		d2 := d * d
		m2 += d2
		m3 += d2 * d
		m4 += d2 * d2
	}
	m2 /= nf
	m3 /= nf
	m4 /= nf
	return
}

// Skewness is the rolling population skewness g1 = m3 / m2^1.5 over `timeperiod`
// bars. >0 = right tail longer (upside stretches further); <0 = left tail. A
// (near-)flat window (m2==0) yields 0.
//
// Params: timeperiod (int, default 20), input (string/nested, default Close).
func Skewness(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		_, m2, m3, _ := windowMoments(w)
		if m2 == 0 {
			out[i] = 0
		} else {
			out[i] = m3 / math.Pow(m2, 1.5)
		}
	}
	return out, nil
}

// Kurtosis is the rolling population EXCESS kurtosis g2 = m4/m2^2 - 3 over
// `timeperiod` bars, so 0 = normal and >0 = fatter tails than normal (σ-bands
// understate the extremes). A flat window (m2==0) yields 0.
//
// Params: timeperiod (int, default 20), input (string/nested, default Close).
func Kurtosis(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		_, m2, _, m4 := windowMoments(w)
		if m2 == 0 {
			out[i] = 0
		} else {
			out[i] = m4/(m2*m2) - 3.0
		}
	}
	return out, nil
}

// WinsorZScore clips the window to its [limit, 1-limit] quantiles (Winsorizing
// the tails), then returns the population z-score of the current value against
// the clipped window. A middle ground between raw zscore and full percentile
// ranking: the tails still count, but capped so a single spike can't blow out
// the mean and σ. std==0 -> 0.
//
// Params: lookback (int, default 20), limit (float64 fraction, default 0.05),
// input (string/nested, default Close).
func WinsorZScore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "lookback", 20)
	if length < 2 {
		length = 2
	}
	limit := paramFloat(params, "limit", 0.05)
	if limit < 0 {
		limit = 0
	}
	if limit > 0.49 {
		limit = 0.49
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	clipped := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		lo := percentileOf(w, limit*100, "linear")
		hi := percentileOf(w, (1-limit)*100, "linear")
		clipped = clipped[:0]
		mean := 0.0
		for _, v := range w {
			c := v
			if c < lo {
				c = lo
			} else if c > hi {
				c = hi
			}
			clipped = append(clipped, c)
			mean += c
		}
		nf := float64(len(clipped))
		mean /= nf
		variance := 0.0
		for _, c := range clipped {
			d := c - mean
			variance += d * d
		}
		std := math.Sqrt(variance / nf)
		// Clip the current value the same way before standardizing.
		cur := src[i]
		if cur < lo {
			cur = lo
		} else if cur > hi {
			cur = hi
		}
		if std == 0 {
			out[i] = 0
		} else {
			out[i] = (cur - mean) / std
		}
	}
	return out, nil
}

// Entropy is the normalized rolling Shannon entropy of the source over
// `timeperiod` bars: the window is binned into `bins` equal-width buckets across
// its own [min,max], and H = -Σ p·log(p) is divided by log(bins) to give 0..1
// (0 = ordered/concentrated, 1 = maximally disordered/uniform). A distribution-
// free "disorder" read, independent of level. A flat window yields 0.
//
// Params: timeperiod (int, default 20), bins (int, default 8),
// input (string/nested, default Close).
func Entropy(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	bins := paramInt(params, "bins", 8)
	if bins < 2 {
		bins = 2
	}
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	counts := make([]int, bins)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := collectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		lo, hi := w[0], w[0]
		for _, v := range w {
			if v < lo {
				lo = v
			}
			if v > hi {
				hi = v
			}
		}
		if hi == lo {
			// All identical: perfectly ordered.
			out[i] = 0
			continue
		}
		for b := range counts {
			counts[b] = 0
		}
		span := hi - lo
		for _, v := range w {
			b := int(float64(bins) * (v - lo) / span)
			if b >= bins {
				b = bins - 1 // the max value lands in the last bin
			}
			counts[b]++
		}
		total := float64(len(w))
		h := 0.0
		for _, c := range counts {
			if c == 0 {
				continue
			}
			p := float64(c) / total
			h -= p * math.Log(p)
		}
		out[i] = h / math.Log(float64(bins))
	}
	return out, nil
}
