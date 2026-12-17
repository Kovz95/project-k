// Package indicator: Percent Rank + Percentile Bands.
//
// Ported from the Pine Script v6 "Percent Rank + Percentile Bands (MTF)" study.
// Two related but distinct statistics computed over a rolling lookback window:
//
//   - percent_rank -> "where does the current value sit vs its own history?"
//     Output 0-100 (Charts' Percentile Rank; Pine's ta.percentrank over one
//     bar fewer, see PercentRank).
//   - percentile   -> "what value marks the Nth percentile of the window?"
//     Output in source units (Pine ta.percentile_linear_interpolation /
//     ta.percentile_nearest_rank).
//
// The Pine plot-only concerns (MTF request.security, 0-100 normalization,
// display table, reference lines) are intentionally dropped: alerts evaluate a
// single already-selected timeframe series, and the expression language handles
// crossovers/comparisons against these values. Best pointed at a mean-reverting
// source (ATR%, volume, distance-from-MA, a ratio) rather than raw price.

package indicator

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

// smoothSeries applies a moving-average smoothing of the given kind and length
// to x. kind is case-insensitive; "none"/"" (or length < 2) returns x unchanged.
// Supported kinds: sma, ema, rma, wma, hma. Smoothing is NaN-aware where the
// window carries leading warmup NaN (e.g. when x is a nested indicator series).
func smoothSeries(x []float64, length int, kind string) []float64 {
	kind = strings.ToLower(strings.TrimSpace(kind))
	if kind == "" || kind == "none" || length < 2 {
		return x
	}
	switch kind {
	case "sma":
		return nanAwareSMA(x, length)
	case "ema":
		return nanAwareEWM(x, length)
	case "rma":
		return nanAwareRMA(x, length)
	case "wma":
		// WMA propagates NaN naturally: any NaN in the window yields NaN, and a
		// fully-valid window gives the correct weighted mean.
		return WMA(x, length)
	case "hma":
		return computeHMA(x, length)
	default:
		return x
	}
}

// PercentRank: for each bar, the percentage (0-100) of the other values in its
// `timeperiod`-bar window (the bar itself included, so the previous
// timeperiod−1 bars) that are <= the current value. This is Charts' Percentile
// Rank, (count at or below − 1) ÷ (N − 1) (reit-viz quantIndicators.ts
// computeRollingPercentile), and Pine's ta.percentrank over timeperiod−1 bars.
// Until 2026-12-15 it was ta.percentrank over timeperiod bars, one more than
// Charts'. The first timeperiod−1 bars are NaN (warmup).
//
// Params:
//
//	timeperiod (int, default 252)        lookback window (previous N bars)
//	input (string / nested, default Close)
//	smooth (int, default 0)              source smoothing length before ranking (0/1 = none)
//	smooth_type (string, default none)   sma|ema|rma|wma|hma
//	output_smooth (string, default none) sma|ema|wma smoothing of the rank line
//	output_smooth_len (int, default 3)
func PercentRank(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 252)
	if length < 2 {
		return nil, fmt.Errorf("percent_rank timeperiod must be >= 2, got %d", length)
	}
	src := smoothSeries(resolveInput(data, params),
		paramInt(params, "smooth", 0), paramString(params, "smooth_type", "none"))

	n := len(src)
	out := make([]float64, n)
	var before sortedWindow // the timeperiod − 1 bars before bar i, NaN left out (window.go)
	for i := 0; i < n; i++ {
		out[i] = math.NaN()
		if cur := src[i]; i >= length-1 && !math.IsNaN(cur) && len(before.s) > 0 {
			out[i] = 100.0 * float64(before.upper(cur)) / float64(len(before.s))
		}
		before.add(src[i])
		if i >= length-1 {
			before.remove(src[i-(length-1)])
		}
	}

	return smoothSeries(out,
		paramInt(params, "output_smooth_len", 3), paramString(params, "output_smooth", "none")), nil
}

// Percentile computes Pine's ta.percentile_* : the value marking the given
// percentile of the last `timeperiod` values (current bar INCLUDED), in source
// units. The first `timeperiod-1` bars are NaN (warmup).
//
// Params:
//
//	timeperiod (int, default 252)        window length (current bar included)
//	percentile (float64, default 50)     target percentile, 0..100
//	method (string, default linear)      "linear" (interpolation) or "nearest" (nearest rank)
//	input (string / nested, default Close)
//	smooth (int) / smooth_type (string)  source smoothing before ranking
//	output_smooth (string) / output_smooth_len (int)  smoothing of the band line
func Percentile(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 252)
	if length < 1 {
		return nil, fmt.Errorf("percentile timeperiod must be >= 1, got %d", length)
	}
	p := paramFloat(params, "percentile", 50)
	if p < 0 || p > 100 {
		return nil, fmt.Errorf("percentile must be in [0,100], got %g", p)
	}
	method := strings.ToLower(strings.TrimSpace(paramString(params, "method", "linear")))
	switch method {
	case "linear_interpolation", "interpolation", "interp", "linear_interp":
		method = "linear"
	case "nearest_rank", "nearest-rank":
		method = "nearest"
	}
	if method != "linear" && method != "nearest" {
		return nil, fmt.Errorf("percentile method must be 'linear' or 'nearest', got %q", method)
	}
	src := smoothSeries(resolveInput(data, params),
		paramInt(params, "smooth", 0), paramString(params, "smooth_type", "none"))

	n := len(src)
	out := make([]float64, n)
	var w sortedWindow
	for i := 0; i < n; i++ {
		out[i] = math.NaN()
		w.slide(src, i, length)
		if i >= length-1 && w.nans == 0 {
			out[i] = percentileSorted(w.s, p, method)
		}
	}

	return smoothSeries(out,
		paramInt(params, "output_smooth_len", 3), paramString(params, "output_smooth", "none")), nil
}

// percentileOf returns the p-th percentile (p in 0..100) of values using either
// "linear" (linear interpolation between the two nearest ranks, numpy 'linear')
// or "nearest" (nearest-rank method). values is copied before sorting.
func percentileOf(values []float64, p float64, method string) float64 {
	n := len(values)
	if n == 0 {
		return math.NaN()
	}
	s := make([]float64, n)
	copy(s, values)
	sort.Float64s(s)
	return percentileSorted(s, p, method)
}

// percentileSorted is percentileOf of values already in ascending order, NaN-free.
func percentileSorted(s []float64, p float64, method string) float64 {
	n := len(s)
	if n == 0 {
		return math.NaN()
	}
	if method == "nearest" {
		// Nearest rank: rank = ceil(p/100 * n), clamped to [1, n].
		rank := int(math.Ceil(p / 100.0 * float64(n)))
		if rank < 1 {
			rank = 1
		}
		if rank > n {
			rank = n
		}
		return s[rank-1]
	}

	// Linear interpolation between the two nearest ranks.
	if n == 1 {
		return s[0]
	}
	idx := p / 100.0 * float64(n-1)
	lo := int(math.Floor(idx))
	hi := int(math.Ceil(idx))
	if lo < 0 {
		lo = 0
	}
	if hi > n-1 {
		hi = n - 1
	}
	if lo == hi {
		return s[lo]
	}
	return s[lo] + (idx-float64(lo))*(s[hi]-s[lo])
}
