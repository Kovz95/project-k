package indicator

// Similar Setups' features (one indicator library step 4 part 2, batch B): what the Similar Setups page and the Setups
// Screener describe each bar with, one column a feature (reit-viz/client/src/lib/similarSetupsAlgorithms.ts, which stays
// the door's fallback until the TypeScript maths is deleted).
//
// Each indicator a feature reads is the registry's own (a frozen price has no reading there, E1, as in an alert or on
// Charts): the moving averages, RSI, MACD, the Stochastic, Williams %R, CCI, MFI, the Ultimate Oscillator, Stoch RSI,
// EWO, ADX and the DIs, Aroon, ATR, Bollinger's bands, Donchian, the highs and lows of a window, skew, kurtosis, CMF,
// VWAP and OBV. What the page computed its own way stays its own, written here as it wrote it: returns, realised
// volatility and its volatility, drawdown and the days since a high or low, streaks and the share of up days, the
// regression of the log price (on the engine's own least-squares line), its Hurst estimate, TSI, z-scores, the
// correlation and beta with a benchmark, gaps, where a close sits in its bar, and its own HARSI and TVA.

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
)

// featureRegistry is the registry the features read their indicators from (one, made when first needed).
var featureRegistry = sync.OnceValue(NewDefaultRegistry)

// featureCtx is one series' bars and what has been computed on them.
type featureCtx struct {
	d       *OHLCV // the bars: a page without highs and lows sends its closes, without volume zeros
	closeD  *OHLCV // the closes as every price, with the volume
	c, h, l []float64
	o, v    []float64
	hasOpen bool      // the page had opens (its HARSI reads (H+L+C)/3 where it had none)
	bench   []float64 // the benchmark's closes on the same bars, or nil
	memo    map[string][]float64
}

// ind is a registry indicator's line on the bars (on the closes alone when closesOnly), NaN where it can't be computed:
// bars too few for its period (a go-talib panic, which the evaluator also turns into no reading) leave it empty.
func (f *featureCtx) ind(name string, closesOnly bool, p map[string]interface{}) []float64 {
	key := fmt.Sprint(name, closesOnly, p)
	if out, ok := f.memo[key]; ok {
		return out
	}
	d := f.d
	if closesOnly {
		d = f.closeD
	}
	var out []float64
	if fn, ok := featureRegistry().Get(name); ok {
		func() {
			defer func() { _ = recover() }()
			if r, err := fn(d, p); err == nil && len(r) == len(f.c) {
				out = r
			}
		}()
	}
	if out == nil {
		out = nanSeries(len(f.c))
	}
	f.memo[key] = out
	return out
}

// own memoises one of the page's own computations.
func (f *featureCtx) own(key string, make func() []float64) []float64 {
	if out, ok := f.memo[key]; ok {
		return out
	}
	out := make()
	f.memo[key] = out
	return out
}

func tp(n int) map[string]interface{} { return map[string]interface{}{"timeperiod": n} }

// ── The page's arithmetic on a reading ────────────────────────────────────────────────────────────────────────────────

// featDistToMA is close ÷ MA − 1, where the MA is above 0.
func featDistToMA(c, ma []float64) []float64 {
	out := nanSeries(len(c))
	for i := range c {
		if !math.IsNaN(ma[i]) && ma[i] > 0 {
			out[i] = c[i]/ma[i] - 1
		}
	}
	return out
}

// featSpread is a ÷ b − 1, where both are finite and b is above 0.
func featSpread(a, b []float64) []float64 {
	out := nanSeries(len(a))
	for i := range a {
		if finiteNum(a[i]) && finiteNum(b[i]) && b[i] > 0 {
			out[i] = a[i]/b[i] - 1
		}
	}
	return out
}

// featDiff is a − b, where both are finite.
func featDiff(a, b []float64) []float64 {
	out := nanSeries(len(a))
	for i := range a {
		if finiteNum(a[i]) && finiteNum(b[i]) {
			out[i] = a[i] - b[i]
		}
	}
	return out
}

// featOver is a ÷ c, where a is finite and c above 0 (ATR as a share of the close).
func featOver(a, c []float64) []float64 {
	out := nanSeries(len(a))
	for i := range a {
		if finiteNum(a[i]) && c[i] > 0 {
			out[i] = a[i] / c[i]
		}
	}
	return out
}

// ── The page's own computations ───────────────────────────────────────────────────────────────────────────────────────

// ssReturn is the simple return over period bars, where both prices are above 0.
func ssReturn(x []float64, period int) []float64 {
	out := nanSeries(len(x))
	for i := period; i < len(x); i++ {
		if prev := x[i-period]; prev > 0 && x[i] > 0 {
			out[i] = x[i]/prev - 1
		}
	}
	return out
}

// ssLogReturns is each bar's log return, where both prices are above 0.
func ssLogReturns(x []float64) []float64 {
	out := nanSeries(len(x))
	for i := 1; i < len(x); i++ {
		if x[i-1] > 0 && x[i] > 0 {
			out[i] = math.Log(x[i] / x[i-1])
		}
	}
	return out
}

// ssRealisedVol is the population σ of the last period log returns (lr) × √252, on a full window. Which windows are
// full is read from a count of finite returns; a full one is summed in the page's order, so the value is the page's.
func ssRealisedVol(lr []float64, period int) []float64 {
	n := len(lr)
	out := nanSeries(n)
	finite := make([]int32, n+1)
	for i, v := range lr {
		finite[i+1] = finite[i]
		if finiteNum(v) {
			finite[i+1]++
		}
	}
	for i := period; i < n; i++ {
		if int(finite[i+1]-finite[i-period+1]) < period {
			continue
		}
		w, count := lr[i-period+1:i+1], period
		m := sumInOrder(w) / float64(count)
		out[i] = math.Sqrt((sqDevInOrder(w, m) / float64(count)) * 252)
	}
	return out
}

// ssVolOfVol is the population σ of the 30-bar realised volatility (v) over 60 bars, on at least 30 of them.
func ssVolOfVol(v []float64) []float64 {
	n := len(v)
	out := nanSeries(n)
	for i := 60; i < n; i++ {
		s, count := 0.0, 0
		for c := i - 59; c <= i; c++ {
			if finiteNum(v[c]) {
				s += v[c]
				count++
			}
		}
		if count < 30 {
			continue
		}
		mean := s / float64(count)
		ss := 0.0
		for c := i - 59; c <= i; c++ {
			if finiteNum(v[c]) {
				d := v[c] - mean
				ss += d * d
			}
		}
		out[i] = math.Sqrt(ss / float64(count))
	}
	return out
}

// ssDistToExtreme is the close ÷ the window's high (or low) − 1, where both are above 0.
func ssDistToExtreme(c, ext []float64) []float64 {
	out := nanSeries(len(c))
	for i := range c {
		if finiteNum(ext[i]) && ext[i] > 0 && c[i] > 0 {
			out[i] = c[i]/ext[i] - 1
		}
	}
	return out
}

// sqDevInOrder: Σ (xs[k] − m)² added up from the first, as a plain loop from 0 adds it, four to a pass (sumInOrder).
func sqDevInOrder(xs []float64, m float64) float64 {
	ss := 0.0
	i := 0
	for ; i+4 <= len(xs); i += 4 {
		x := xs[i : i+4 : i+4]
		d0, d1, d2, d3 := x[0]-m, x[1]-m, x[2]-m, x[3]-m
		ss += d0 * d0
		ss += d1 * d1
		ss += d2 * d2
		ss += d3 * d3
	}
	for _, v := range xs[i:] {
		d := v - m
		ss += d * d
	}
	return ss
}

// ssDrawdown is the close ÷ its highest close so far − 1.
func ssDrawdown(x []float64) []float64 {
	out := nanSeries(len(x))
	peak := math.Inf(-1)
	for i, v := range x {
		if v > peak {
			peak = v
		}
		if peak > 0 && v > 0 {
			out[i] = v/peak - 1
		}
	}
	return out
}

// ssDaysSinceExtreme is how many bars ago the window's highest (or lowest) close was: the first of equal ones, and 0
// when none in the window beats the bar's own (which a NaN or infinite close never is: only finite closes count).
func ssDaysSinceExtreme(x []float64, period int, high bool) []float64 {
	n := len(x)
	out := nanSeries(n)
	if period < 1 {
		return out
	}
	beats := func(a, b float64) bool { return high && a > b || !high && a < b }
	// q: the bars that can still be the window's extreme, oldest first; of equal ones the earliest is kept, as the scan
	// keeps the first. Each bar is read twice at most, the window however long.
	q := make([]int, 0, n)
	head := 0
	for o := 0; o < n; o++ {
		if v := x[o]; finiteNum(v) {
			for len(q) > head && beats(v, x[q[len(q)-1]]) {
				q = q[:len(q)-1]
			}
			q = append(q, o)
		}
		for head < len(q) && q[head] <= o-period {
			head++
		}
		if o < period-1 {
			continue
		}
		idx := o
		if head < len(q) && beats(x[q[head]], x[o]) {
			idx = q[head]
		}
		out[o] = float64(o - idx)
	}
	return out
}

// ssDaysSinceAth is how many bars ago the highest close so far was.
func ssDaysSinceAth(x []float64) []float64 {
	out := nanSeries(len(x))
	if len(x) == 0 {
		return out
	}
	idx, best := 0, x[0]
	for i, v := range x {
		if v > best {
			best, idx = v, i
		}
		out[i] = float64(i - idx)
	}
	return out
}

// ssTSI is the True Strength Index as the page computes it: each EMA starts as the mean of its first length values,
// from its input's first finite one.
func ssTSI(x []float64, long, short int) []float64 {
	r := len(x)
	mom, absMom := nanSeries(r), nanSeries(r)
	for f := 1; f < r; f++ {
		mom[f] = x[f] - x[f-1]
		absMom[f] = math.Abs(mom[f])
	}
	dEma := func(seq []float64, length int) []float64 {
		out := nanSeries(r)
		k := 2 / (float64(length) + 1)
		start := -1
		for b := 0; b < r; b++ {
			if finiteNum(seq[b]) {
				start = b
				break
			}
		}
		if start < 0 || start+length > r {
			return out
		}
		acc := 0.0
		for b := start; b < start+length; b++ {
			acc += seq[b]
		}
		val := acc / float64(length)
		out[start+length-1] = val
		for b := start + length; b < r; b++ {
			val = seq[b]*k + val*(1-k)
			out[b] = val
		}
		return out
	}
	e2 := dEma(dEma(mom, long), short)
	a2 := dEma(dEma(absMom, long), short)
	out := nanSeries(r)
	for f := 0; f < r; f++ {
		if finiteNum(e2[f]) && finiteNum(a2[f]) && a2[f] != 0 {
			out[f] = 100 * (e2[f] / a2[f])
		}
	}
	return out
}

// ssLogRegression is the slope (per bar) and R² of the log close over the last period bars, on the engine's
// least-squares line, where every price in the window is above 0; R² is held to [0, 1] and has none when the window's
// log prices don't vary.
func ssLogRegression(x []float64, period int) (slope, r2 []float64) {
	n := len(x)
	slope, r2 = nanSeries(n), nanSeries(n)
	if period < 2 {
		return
	}
	logP := make([]float64, n)
	for i, v := range x {
		logP[i] = math.NaN()
		if v > 0 {
			logP[i] = math.Log(v)
		}
	}
	nans := nanCounts(logP)
	fit := newRegFit(period)
	for a := period - 1; a < n; a++ {
		if hasNaN(nans, a-period+1, a) {
			continue
		}
		ln := fit.line(logP[a-period+1 : a+1])
		slope[a] = ln.b
		if ln.ssy > 0 {
			r2[a] = math.Max(0, math.Min(1, ln.cov*ln.cov/(ln.varI*ln.ssy)))
		}
	}
	return
}

// ssHurst is the page's Hurst estimate (on the log returns lr): the slope of log σ(x[t] − x[t−lag]) on log lag, for lags 2 to 32 (up to half
// the window), over the window's log returns (at least 90% of them).
func ssHurst(lr []float64, period int) []float64 {
	n := len(lr)
	out := nanSeries(n)
	var lags []int
	for _, a := range []int{2, 4, 8, 16, 32} {
		if float64(a) <= float64(period)/2 {
			lags = append(lags, a)
		}
	}
	if len(lags) < 3 {
		return out
	}
	window := make([]float64, 0, period)
	diffs := make([]float64, 0, period)
	xs, ys := make([]float64, 0, len(lags)), make([]float64, 0, len(lags))
	for a := period; a < n; a++ {
		window = window[:0]
		for h := a - period + 1; h <= a; h++ {
			if finiteNum(lr[h]) {
				window = append(window, lr[h])
			}
		}
		if float64(len(window)) < float64(period)*0.9 {
			continue
		}
		xs, ys = xs[:0], ys[:0]
		for _, h := range lags {
			diffs = diffs[:0]
			for b := h; b < len(window); b++ {
				diffs = append(diffs, window[b]-window[b-h])
			}
			if len(diffs) < 5 {
				continue
			}
			sum := 0.0
			for _, d := range diffs {
				sum += d
			}
			mean := sum / float64(len(diffs))
			v := 0.0
			for _, d := range diffs {
				v += (d - mean) * (d - mean)
			}
			if sd := math.Sqrt(v / float64(len(diffs))); sd > 0 {
				xs = append(xs, math.Log(float64(h)))
				ys = append(ys, math.Log(sd))
			}
		}
		if len(xs) < 3 {
			continue
		}
		sx, sy := 0.0, 0.0
		for k := range xs {
			sx += xs[k]
		}
		for k := range ys {
			sy += ys[k]
		}
		mx, my := sx/float64(len(xs)), sy/float64(len(ys))
		num, den := 0.0, 0.0
		for k := range xs {
			num += (xs[k] - mx) * (ys[k] - my)
			den += (xs[k] - mx) * (xs[k] - mx)
		}
		if den > 0 {
			out[a] = num / den
		}
	}
	return out
}

// ssUpDayRatio is the share of the last period bars that closed above the bar before.
func ssUpDayRatio(x []float64, period int) []float64 {
	n := len(x)
	up := make([]float64, n)
	for a := 1; a < n; a++ {
		if x[a] > x[a-1] {
			up[a] = 1
		}
	}
	out := nanSeries(n)
	acc := 0.0
	for a := 1; a < n; a++ {
		acc += up[a]
		if a > period {
			acc -= up[a-period]
		}
		if a >= period {
			out[a] = acc / float64(period)
		}
	}
	return out
}

// ssStreak is how many bars in a row have closed above (or below) the bar before.
func ssStreak(x []float64, up bool) []float64 {
	out := make([]float64, len(x))
	run := 0.0
	for o := 1; o < len(x); o++ {
		if (up && x[o] > x[o-1]) || (!up && x[o] < x[o-1]) {
			run++
		} else {
			run = 0
		}
		out[o] = run
	}
	return out
}

// ssRollingMean is the mean of the finite values among the last 20 (a running sum, as the page keeps it).
func ssRollingMean20(vals []float64) []float64 {
	n := len(vals)
	out := nanSeries(n)
	acc, count := 0.0, 0
	for l := 0; l < n; l++ {
		if finiteNum(vals[l]) {
			acc += vals[l]
			count++
		}
		if l >= 20 && finiteNum(vals[l-20]) {
			acc -= vals[l-20]
			count--
		}
		if l >= 19 && count > 0 {
			out[l] = acc / float64(count)
		}
	}
	return out
}

// ssAvgGap is the mean overnight gap (open ÷ the close before − 1) over 20 bars.
func ssAvgGap(o, c []float64) []float64 {
	gap := nanSeries(len(c))
	for l := 1; l < len(c); l++ {
		if c[l-1] > 0 && o[l] > 0 {
			gap[l] = o[l]/c[l-1] - 1
		}
	}
	return ssRollingMean20(gap)
}

// ssCloseLocation is the mean over 20 bars of where each close sits in its bar, −1 at the low to 1 at the high.
func ssCloseLocation(h, l, c []float64) []float64 {
	clv := nanSeries(len(c))
	for s := range c {
		if rng := h[s] - l[s]; rng > 0 {
			clv[s] = (c[s] - l[s] - (h[s] - c[s])) / rng
		}
	}
	return ssRollingMean20(clv)
}

// ssRollZ is the z-score of the bar's value among the window's values above 0 (half of them at least).
func ssRollZ(x []float64, period int) []float64 {
	n := len(x)
	out := nanSeries(n)
	for i := period - 1; i < n; i++ {
		s, ss, count := 0.0, 0.0, 0
		for u := i - period + 1; u <= i; u++ {
			if m := x[u]; m > 0 {
				s += m
				ss += m * m
				count++
			}
		}
		if float64(count) < float64(period)/2 {
			continue
		}
		mean := s / float64(count)
		if variance := ss/float64(count) - mean*mean; variance > 0 {
			out[i] = (x[i] - mean) / math.Sqrt(variance)
		}
	}
	return out
}

// ssAdvRatio is the 20-bar mean volume ÷ the 60-bar mean − 1 (running sums, as the page keeps them).
func ssAdvRatio(x []float64, shortN, longN int) []float64 {
	r := len(x)
	out := nanSeries(r)
	s, l := 0.0, 0.0
	for i := 0; i < r; i++ {
		s += x[i]
		l += x[i]
		if i >= shortN {
			s -= x[i-shortN]
		}
		if i >= longN {
			l -= x[i-longN]
		}
		if i >= longN-1 {
			sm, lm := s/float64(shortN), l/float64(longN)
			if lm > 0 {
				out[i] = sm/lm - 1
			}
		}
	}
	return out
}

// ssOBVSlope is OBV's change over period bars ÷ the larger of its two ends (at least 1). OBV is the registry's, counted
// from 0 on the first bar as the page counts it.
func ssOBVSlope(obv []float64, period int) []float64 {
	n := len(obv)
	out := nanSeries(n)
	if n == 0 || !finiteNum(obv[0]) {
		return out
	}
	base := obv[0]
	for l := period; l < n; l++ {
		s, c := obv[l-period]-base, obv[l]-base
		if finiteNum(s) && finiteNum(c) {
			u := max(math.Abs(s), math.Abs(c), 1)
			out[l] = (c - s) / u
		}
	}
	return out
}

// ssMFI is the registry's MFI, except on a window with under 1 of money flow: TA-Lib reads 0 there, and the page read its
// own ratio (100 where nothing flowed out, as on a page with no volume).
func ssMFI(f *featureCtx, period int) []float64 {
	m := f.ind("mfi", false, tp(period))
	n := len(f.c)
	out := append([]float64(nil), m...)
	pos, neg := make([]float64, n), make([]float64, n)
	prev := 0.0
	for u := 0; u < n; u++ {
		typ := (f.h[u] + f.l[u] + f.c[u]) / 3
		if u > 0 {
			if mf := typ * f.v[u]; typ > prev {
				pos[u] = mf
			} else if typ < prev {
				neg[u] = mf
			}
		}
		prev = typ
	}
	for u := period; u < n; u++ {
		if !finiteNum(out[u]) {
			continue
		}
		p, q := 0.0, 0.0
		for h := u - period + 1; h <= u; h++ {
			p += pos[h]
			q += neg[h]
		}
		if p+q >= 1 {
			continue
		}
		if q == 0 {
			out[u] = 100
		} else {
			out[u] = 100 - 100/(1+p/q)
		}
	}
	return out
}

// ssVWAPDist is (close − VWAP) ÷ close, VWAP being the registry's over 20 bars of closes, where the window traded.
func ssVWAPDist(c, v, vwap []float64, period int) []float64 {
	n := len(c)
	out := nanSeries(n)
	vol := 0.0
	for o := 0; o < n; o++ {
		vol += v[o]
		if o >= period {
			vol -= v[o-period]
		}
		if o >= period-1 && vol > 0 && finiteNum(vwap[o]) {
			out[o] = (c[o] - vwap[o]) / c[o]
		}
	}
	return out
}

// ssRollCorr is the correlation of two series over the window's bars where both are finite (half of them at least).
func ssRollCorr(a, b []float64, period int) []float64 {
	r := len(a)
	out := nanSeries(r)
	for o := period - 1; o < r; o++ {
		sa, sb, sab, saa, sbb, count := 0.0, 0.0, 0.0, 0.0, 0.0, 0
		for h := o - period + 1; h <= o; h++ {
			y, g := a[h], b[h]
			if !finiteNum(y) || !finiteNum(g) {
				continue
			}
			sa += y
			sb += g
			sab += y * g
			saa += y * y
			sbb += g * g
			count++
		}
		if float64(count) < float64(period)/2 {
			continue
		}
		cnt := float64(count)
		cov := cnt*sab - sa*sb
		if d := math.Sqrt((cnt*saa - sa*sa) * (cnt*sbb - sb*sb)); d > 0 {
			out[o] = cov / d
		}
	}
	return out
}

// ssRollBeta is the beta of the asset's returns on the benchmark's over the window (half of it at least).
func ssRollBeta(asset, bench []float64, period int) []float64 {
	r := len(asset)
	out := nanSeries(r)
	for o := period - 1; o < r; o++ {
		sb, sa, sbb, sab, count := 0.0, 0.0, 0.0, 0.0, 0
		for f := o - period + 1; f <= o; f++ {
			d, h := bench[f], asset[f]
			if !finiteNum(d) || !finiteNum(h) {
				continue
			}
			sb += d
			sa += h
			sbb += d * d
			sab += d * h
			count++
		}
		if float64(count) < float64(period)/2 {
			continue
		}
		cnt := float64(count)
		if denom := cnt*sbb - sb*sb; denom > 0 {
			out[o] = (cnt*sab - sb*sa) / denom
		}
	}
	return out
}

// ── The page's HARSI (its own: the RSI of the bar's average price, halved toward the bar before, and candles on the
// RSIs of the closes, highs and lows) ──────────────────────────────────────────────────────────────────────────────────

func ssHarsiRsiCentered(x []float64, length int) []float64 {
	u := len(x)
	out := nanSeries(u)
	if u < 2 || length < 1 {
		return out
	}
	gain, loss, count := 0.0, 0.0, 0
	lf := float64(length)
	value := func() float64 {
		if loss == 0 {
			return 100 - 50
		}
		return 100 - 100/(1+gain/loss) - 50
	}
	for e := 1; e < u; e++ {
		d := x[e] - x[e-1]
		g, l := 0.0, 0.0
		if d > 0 {
			g = d
		}
		if d < 0 {
			l = -d
		}
		if count < length {
			gain += g
			loss += l
			count++
			if count == length {
				gain /= lf
				loss /= lf
				out[e] = value()
			}
		} else {
			gain = (gain*(lf-1) + g) / lf
			loss = (loss*(lf-1) + l) / lf
			out[e] = value()
		}
	}
	return out
}

// ssHarsiSmaNull is the mean of the last period values, where all of them are there (a running sum, as the page keeps it).
func ssHarsiSmaNull(x []float64, period int) []float64 {
	out := nanSeries(len(x))
	if period < 1 {
		return out
	}
	sum, count := 0.0, 0
	ring := make([]float64, period)
	for i := range ring {
		ring[i] = math.NaN()
	}
	for s := range x {
		if e := ring[s%period]; !math.IsNaN(e) {
			sum -= e
			count--
		}
		v := x[s]
		ring[s%period] = v
		if !math.IsNaN(v) {
			sum += v
			count++
		}
		if count == period {
			out[s] = sum / float64(period)
		}
	}
	return out
}

type ssHarsiLines struct{ rsi, haClose, stochK, stochKD []float64 }

func ssHarsi(f *featureCtx) ssHarsiLines {
	const candleLength, candleSmoothing, rsiLength, stochLength, smoothK, smoothD, stochFit = 14, 1, 7, 14, 3, 3, 80.0
	c, h, l := f.c, f.h, f.l
	m := len(c)
	src := make([]float64, m)
	for o := 0; o < m; o++ {
		open := (h[o] + l[o] + c[o]) / 3
		if f.hasOpen {
			open = f.o[o]
		}
		src[o] = (open + h[o] + l[o] + c[o]) / 4
	}
	base := ssHarsiRsiCentered(src, rsiLength)
	rsi := nanSeries(m)
	prev := math.NaN()
	for s, e := range base {
		if math.IsNaN(e) {
			prev = math.NaN()
			continue
		}
		if math.IsNaN(prev) {
			prev = e
		} else {
			prev = (prev + e) / 2
		}
		rsi[s] = prev
	}
	cClose, cHigh, cLow := ssHarsiRsiCentered(c, candleLength), ssHarsiRsiCentered(h, candleLength), ssHarsiRsiCentered(l, candleLength)
	haClose, haOpen := nanSeries(m), nanSeries(m)
	for o := 0; o < m; o++ {
		fc := cClose[o]
		if math.IsNaN(fc) {
			continue
		}
		openVal := fc
		if o > 0 && !math.IsNaN(cClose[o-1]) {
			openVal = cClose[o-1]
		}
		hi, lo := cHigh[o], cLow[o]
		if math.IsNaN(hi) || math.IsNaN(lo) {
			continue
		}
		haC := (openVal + max(hi, lo) + min(hi, lo) + fc) / 4
		var haO float64
		if o == 0 || math.IsNaN(haOpen[o-1]) || math.IsNaN(haClose[o-1]) {
			haO = (openVal + fc) / 2
		} else {
			haO = (haOpen[o-1]*candleSmoothing + haClose[o-1]) / (candleSmoothing + 1)
		}
		haOpen[o], haClose[o] = haO, haC
	}
	// %K: the RSI's place in its last stochLength values, centred, its mean over smoothK, fitted to ±stochFit.
	raw := nanSeries(m)
	for t := stochLength - 1; t < m; t++ {
		hi, lo, ok := math.Inf(-1), math.Inf(1), true
		for k := 0; k < stochLength; k++ {
			a := rsi[t-k]
			if math.IsNaN(a) {
				ok = false
				break
			}
			if a > hi {
				hi = a
			}
			if a < lo {
				lo = a
			}
		}
		if !ok {
			continue
		}
		v := 50.0
		if rng := hi - lo; rng > 0 {
			v = ((rsi[t] - lo) / rng) * 100
		}
		raw[t] = v - 50
	}
	stochK := ssHarsiSmaNull(raw, smoothK)
	for i, e := range stochK {
		if !math.IsNaN(e) {
			stochK[i] = (e / 100) * stochFit
		}
	}
	stochD := ssHarsiSmaNull(stochK, smoothD)
	stochKD := nanSeries(m)
	for i := range stochK {
		if !math.IsNaN(stochK[i]) && !math.IsNaN(stochD[i]) {
			stochKD[i] = stochK[i] - stochD[i]
		}
	}
	return ssHarsiLines{rsi: rsi, haClose: haClose, stochK: stochK, stochKD: stochKD}
}

// ── The page's TVA (its own: a WMA − SMA oscillator and the volume behind its rises and falls) ───────────────────────

type ssTVALines struct{ os, bull, bear []float64 }

func ssTVAWma(x []float64, period int) []float64 {
	c := len(x)
	out := nanSeries(c)
	if period <= 0 || c == 0 {
		return out
	}
	denom := float64(period*(period+1)) / 2
	for r := period - 1; r < c; r++ {
		n, ok := 0.0, true
		for t := 0; t < period; t++ {
			v := x[r-(period-1-t)]
			if !finiteNum(v) {
				ok = false
				break
			}
			n += v * float64(t+1)
		}
		if ok {
			out[r] = n / denom
		}
	}
	return out
}

func ssTVASma(x []float64, period int) []float64 {
	c := len(x)
	out := nanSeries(c)
	if period <= 0 || c == 0 {
		return out
	}
	u, r := 0.0, 0
	for n := 0; n < c; n++ {
		if s := x[n]; finiteNum(s) {
			u += s
			r++
		}
		if n >= period {
			if t := x[n-period]; finiteNum(t) {
				u -= t
				r--
			}
		}
		if n >= period-1 && r == period {
			out[n] = u / float64(period)
		}
	}
	return out
}

func ssTVA(c, v []float64, length, smooth int) ssTVALines {
	r := len(c)
	os, bull, bear := nanSeries(r), nanSeries(r), nanSeries(r)
	if r == 0 {
		return ssTVALines{os, bull, bear}
	}
	w, s := ssTVAWma(c, length), ssTVASma(c, length)
	for i := 0; i < r; i++ {
		if finiteNum(w[i]) && finiteNum(s[i]) {
			os[i] = w[i] - s[i]
		}
	}
	upVol, downVol := make([]float64, r), make([]float64, r)
	for i := 1; i < r; i++ {
		change, a := v[i]-v[i-1], v[i]
		if finiteNum(a) && finiteNum(change) {
			if change > 0 {
				upVol[i] = a
			} else if change < 0 {
				downVol[i] = a
			}
		}
	}
	upSm, downSm := ssTVASma(upVol, smooth), ssTVASma(downVol, smooth)
	risingBull, risingBear, decliningBull, decliningBear := nanSeries(r), nanSeries(r), nanSeries(r), nanSeries(r)
	prevOr0 := func(x []float64, i int) float64 {
		if i > 0 && finiteNum(x[i-1]) {
			return x[i-1]
		}
		return 0
	}
	for i := 0; i < r; i++ {
		n := os[i]
		a, x := 0.0, 0.0
		if finiteNum(upSm[i]) {
			a = upSm[i]
		}
		if finiteNum(downSm[i]) {
			x = downSm[i]
		}
		t, vv, j, q := prevOr0(risingBull, i), prevOr0(risingBear, i), prevOr0(decliningBull, i), prevOr0(decliningBear, i)
		if !finiteNum(n) {
			continue
		}
		rBull, rBear, dBull, dBear := 0.0, 0.0, 0.0, 0.0
		if n > 0 {
			rBull, dBull = t+a, j-x
		} else if n < 0 {
			rBear, dBear = vv+a, q-x
		}
		risingBull[i], risingBear[i], decliningBull[i], decliningBear[i] = rBull, rBear, dBull, dBear
		bull[i] = rBull + dBear
		bear[i] = rBear + dBull
	}
	return ssTVALines{os, bull, bear}
}

// ── The features ──────────────────────────────────────────────────────────────────────────────────────────────────────

func featMA(name string, period int, closesOnly bool, key string) func(f *featureCtx) []float64 {
	return func(f *featureCtx) []float64 {
		return featDistToMA(f.c, f.ind(name, closesOnly, map[string]interface{}{key: period}))
	}
}

func (f *featureCtx) rsi(n int) []float64 { return f.ind("rsi", false, tp(n)) }

// lr is the closes' log returns; benchLr the benchmark's.
func (f *featureCtx) lr() []float64 {
	return f.own("lr", func() []float64 { return ssLogReturns(f.c) })
}
func (f *featureCtx) benchLr() []float64 {
	return f.own("benchLr", func() []float64 { return ssLogReturns(f.bench) })
}

// vol is the realised volatility over period bars.
func (f *featureCtx) vol(period int) []float64 {
	return f.own(fmt.Sprint("vol", period), func() []float64 { return ssRealisedVol(f.lr(), period) })
}

func (f *featureCtx) harsi() ssHarsiLines {
	l := f.own("harsi.rsi", func() []float64 {
		h := ssHarsi(f)
		f.memo["harsi.haClose"], f.memo["harsi.stochK"], f.memo["harsi.stochKD"] = h.haClose, h.stochK, h.stochKD
		return h.rsi
	})
	return ssHarsiLines{rsi: l, haClose: f.memo["harsi.haClose"], stochK: f.memo["harsi.stochK"], stochKD: f.memo["harsi.stochKD"]}
}

func (f *featureCtx) tva() ssTVALines {
	os := f.own("tva.os", func() []float64 {
		t := ssTVA(f.c, f.v, 15, 3)
		f.memo["tva.bull"], f.memo["tva.bear"] = t.bull, t.bear
		return t.os
	})
	return ssTVALines{os: os, bull: f.memo["tva.bull"], bear: f.memo["tva.bear"]}
}

func (f *featureCtx) regression() (slope, r2 []float64) {
	s := f.own("reg.slope", func() []float64 {
		s, r := ssLogRegression(f.c, 60)
		f.memo["reg.r2"] = r
		return s
	})
	return s, f.memo["reg.r2"]
}

// frozen20 says which bars' last 20 closes are one price (E1's rule, as bb_percent_b reads it).
func (f *featureCtx) frozen20() []bool {
	key := "frozen20"
	if _, ok := f.memo[key]; !ok {
		run := frozenRun(frozenInput, f.closeD, map[string]interface{}{})
		col := make([]float64, len(run))
		for i, r := range run {
			if r >= 20 {
				col[i] = 1
			}
		}
		f.memo[key] = col
	}
	col := f.memo[key]
	out := make([]bool, len(col))
	for i, v := range col {
		out[i] = v == 1
	}
	return out
}

// bands are Bollinger's bands of the closes, 20 bars and 2 deviations, on the population deviation (as the page drew
// them). TA-Lib's running variance leaves a frozen window a deviation of about 1e-8 of the price: the width there is
// 0, a frozen price's deviation, and %B has no reading (E1, as bb_percent_b).
func (f *featureCtx) bands() (upper, middle, lower []float64) {
	p := func(kind string) map[string]interface{} {
		return map[string]interface{}{"timeperiod": 20, "std_dev": 2.0, "type": kind}
	}
	return f.ind("bbands", true, p("upper")), f.ind("bbands", true, p("middle")), f.ind("bbands", true, p("lower"))
}

func (f *featureCtx) benchOr(make func() []float64) []float64 {
	if f.bench == nil {
		return nanSeries(len(f.c))
	}
	return make()
}

var setupFeatureFuncs = map[string]func(f *featureCtx) []float64{
	// MA distance
	"smaDist20":    featMA("sma", 20, false, "timeperiod"),
	"smaDist50":    featMA("sma", 50, false, "timeperiod"),
	"smaDist100":   featMA("sma", 100, false, "timeperiod"),
	"smaDist200":   featMA("sma", 200, false, "timeperiod"),
	"emaDist20":    featMA("ema", 20, false, "timeperiod"),
	"emaDist50":    featMA("ema", 50, false, "timeperiod"),
	"emaDist100":   featMA("ema", 100, false, "timeperiod"),
	"emaDist200":   featMA("ema", 200, false, "timeperiod"),
	"wmaDist50":    featMA("wma", 50, false, "timeperiod"),
	"hmaDist50":    featMA("hma", 50, false, "timeperiod"),
	"hmaDist200":   featMA("hma", 200, false, "timeperiod"),
	"kamaDist50":   featMA("kama", 50, false, "length"),
	"t3Dist50":     featMA("t3", 50, true, "length"),
	"almaDist50":   featMA("alma", 50, false, "timeperiod"),
	"framaDist50":  featMA("frama", 50, false, "length"),
	"linregDist50": featMA("lsma", 50, false, "length"),
	// MA spread
	"spread_sma20_50": func(f *featureCtx) []float64 {
		return featSpread(f.ind("sma", false, tp(20)), f.ind("sma", false, tp(50)))
	},
	"spread_sma50_200": func(f *featureCtx) []float64 {
		return featSpread(f.ind("sma", false, tp(50)), f.ind("sma", false, tp(200)))
	},
	"spread_ema12_26": func(f *featureCtx) []float64 {
		return featSpread(f.ind("ema", false, tp(12)), f.ind("ema", false, tp(26)))
	},
	// Trend
	"dist52wHigh": func(f *featureCtx) []float64 {
		return ssDistToExtreme(f.c, f.ind("highest", true, map[string]interface{}{"length": 252}))
	},
	"dist52wLow": func(f *featureCtx) []float64 {
		return ssDistToExtreme(f.c, f.ind("lowest", true, map[string]interface{}{"length": 252}))
	},
	"drawdown":         func(f *featureCtx) []float64 { return ssDrawdown(f.c) },
	"daysSince52wHigh": func(f *featureCtx) []float64 { return ssDaysSinceExtreme(f.c, 252, true) },
	"daysSince52wLow":  func(f *featureCtx) []float64 { return ssDaysSinceExtreme(f.c, 252, false) },
	"daysSinceAth":     func(f *featureCtx) []float64 { return ssDaysSinceAth(f.c) },
	// Momentum
	"ret5":     func(f *featureCtx) []float64 { return ssReturn(f.c, 5) },
	"ret10":    func(f *featureCtx) []float64 { return ssReturn(f.c, 10) },
	"ret20":    func(f *featureCtx) []float64 { return f.own("ret20", func() []float64 { return ssReturn(f.c, 20) }) },
	"ret63":    func(f *featureCtx) []float64 { return ssReturn(f.c, 63) },
	"ret126":   func(f *featureCtx) []float64 { return ssReturn(f.c, 126) },
	"ret252":   func(f *featureCtx) []float64 { return ssReturn(f.c, 252) },
	"momAccel": func(f *featureCtx) []float64 { return featDiff(ssReturn(f.c, 20), ssReturn(f.c, 60)) },
	"roc5":     func(f *featureCtx) []float64 { return f.ind("roc", false, tp(5)) },
	"roc10":    func(f *featureCtx) []float64 { return f.ind("roc", false, tp(10)) },
	"roc20":    func(f *featureCtx) []float64 { return f.ind("roc", false, tp(20)) },
	"roc60":    func(f *featureCtx) []float64 { return f.ind("roc", false, tp(60)) },
	"roc120":   func(f *featureCtx) []float64 { return f.ind("roc", false, tp(120)) },
	// Oscillator
	"rsi7":            func(f *featureCtx) []float64 { return f.rsi(7) },
	"rsi14":           func(f *featureCtx) []float64 { return f.rsi(14) },
	"rsi21":           func(f *featureCtx) []float64 { return f.rsi(21) },
	"rsiSpread_14_50": func(f *featureCtx) []float64 { return featDiff(f.rsi(14), f.rsi(50)) },
	"stoch_k14": func(f *featureCtx) []float64 {
		return f.ind("stoch_k", false, map[string]interface{}{"fast_k_period": 14, "slow_k_period": 3, "slow_d_period": 3})
	},
	"stoch_d14": func(f *featureCtx) []float64 {
		return f.ind("stoch_d", false, map[string]interface{}{"fast_k_period": 14, "slow_k_period": 3, "slow_d_period": 3})
	},
	"stochRsi14": func(f *featureCtx) []float64 {
		return f.ind("stoch_rsi_k", false, map[string]interface{}{"timeperiod": 14, "fast_k_period": 14, "fast_d_period": 1})
	},
	"williamsR14": func(f *featureCtx) []float64 { return f.ind("willr", false, tp(14)) },
	"cci20":       func(f *featureCtx) []float64 { return f.ind("cci", false, tp(20)) },
	"mfi14":       func(f *featureCtx) []float64 { return ssMFI(f, 14) },
	"tsi":         func(f *featureCtx) []float64 { return ssTSI(f.c, 25, 13) },
	"ultOsc": func(f *featureCtx) []float64 {
		return f.ind("ult_osc", false, map[string]interface{}{"period1": 7, "period2": 14, "period3": 28})
	},
	"ewo_5_35": func(f *featureCtx) []float64 {
		return f.ind("ewo", false, map[string]interface{}{"sma1_length": 5, "sma2_length": 35, "source": "HL2", "use_percent": false})
	},
	"macd_line": func(f *featureCtx) []float64 {
		return f.ind("macd_line", false, map[string]interface{}{"fast": 12, "slow": 26, "signal": 9})
	},
	"macd_signal": func(f *featureCtx) []float64 {
		return f.ind("macd_signal", false, map[string]interface{}{"fast": 12, "slow": 26, "signal": 9})
	},
	"macd_hist": func(f *featureCtx) []float64 {
		return f.ind("macd_histogram", false, map[string]interface{}{"fast": 12, "slow": 26, "signal": 9})
	},
	// Trend (directional)
	"adx14":          func(f *featureCtx) []float64 { return f.ind("adx", false, tp(14)) },
	"plusDI14":       func(f *featureCtx) []float64 { return f.ind("plus_di", false, tp(14)) },
	"minusDI14":      func(f *featureCtx) []float64 { return f.ind("minus_di", false, tp(14)) },
	"aroonUp25":      func(f *featureCtx) []float64 { return f.ind("aroon_up", false, tp(25)) },
	"aroonDown25":    func(f *featureCtx) []float64 { return f.ind("aroon_down", false, tp(25)) },
	"aroonOsc25":     func(f *featureCtx) []float64 { return f.ind("aroon_osc", false, tp(25)) },
	"linreg_slope60": func(f *featureCtx) []float64 { s, _ := f.regression(); return s },
	"linreg_r2_60":   func(f *featureCtx) []float64 { _, r := f.regression(); return r },
	"hurst100":       func(f *featureCtx) []float64 { return ssHurst(f.lr(), 100) },
	// Volatility
	"vol30":         func(f *featureCtx) []float64 { return f.vol(30) },
	"vol90":         func(f *featureCtx) []float64 { return f.vol(90) },
	"volOfVol60":    func(f *featureCtx) []float64 { return ssVolOfVol(f.vol(30)) },
	"atrPct14":      func(f *featureCtx) []float64 { return featOver(f.ind("atr", false, tp(14)), f.c) },
	"atrPctClose14": func(f *featureCtx) []float64 { return featOver(f.ind("atr", true, tp(14)), f.c) },
	"bbWidth20": func(f *featureCtx) []float64 {
		u, m, l := f.bands()
		frozen := f.frozen20()
		out := nanSeries(len(f.c))
		for i := range out {
			if finiteNum(u[i]) && finiteNum(l[i]) && finiteNum(m[i]) && m[i] != 0 {
				out[i] = (u[i] - l[i]) / m[i]
				if frozen[i] {
					out[i] = 0
				}
			}
		}
		return out
	},
	// Range / channel
	"bbPctB20": func(f *featureCtx) []float64 {
		u, _, l := f.bands()
		frozen := f.frozen20()
		out := nanSeries(len(f.c))
		for i := range out {
			if !frozen[i] && finiteNum(u[i]) && finiteNum(l[i]) && u[i] != l[i] {
				out[i] = (f.c[i] - l[i]) / (u[i] - l[i])
			}
		}
		return out
	},
	"keltnerPct": func(f *featureCtx) []float64 {
		mid, a := f.ind("ema", false, tp(20)), f.ind("atr", false, tp(14))
		out := nanSeries(len(f.c))
		for i := range out {
			if finiteNum(mid[i]) && finiteNum(a[i]) && a[i] != 0 {
				out[i] = (f.c[i] - mid[i]) / (2 * a[i])
			}
		}
		return out
	},
	"donchianPct20": func(f *featureCtx) []float64 {
		return f.ind("donchian_position", false, map[string]interface{}{"length": 20})
	},
	// Distribution
	"skew60":          func(f *featureCtx) []float64 { return f.ind("skew", false, tp(60)) },
	"kurt60":          func(f *featureCtx) []float64 { return f.ind("kurtosis", false, tp(60)) },
	"upDayRatio60":    func(f *featureCtx) []float64 { return ssUpDayRatio(f.c, 60) },
	"upStreak":        func(f *featureCtx) []float64 { return ssStreak(f.c, true) },
	"downStreak":      func(f *featureCtx) []float64 { return ssStreak(f.c, false) },
	"avgGap20":        func(f *featureCtx) []float64 { return ssAvgGap(f.o, f.c) },
	"closeLocValue20": func(f *featureCtx) []float64 { return ssCloseLocation(f.h, f.l, f.c) },
	// Volume
	"volumeZ20":      func(f *featureCtx) []float64 { return ssRollZ(f.v, 20) },
	"obvSlope60":     func(f *featureCtx) []float64 { return ssOBVSlope(f.ind("obv", false, map[string]interface{}{}), 60) },
	"cmf20":          func(f *featureCtx) []float64 { return f.ind("cmf", false, tp(20)) },
	"advRatio_20_60": func(f *featureCtx) []float64 { return ssAdvRatio(f.v, 20, 60) },
	"vwapDist20": func(f *featureCtx) []float64 {
		return ssVWAPDist(f.c, f.v, f.ind("vwap", true, tp(20)), 20)
	},
	// Cross-sectional (against the benchmark, the record's extra column)
	"relStr20": func(f *featureCtx) []float64 {
		return f.benchOr(func() []float64 {
			return featDiff(f.own("ret20", func() []float64 { return ssReturn(f.c, 20) }), ssReturn(f.bench, 20))
		})
	},
	"relStr63": func(f *featureCtx) []float64 {
		return f.benchOr(func() []float64 { return featDiff(ssReturn(f.c, 63), ssReturn(f.bench, 63)) })
	},
	"ratioVsBench": func(f *featureCtx) []float64 {
		return f.benchOr(func() []float64 {
			out := nanSeries(len(f.c))
			for r := range out {
				if finiteNum(f.bench[r]) && f.bench[r] > 0 {
					out[r] = f.c[r] / f.bench[r]
				}
			}
			return out
		})
	},
	"rollCorr60Bench": func(f *featureCtx) []float64 {
		return f.benchOr(func() []float64 { return ssRollCorr(f.lr(), f.benchLr(), 60) })
	},
	"rollBeta60Bench": func(f *featureCtx) []float64 {
		return f.benchOr(func() []float64 { return ssRollBeta(f.lr(), f.benchLr(), 60) })
	},
	// The page's HARSI and TVA
	"harsi_rsi":        func(f *featureCtx) []float64 { return f.harsi().rsi },
	"harsi_haClose":    func(f *featureCtx) []float64 { return f.harsi().haClose },
	"harsi_stochK":     func(f *featureCtx) []float64 { return f.harsi().stochK },
	"harsi_stochKD":    func(f *featureCtx) []float64 { return f.harsi().stochKD },
	"tva_os":           func(f *featureCtx) []float64 { return f.tva().os },
	"tva_bullPressure": func(f *featureCtx) []float64 { return f.tva().bull },
	"tva_bearPressure": func(f *featureCtx) []float64 { return f.tva().bear },
}

// SetupFeatureNames lists the features setup_features computes, sorted.
func SetupFeatureNames() []string {
	out := make([]string, 0, len(setupFeatureFuncs))
	for k := range setupFeatureFuncs {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// SetupFeatures is the record function setup_features: one column a feature, in the order keys (comma-separated)
// names them. A page without highs and lows sends its closes for them, without volume zeros, and without opens its
// closes with has_open=false; the benchmark's closes on the same bars are extra (the cross-sectional features have
// no reading without them).
func SetupFeatures(data *OHLCV, params map[string]interface{}, extra []float64) ([]float64, int, error) {
	keys := strings.Split(paramString(params, "keys", ""), ",")
	n := data.Len()
	f := &featureCtx{
		d: data, c: data.Close, h: data.High, l: data.Low, o: data.Open, v: data.Volume,
		closeD:  &OHLCV{Open: data.Close, High: data.Close, Low: data.Close, Close: data.Close, Volume: data.Volume},
		hasOpen: paramBool(params, "has_open", true),
		memo:    map[string][]float64{},
	}
	if extra != nil {
		if len(extra) != n {
			return nil, 0, fmt.Errorf("setup_features: the benchmark has %d bars, the series %d", len(extra), n)
		}
		f.bench = extra
	}
	cols := make([][]float64, 0, len(keys))
	for _, k := range keys {
		fn, ok := setupFeatureFuncs[strings.TrimSpace(k)]
		if !ok {
			return nil, 0, fmt.Errorf("setup_features: no feature %q", strings.TrimSpace(k))
		}
		col := fn(f)
		if len(col) != n {
			col = nanSeries(n)
		}
		cols = append(cols, col)
	}
	rows, width := barRows(cols...)
	return rows, width, nil
}
