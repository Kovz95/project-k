package indicator

import "math"

// Charts' Kalman Trend, written from its TypeScript number for number (indicator-gaps-plan.md step 6); Charts draws
// these since one-indicator-library step 8 part 2 (reit-viz lib/engine/charts.ts computeKalmanTrend): a local linear trend [level, slope] on ln(close), whose process noise is tied to
// the returns' variance R through an effective window W (q_level = R/W², q_slope = R/W⁴), so W acts like an adaptive
// moving-average length.
//
// R at each bar is the sample variance of the log returns up to it: Charts read every return in the series until
// 2026-12-21, so each bar depended on later bars. The filter starts on the 10th close. A close that isn't above 0 is
// skipped (no reading on it; the next return is from the last good close), as Charts skips it.
//   - kalman_trend: the level, in price;
//   - kalman_trend_upper / kalman_trend_lower: the level ± band × the one-step σ (√(P00 + R)), in price;
//   - kalman_trend_slope: the slope, in % a bar.
//
// Params: window (60: W, at least 2), band (2: the bands' σ multiple). Its own engine `kalman` is a different filter.

const kalmanFirst = 10 // adaptiveModels.ts KALMAN_FIRST

type kalmanTrendRow struct{ level, sd, slope float64 }

func kalmanTrendRows(data *OHLCV, params map[string]interface{}) []kalmanTrendRow {
	c := data.Close
	n := len(c)
	rows := make([]kalmanTrendRow, n)
	for i := range rows {
		rows[i] = kalmanTrendRow{math.NaN(), math.NaN(), math.NaN()}
	}
	idx := make([]int, 0, n)
	for i, v := range c {
		if !math.IsNaN(v) && !math.IsInf(v, 0) && v > 0 {
			idx = append(idx, i)
		}
	}
	m := len(idx)
	if m < kalmanFirst {
		return rows
	}
	y := make([]float64, m)
	for k, i := range idx {
		y[k] = math.Log(c[i])
	}
	// The returns' sample variance as known at each close (Welford's running mean and sum of squares).
	rs := make([]float64, m)
	cnt, mean, m2 := 0.0, 0.0, 0.0
	for k := 1; k < m; k++ {
		d := y[k] - y[k-1]
		cnt++
		dm := d - mean
		mean += dm / cnt
		m2 += dm * (d - mean)
		rs[k] = math.Max(m2/math.Max(1, cnt-1), 1e-12)
	}
	w := math.Max(2, paramFloat(params, "window", 60))
	t0 := kalmanFirst - 1
	r := rs[t0]
	l, s := y[t0], 0.0
	p00, p01, p11 := r*10, 0.0, r
	for t := t0; t < m; t++ {
		if t > t0 {
			r = rs[t]
			ql := r / (w * w)
			qs := r / (w * w * w * w)
			lp := l + s
			p00p := p00 + 2*p01 + p11 + ql
			p01p := p01 + p11
			p11p := p11 + qs
			sv := p00p + r
			k0 := p00p / sv
			k1 := p01p / sv
			innov := y[t] - lp
			l = lp + k0*innov
			s = s + k1*innov
			p00 = (1 - k0) * p00p
			p01 = (1 - k0) * p01p
			p11 = p11p - k1*p01p
		}
		rows[idx[t]] = kalmanTrendRow{l, math.Sqrt(math.Max(p00+r, 0)), s}
	}
	return rows
}

func kalmanTrendRead(data *OHLCV, params map[string]interface{}, f func(kalmanTrendRow, float64) float64) ([]float64, error) {
	rows := kalmanTrendRows(data, params)
	band := paramFloat(params, "band", 2)
	out := make([]float64, len(rows))
	for i, r := range rows {
		if math.IsNaN(r.level) {
			out[i] = math.NaN()
			continue
		}
		out[i] = f(r, band)
	}
	return out, nil
}

// KalmanTrend is Charts' Kalman Trend line, in price.
func KalmanTrend(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return kalmanTrendRead(data, params, func(r kalmanTrendRow, _ float64) float64 { return math.Exp(r.level) })
}

// KalmanTrendUpper is its upper band, the level plus band × σ, in price.
func KalmanTrendUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return kalmanTrendRead(data, params, func(r kalmanTrendRow, b float64) float64 { return math.Exp(r.level + b*r.sd) })
}

// KalmanTrendLower is its lower band, the level minus band × σ, in price.
func KalmanTrendLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return kalmanTrendRead(data, params, func(r kalmanTrendRow, b float64) float64 { return math.Exp(r.level - b*r.sd) })
}

// KalmanTrendSlope is its slope, in % a bar.
func KalmanTrendSlope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return kalmanTrendRead(data, params, func(r kalmanTrendRow, _ float64) float64 { return r.slope * 100 })
}

// KalmanTrendLines: the four lines above from one pass of the filter, for the door (reit-viz lib/engine/charts.ts
// computeKalmanTrend), which would otherwise run it once a line. A record function, one row a bar: the line, the upper
// band, the lower band, the slope. Params: window, band.
func KalmanTrendLines(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	rows := kalmanTrendRows(data, params)
	band := paramFloat(params, "band", 2)
	n := len(rows)
	line, upper, lower, slope := NaN(n), NaN(n), NaN(n), NaN(n)
	for i, r := range rows {
		if math.IsNaN(r.level) {
			continue
		}
		line[i] = math.Exp(r.level)
		upper[i] = math.Exp(r.level + band*r.sd)
		lower[i] = math.Exp(r.level - band*r.sd)
		slope[i] = r.slope * 100
	}
	out, width := barRows(line, upper, lower, slope)
	return out, width, nil
}
