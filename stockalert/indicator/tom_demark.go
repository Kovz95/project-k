// Package indicator: Tom DeMark (TD) indicator family.
//
// This file holds the two TD momentum oscillators — TD DeMarker and TD REI
// (Range Expansion Index). The TD Sequential / Combo / TDST state machine lives
// in tom_demark_sequential.go.
//
// Standard contract: len(out) == len(data.Close); leading warmup bars are NaN.
// Classic DeMark definitions are used throughout; periods/thresholds are params.
package indicator

import (
	"fmt"
	"math"
)

// TDDeMarker computes Tom DeMark's DeMarker oscillator (bounded 0..1).
//
// DeMax[i] = max(High[i]-High[i-1], 0), DeMin[i] = max(Low[i-1]-Low[i], 0).
// DeMarker = SMA(DeMax, n) / (SMA(DeMax, n) + SMA(DeMin, n)). A window with no
// net movement (denominator 0) is reported as the neutral 0.5.
// Classic overbought/oversold thresholds are 0.7 / 0.3.
//
// Params: timeperiod (int, 13).
func TDDeMarker(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 13)
	n := len(data.Close)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if period < 1 || n == 0 {
		return out, nil
	}

	deMax := make([]float64, n)
	deMin := make([]float64, n)
	for i := 1; i < n; i++ {
		if dh := data.High[i] - data.High[i-1]; dh > 0 {
			deMax[i] = dh
		}
		if dl := data.Low[i-1] - data.Low[i]; dl > 0 {
			deMin[i] = dl
		}
	}

	// SMA over `period` of DeMax/DeMin. The window [i-period+1, i] must contain
	// only defined DeMax/DeMin bars (index >= 1), so the first valid bar is
	// index `period`.
	for i := period; i < n; i++ {
		var sMax, sMin float64
		for j := i - period + 1; j <= i; j++ {
			sMax += deMax[j]
			sMin += deMin[j]
		}
		if denom := sMax + sMin; denom != 0 {
			out[i] = sMax / denom
		} else {
			out[i] = 0.5
		}
	}
	return out, nil
}

// TDREI computes Tom DeMark's Range Expansion Index (bounded -100..100).
//
// For each of the last `period` bars, the signed 2-bar high/low change
// (High[i]-High[i-2]) + (Low[i]-Low[i-2]) contributes to the numerator only when
// the bar shows genuine range expansion (its high/low overlaps the range 5–6
// bars back); the denominator always sums the absolute changes. REI = 100 *
// sum(signed) / sum(absolute). Classic period is 5; ±40 marks over-extension.
//
// Params: timeperiod (int, 5), filter (string, "demark"). filter='off' counts
// every bar, as Charts' TD REI does unless its Range filter is DeMark's
// (reit-viz/docs/indicator-gaps-plan.md §3.1); its first value comes 4 bars
// sooner, since nothing reads 5–6 bars back.
func TDREI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 5)
	filter, err := paramChoice(params, "filter", "demark", "demark", "off")
	if err != nil {
		return nil, fmt.Errorf("td_rei: %w", err)
	}
	n := len(data.Close)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if period < 1 {
		return out, nil
	}
	h, l := data.High, data.Low
	// Each bar i in the window references i-2 (change) and, with the filter,
	// i-5/i-6; the oldest bar therefore needs index-6 >= 0 (index-2 without).
	reach := 6
	if filter == "off" {
		reach = 2
	}

	for t := 0; t < n; t++ {
		oldest := t - period + 1
		if oldest-reach < 0 {
			continue
		}
		var num, den float64
		for i := oldest; i <= t; i++ {
			hi2 := h[i] - h[i-2]
			lo2 := l[i] - l[i-2]
			// Range-expansion filter: the bar's high must reach into the lows of
			// 5–6 bars ago AND its low into the highs, i.e. the ranges overlap.
			expand := filter == "off" || ((h[i] >= l[i-5] || h[i] >= l[i-6]) &&
				(l[i] <= h[i-5] || l[i] <= h[i-6]))
			if expand {
				num += hi2 + lo2
			}
			den += math.Abs(hi2) + math.Abs(lo2)
		}
		if den != 0 {
			out[t] = 100 * num / den
		} else {
			out[t] = 0
		}
	}
	return out, nil
}
