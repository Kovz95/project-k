package indicator

import (
	"math"
	"sort"
)

// This file is a line-by-line Go port of the authoritative reference
// implementation reit-viz client/src/lib/maSlope.ts (computeMaSlopeSeries) and
// its MA engine (maEngine.ts smaSeries / emaSeries). It is the numerically
// precise "MA Slope & Curvature Inflection" engine driving the
// ma_slope_curve_* indicators. NaN is used everywhere the TS uses null.
//
// Do NOT wire the shared fMa / nanAware* helpers into the parity-critical SMA
// and EMA paths — those two families must match the reference exactly (EMA is
// seeded with the SMA of the first `period` values), so they are implemented
// locally here. Other MA families delegate to fMa.

// maSlopeConfig is the fully-resolved parameter set for the engine.
type maSlopeConfig struct {
	maType          string
	period          int
	slopeLookback   int
	measure         string  // "diff" | "regress" | "kalman"
	normalization   string  // "ma" | "atr"
	thresholdMode   string  // "mad" | "tstat"
	thresholdK      float64 // dead-zone half-width in slope-MAD units
	tCrit           float64 // t-statistic dead-zone half-width (tstat mode)
	confirmBars     int
	minBarsBetween  int
	detectCurvature bool
	trendFilter     string // "off" | "counter" | "with"
	atrLen          int
}

// maSlopeEvent is a detected inflection.
type maSlopeEvent struct {
	Idx     int
	Dir     string // "up" | "down"
	Kind    string // "slope" | "curvature"
	Slope   float64
	MaValue float64
}

// maSlopeResult is the per-bar output plus the merged event list.
type maSlopeResult struct {
	ma        []float64 // NaN = null
	slope     []float64 // normalized slope, NaN = null
	curvature []float64 // NaN = null
	events    []maSlopeEvent
	warmupIdx int
}

const (
	madWindow = 250
	madMin    = 60
	madStep   = 16
)

func finiteF(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

func nanSliceF(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	return out
}

// smaSeriesF — SMA(period): NaN for i < period-1; thereafter arithmetic mean of
// the last `period` values. Mirrors maEngine.ts smaSeries.
func smaSeriesF(values []float64, period int) []float64 {
	n := len(values)
	r := nanSliceF(n)
	if period < 1 {
		return r
	}
	sum := 0.0
	for i := 0; i < n; i++ {
		sum += values[i]
		if i >= period {
			sum -= values[i-period]
		}
		if i >= period-1 {
			r[i] = sum / float64(period)
		}
	}
	return r
}

// emaSeriesF — EMA seeded with the SMA of the first `period` values, then
// ema[i] = k*x[i] + (1-k)*ema[i-1], k = 2/(period+1). Indices 0..period-2 are
// NaN. Mirrors maEngine.ts emaSeries (SMA-seeded — a first-value seed will NOT
// reproduce the golden vectors).
func emaSeriesF(values []float64, period int) []float64 {
	n := len(values)
	r := nanSliceF(n)
	if period < 1 || n < period {
		return r
	}
	k := 2.0 / (float64(period) + 1.0)
	seed := 0.0
	for a := 0; a < period; a++ {
		seed += values[a]
	}
	s := seed / float64(period)
	r[period-1] = s
	for a := period; a < n; a++ {
		s = values[a]*k + s*(1-k)
		r[a] = s
	}
	return r
}

// maByTypeEngine is the line the named moving average draws, empty until its
// first reading as the indicator's own is (Charts' MA Slope reads its MA types
// so): SMA and EMA are computed here for exact parity, FRAMA from the bars'
// highs and lows (their midpoint, as frama(n) and Charts' FRAMA), and the rest
// by fMa. Until 2026-12 the slope read go-talib's warm-up zeros as an average
// of 0 (WMA, HMA, DEMA, TEMA, LSMA, SLSMA, TRIMA), and refused FRAMA.
func maByTypeEngine(closes, highs, lows []float64, period int, maType string) []float64 {
	switch maType {
	case "SMA":
		return smaSeriesF(closes, period)
	case "EMA":
		return emaSeriesF(closes, period)
	case "FRAMA":
		if len(highs) != len(closes) || len(lows) != len(closes) {
			highs, lows = closes, closes
		}
		v, _ := FRAMA(&OHLCV{Open: closes, High: highs, Low: lows, Close: closes, Volume: make([]float64, len(closes))},
			map[string]interface{}{"length": period})
		return v
	case "HMA":
		return frozenIsPrice(closes, blankFirst(fMa(closes, maType, period), hmaLookback(period)), hmaLookback(period)+1)
	case "SLSMA":
		return frozenIsPrice(closes, blankFirst(fMa(closes, maType, period), 2*(period-1)), 2*period-1)
	case "LSMA":
		return frozenIsPrice(closes, nanFillLeadingWarmup(fMa(closes, maType, period)), period)
	default:
		return nanFillLeadingWarmup(fMa(closes, maType, period))
	}
}

// frozenIsPrice makes an average the price itself on a bar whose window of `window` closes holds one price (E1: an
// average of a frozen price is the price). HMA's, LSMA's and SLSMA's running sums carry float noise there, a different
// last digit each bar, which a slope reads as movement: on a frozen price the t-statistic of that noise found turns
// that Charts' TypeScript, whose average holds one value, never did. Every other bar keeps its value to the bit.
func frozenIsPrice(closes, ma []float64, window int) []float64 {
	run := 0
	for i := range ma {
		if i > 0 && closes[i] == closes[i-1] && finiteF(closes[i]) {
			run++
		} else {
			run = 1
		}
		if run >= window && window > 0 && finiteF(ma[i]) {
			ma[i] = closes[i]
		}
	}
	return ma
}

// atrSeriesF — Wilder ATR(period) of the underlying bars; close-to-close TR
// fallback when highs/lows are absent. Causal (seeded from the first `period`
// TRs). Mirrors maSlope.ts atrSeries.
func atrSeriesF(closes, highs, lows []float64, period int) []float64 {
	n := len(closes)
	out := nanSliceF(n)
	hasHL := highs != nil && lows != nil && len(highs) == n && len(lows) == n
	atr := 0.0
	count := 0
	for i := 1; i < n; i++ {
		pc := closes[i-1]
		if !finiteF(pc) {
			continue
		}
		var tr float64
		if hasHL {
			tr = math.Max(highs[i]-lows[i], math.Max(math.Abs(highs[i]-pc), math.Abs(lows[i]-pc)))
		} else {
			tr = math.Abs(closes[i] - pc)
		}
		if !finiteF(tr) {
			continue
		}
		count++
		if count <= period {
			atr += (tr - atr) / float64(count) // simple mean while seeding
		} else {
			atr += (tr - atr) / float64(period) // Wilder smoothing
		}
		if count >= period && atr > 0 {
			out[i] = atr
		}
	}
	return out
}

// regressionSlopeF — per-window OLS slope of the MA plus the slope's
// t-statistic. Window w = max(5, L); both series NaN through warmup.
// Mirrors maSlope.ts regressionSlope.
func regressionSlopeF(ma []float64, L int) (b, t []float64) {
	n := len(ma)
	w := L
	if w < 5 {
		w = 5
	}
	b = nanSliceF(n)
	t = nanSliceF(n)
	sx := float64(w*(w-1)) / 2
	sxx := float64((w-1)*w*(2*w-1)) / 6
	denom := float64(w)*sxx - sx*sx
	if denom == 0 {
		return
	}
	sxxCentered := sxx - (sx*sx)/float64(w)
	for i := w - 1; i < n; i++ {
		sy, sxy := 0.0, 0.0
		cnt := 0
		for j := 0; j < w; j++ {
			y := ma[i-w+1+j]
			if !finiteF(y) {
				cnt = -1
				break
			}
			sy += y
			sxy += float64(j) * y
			cnt++
		}
		if cnt != w {
			continue
		}
		slope := (float64(w)*sxy - sx*sy) / denom
		b[i] = slope
		if w > 2 {
			intercept := (sy - slope*sx) / float64(w)
			sse := 0.0
			for j := 0; j < w; j++ {
				y := ma[i-w+1+j]
				resid := y - (intercept + slope*float64(j))
				sse += resid * resid
			}
			s2 := sse / float64(w-2)
			se := math.Sqrt(s2 / sxxCentered)
			switch {
			case se > 0:
				t[i] = slope / se
			case slope == 0:
				t[i] = 0
			case slope > 0:
				t[i] = 1e6
			default:
				t[i] = -1e6
			}
		}
	}
	return
}

// kalmanLogSlopeF — local-linear Kalman filter on log(MA) over the compacted
// series of finite positive MA values, returning the per-bar log-slope state.
// Mirrors maSlope.ts kalmanLogSlope.
func kalmanLogSlopeF(ma []float64, L int) []float64 {
	n := len(ma)
	out := nanSliceF(n)
	idxs := make([]int, 0, n)
	y := make([]float64, 0, n)
	for i := 0; i < n; i++ {
		v := ma[i]
		if finiteF(v) && v > 0 {
			idxs = append(idxs, i)
			y = append(y, math.Log(v))
		}
	}
	m := len(y)
	if m < 10 {
		return out
	}
	R := 0.0
	mean := 0.0
	for i := 1; i < m; i++ {
		mean += y[i] - y[i-1]
	}
	mean /= float64(m - 1)
	for i := 1; i < m; i++ {
		d := y[i] - y[i-1] - mean
		R += d * d
	}
	R = math.Max(R/math.Max(1, float64(m-2)), 1e-12)
	W := 2 * L
	if W < 5 {
		W = 5
	}
	ql := R / (float64(W) * float64(W))
	qs := R / (float64(W) * float64(W) * float64(W) * float64(W))
	l := y[0]
	s := 0.0
	P00, P01, P11 := R*10, 0.0, R
	burn := W
	if m-1 < burn {
		burn = m - 1
	}
	for k := 0; k < m; k++ {
		if k > 0 {
			lp := l + s
			P00p := P00 + 2*P01 + P11 + ql
			P01p := P01 + P11
			P11p := P11 + qs
			S := P00p + R
			K0 := P00p / S
			K1 := P01p / S
			innov := y[k] - lp
			l = lp + K0*innov
			s = s + K1*innov
			P00 = (1 - K0) * P00p
			P01 = (1 - K0) * P01p
			P11 = P11p - K1*P01p
		}
		if k >= burn {
			out[idxs[k]] = s
		}
	}
	return out
}

// medianInPlaceF sorts arr and returns its median (even count -> mean of the
// two middle values).
func medianInPlaceF(arr []float64) float64 {
	sort.Float64s(arr)
	n := len(arr)
	mid := n / 2
	if n%2 == 1 {
		return arr[mid]
	}
	return (arr[mid-1] + arr[mid]) / 2
}

// trailingMadF — MAD of the finite values in series[from..to). NaN if fewer than
// madMin. Mirrors maSlope.ts trailingMad.
func trailingMadF(series []float64, from, to int) float64 {
	start := from
	if start < 0 {
		start = 0
	}
	vals := make([]float64, 0, to-start)
	for i := start; i < to; i++ {
		v := series[i]
		if finiteF(v) {
			vals = append(vals, v)
		}
	}
	if len(vals) < madMin {
		return math.NaN()
	}
	med := medianInPlaceF(vals)
	for i := range vals {
		vals[i] = math.Abs(vals[i] - med)
	}
	return medianInPlaceF(vals)
}

type flipThreshold struct {
	kind  string // "mad" | "fixed"
	k     float64
	theta float64
}

// detectFlips — Schmitt-trigger state machine over `series`. Mirrors
// maSlope.ts detectFlips exactly, including the every-16-bar MAD refresh, the
// "initial adoption is not an event" rule, and the per-direction refractory
// clock that updates even when an emit is suppressed.
func detectFlips(series []float64, threshold flipThreshold, confirmBars, minBarsBetween int, emit func(idx int, dir string)) {
	n := len(series)
	thresholdK := 0.0
	if threshold.kind == "mad" {
		thresholdK = threshold.k
	}
	var theta float64
	switch {
	case threshold.kind == "fixed":
		theta = math.Abs(threshold.theta)
	case thresholdK == 0:
		theta = 0
	default:
		theta = math.NaN() // not enough history yet
	}
	nextMadAt := 0
	state := ""
	pendingDir := ""
	pendingCount := 0
	lastUp := math.Inf(-1)
	lastDown := math.Inf(-1)

	for i := 0; i < n; i++ {
		v := series[i]
		if !finiteF(v) {
			pendingDir = ""
			pendingCount = 0
			continue
		}
		if threshold.kind == "mad" && thresholdK != 0 && i >= nextMadAt {
			mad := trailingMadF(series, i-madWindow, i)
			if finiteF(mad) {
				theta = thresholdK * mad
			} else {
				theta = math.NaN()
			}
			nextMadAt = i + madStep
		}
		// With no usable theta yet, hold — no events until noise scale known.
		var dir string
		switch {
		case math.IsNaN(theta):
			dir = state
		case v > theta:
			dir = "up"
		case v < -theta:
			dir = "down"
		default:
			dir = state
		}

		if dir != "" && state == "" {
			state = dir // initial adoption — not an inflection
			continue
		}
		if dir != "" && dir != state {
			if pendingDir == dir {
				pendingCount++
			} else {
				pendingDir = dir
				pendingCount = 1
			}
			if pendingCount >= confirmBars {
				state = dir
				pendingDir = ""
				pendingCount = 0
				last := lastDown
				if dir == "up" {
					last = lastUp
				}
				if float64(i)-last >= float64(minBarsBetween) {
					emit(i, dir)
				}
				if dir == "up" {
					lastUp = float64(i)
				} else {
					lastDown = float64(i)
				}
			}
		} else {
			pendingDir = ""
			pendingCount = 0
		}
	}
}

// computeMaSlopeSeries is the Go port of maSlope.ts computeMaSlopeSeries.
func computeMaSlopeSeries(closes, highs, lows []float64, cfg maSlopeConfig) maSlopeResult {
	n := len(closes)
	L := cfg.slopeLookback
	if L < 1 {
		L = 1
	}

	var ma []float64
	if n >= 2 {
		ma = maByTypeEngine(closes, highs, lows, cfg.period, cfg.maType)
	} else {
		ma = nanSliceF(n)
	}

	// ── Per-bar absolute MA change (price units), by estimator ──
	needRegress := cfg.measure == "regress" || cfg.thresholdMode == "tstat"
	var regB, regT []float64
	if needRegress {
		regB, regT = regressionSlopeF(ma, L)
	}
	absSlope := nanSliceF(n)
	switch cfg.measure {
	case "regress":
		copy(absSlope, regB)
	case "kalman":
		kal := kalmanLogSlopeF(ma, L)
		for i := 0; i < n; i++ {
			sv, anchor := kal[i], ma[i]
			if finiteF(sv) && finiteF(anchor) && anchor > 0 {
				absSlope[i] = sv * anchor // log-slope -> price units
			}
		}
	default: // "diff"
		for i := L; i < n; i++ {
			cur, prev := ma[i], ma[i-L]
			if !finiteF(cur) || !finiteF(prev) {
				continue
			}
			absSlope[i] = (cur - prev) / float64(L)
		}
	}

	// ── Normalization: MA level (bps/bar) or ATR (% of ATR per bar) ──
	var atr []float64
	if cfg.normalization == "atr" {
		atr = atrSeriesF(closes, highs, lows, cfg.atrLen)
	}
	slope := nanSliceF(n)
	for i := 0; i < n; i++ {
		a := absSlope[i]
		if !finiteF(a) {
			continue
		}
		if cfg.normalization == "atr" {
			d := atr[i]
			if finiteF(d) && d > 0 {
				slope[i] = (a / d) * 100
			}
		} else {
			anchor := ma[i]
			if finiteF(anchor) && anchor > 0 {
				slope[i] = (a / anchor) * 10000
			}
		}
	}

	curvature := nanSliceF(n)
	for i := 1; i < n; i++ {
		a, b := slope[i], slope[i-1]
		if finiteF(a) && finiteF(b) {
			curvature[i] = a - b
		}
	}

	warmupIdx := -1
	for i := 0; i < n; i++ {
		if finiteF(slope[i]) {
			warmupIdx = i
			break
		}
	}

	events := make([]maSlopeEvent, 0)
	push := func(kind string) func(int, string) {
		return func(idx int, dir string) {
			sv := slope[idx]
			if !finiteF(sv) {
				sv = 0
			}
			mv := ma[idx]
			if !finiteF(mv) {
				mv = 0
			}
			events = append(events, maSlopeEvent{Idx: idx, Dir: dir, Kind: kind, Slope: sv, MaValue: mv})
		}
	}

	cb := cfg.confirmBars
	if cb < 1 {
		cb = 1
	}
	mbb := cfg.minBarsBetween
	if mbb < 0 {
		mbb = 0
	}

	if cfg.thresholdMode == "tstat" {
		detectFlips(regT, flipThreshold{kind: "fixed", theta: cfg.tCrit}, cb, mbb, push("slope"))
	} else {
		detectFlips(slope, flipThreshold{kind: "mad", k: cfg.thresholdK}, cb, mbb, push("slope"))
	}
	if cfg.detectCurvature {
		detectFlips(curvature, flipThreshold{kind: "mad", k: cfg.thresholdK}, cb, mbb, push("curvature"))
	}

	sort.SliceStable(events, func(i, j int) bool {
		if events[i].Idx != events[j].Idx {
			return events[i].Idx < events[j].Idx
		}
		return events[i].Kind < events[j].Kind // ties: curvature before slope
	})

	// ── Long-trend regime filter on slope events ──
	filtered := events
	if cfg.trendFilter == "counter" || cfg.trendFilter == "with" {
		longPeriod := n / 4
		if longPeriod < 20 {
			longPeriod = 20
		}
		if longPeriod > 200 {
			longPeriod = 200
		}
		longMa := smaSeriesF(closes, longPeriod)
		keep := func(e maSlopeEvent) bool {
			if e.Kind != "slope" {
				return true
			}
			if e.Idx-10 < 0 {
				return false
			}
			a, b := longMa[e.Idx], longMa[e.Idx-10]
			if !finiteF(a) || !finiteF(b) {
				return false // unclassifiable during warmup
			}
			longUp := a-b > 0
			withTrend := longUp
			if e.Dir != "up" {
				withTrend = !longUp
			}
			if cfg.trendFilter == "with" {
				return withTrend
			}
			return !withTrend
		}
		out := make([]maSlopeEvent, 0, len(events))
		for _, e := range events {
			if keep(e) {
				out = append(out, e)
			}
		}
		filtered = out
	}

	return maSlopeResult{ma: ma, slope: slope, curvature: curvature, events: filtered, warmupIdx: warmupIdx}
}
