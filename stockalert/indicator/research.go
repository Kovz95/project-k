package indicator

import (
	"errors"
	"fmt"
	"math"
)

// The research pages' own indicators (reit-viz/docs/one-indicator-library-plan.md step 4 part 2, choice L1): what viz's
// research computed with TypeScript of its own, now here, so a research page, Charts and the alerts read one library.
// Each is a record function: one row a bar, several numbers of one computation, read through viz's door
// (reit-viz/client/src/lib/engine/charts.ts). They aren't in the Registry, so no alert reads them; the research
// pages and their nightly jobs do.

// barRows lays out cols, each a value a bar, as one row a bar.
func barRows(cols ...[]float64) ([]float64, int) {
	width := len(cols)
	if width == 0 {
		return nil, 0
	}
	n := len(cols[0])
	rows := make([]float64, n*width)
	for i := 0; i < n; i++ {
		for k, c := range cols {
			rows[i*width+k] = c[i]
		}
	}
	return rows, width
}

func finiteNum(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// chartsHACandles are Charts' HARSI's price Heikin-Ashi candles (lib/harsi.ts heikinAshi): the open taken as the
// previous close (viz's series often have none; the first bar's own close), close = (open + high + low + close) / 4,
// open = the previous candle's (open + close) / 2 (the first bar's (open + close) / 2), high and low the bar's own
// widened to the candle's body. Each EMA-smoothed over candleSmoothing bars when above 1, as Charts smooths them.
func chartsHACandles(data *OHLCV, candleSmoothing int) (haO, haH, haL, haC []float64) {
	n := data.Len()
	haO, haH, haL, haC = make([]float64, n), make([]float64, n), make([]float64, n), make([]float64, n)
	for i := 0; i < n; i++ {
		open := data.Close[i]
		if i > 0 {
			open = data.Close[i-1]
		}
		haC[i] = (open + data.High[i] + data.Low[i] + data.Close[i]) / 4
		if i == 0 {
			haO[i] = (open + data.Close[i]) / 2
		} else {
			haO[i] = (haO[i-1] + haC[i-1]) / 2
		}
		haH[i] = max(data.High[i], haO[i], haC[i])
		haL[i] = min(data.Low[i], haO[i], haC[i])
	}
	if candleSmoothing > 1 {
		haO, haH, haL, haC = chartsEMA(haO, candleSmoothing), chartsEMA(haH, candleSmoothing), chartsEMA(haL, candleSmoothing), chartsEMA(haC, candleSmoothing)
	}
	return haO, haH, haL, haC
}

// HARSIChartsCandles: Charts' HARSI's price Heikin-Ashi candles, the ones the research pages' "HA flip" reads (not the
// HARSI candles Charts draws, which are of the RSI line). Rows: open, high, low, close. Params: candle_smoothing (1 =
// off).
func HARSIChartsCandles(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	o, h, l, c := chartsHACandles(data, paramInt(params, "candle_smoothing", 1))
	rows, width := barRows(o, h, l, c)
	return rows, width, nil
}

// LineHAColors: the colour of Heikin-Ashi candles drawn on a line itself (open = its previous value, close = its
// value), as Charts colours its HARSI candles (lib/harsi.ts harsiCandleColors): 1 green, 0 red, none until the line
// has two values; a tie keeps the colour. The line is the bars' close. Rows: the colour.
func LineHAColors(data *OHLCV, _ map[string]interface{}, _ []float64) ([]float64, int, error) {
	rows, width := barRows(chartsHARSIColors(data.Close))
	return rows, width, nil
}

// HARSIChartsRsiLive: HARSI's RSI (raw, 0 to 100) on a longer frame's bar still in progress, on each of the shorter
// bars (lib/harsiDeciles.ts liveWeeklyRsi): extra gives each bar its period (a week's number, 0, 1, …, the same on
// every bar of one week). The periods' bars are the bars' own: the last close, the highest high, the lowest low. On
// each bar, the period so far is a Heikin-Ashi close (the previous period's close + the high and low so far + the
// bar's close, over 4) one Wilder step on from the last completed period's RSI state (Charts' HARSI RSI, unsmoothed
// candles). On a period's last bar it is that period's RSI. A frozen price has no reading (E1, as harsi_charts_rsi on
// the periods' bars): the period so far and the timeperiod before it all alike. Params: timeperiod (14).
func HARSIChartsRsiLive(data *OHLCV, params map[string]interface{}, extra []float64) ([]float64, int, error) {
	n := data.Len()
	if len(extra) != n {
		return nil, 0, errors.New("harsi_charts_rsi_live needs each bar's period (extra)")
	}
	p := paramInt(params, "timeperiod", 14)
	if p < 1 {
		return nil, 0, fmt.Errorf("harsi_charts_rsi_live timeperiod must be at least 1, got %d", p)
	}
	// The periods' bars, and the period of each bar.
	periodOf := make([]int, n)
	var wC, wH, wL []float64
	for i := 0; i < n; i++ {
		if i == 0 || extra[i] != extra[i-1] {
			wC, wH, wL = append(wC, data.Close[i]), append(wH, data.High[i]), append(wL, data.Low[i])
		} else {
			k := len(wC) - 1
			wC[k] = data.Close[i]
			if data.High[i] > wH[k] {
				wH[k] = data.High[i]
			}
			if data.Low[i] < wL[k] {
				wL[k] = data.Low[i]
			}
		}
		periodOf[i] = len(wC) - 1
	}
	w := len(wC)
	// Completed Heikin-Ashi closes, open = the previous period's close (the first its own).
	ha := make([]float64, w)
	for k := 0; k < w; k++ {
		open := wC[0]
		if k > 0 {
			open = wC[k-1]
		}
		ha[k] = (open + wH[k] + wL[k] + wC[k]) / 4
	}
	// Wilder's averages after each period, NaN before the seed and from a gap on.
	pf := float64(p)
	ag, al := nanSeries(w), nanSeries(w)
	if w >= p+1 {
		var sg, sl float64
		seeded := true
		for i := 1; i <= p; i++ {
			d := ha[i] - ha[i-1]
			if !finiteNum(d) {
				seeded = false
				break
			}
			if d > 0 {
				sg += d
			}
			if d < 0 {
				sl += -d
			}
		}
		if seeded {
			g, l := sg/pf, sl/pf
			ag[p], al[p] = g, l
			for i := p + 1; i < w; i++ {
				d := ha[i] - ha[i-1]
				if !finiteNum(d) {
					break
				}
				gain, loss := 0.0, 0.0
				if d > 0 {
					gain = d
				}
				if d < 0 {
					loss = -d
				}
				g = (g*(pf-1) + gain) / pf
				l = (l*(pf-1) + loss) / pf
				ag[i], al[i] = g, l
			}
		}
	}
	// How many periods, ending at each, are alike (E1's frozen run on the periods' bars, whose open is their close).
	run := make([]int, w)
	for k := 0; k < w; k++ {
		if !finiteNum(wH[k]) || !finiteNum(wL[k]) || !finiteNum(wC[k]) {
			continue
		}
		run[k] = 1
		if k > 0 && run[k-1] > 0 && wH[k] == wH[k-1] && wL[k] == wL[k-1] && wC[k] == wC[k-1] {
			run[k] = run[k-1] + 1
		}
	}
	out := nanSeries(n)
	k, hi, lo := -1, math.Inf(-1), math.Inf(1)
	for i := 0; i < n; i++ {
		if periodOf[i] != k {
			k, hi, lo = periodOf[i], math.Inf(-1), math.Inf(1)
		}
		if data.High[i] > hi {
			hi = data.High[i]
		}
		if data.Low[i] < lo {
			lo = data.Low[i]
		}
		if k < 1 {
			continue
		}
		g0, l0 := ag[k-1], al[k-1]
		if !finiteNum(g0) || !finiteNum(l0) {
			continue
		}
		c := data.Close[i]
		if run[k-1] >= p && hi == wH[k-1] && lo == wL[k-1] && c == wC[k-1] {
			continue // the period so far and the p before it are alike: no reading (E1)
		}
		d := (wC[k-1]+hi+lo+c)/4 - ha[k-1]
		gain, loss := 0.0, 0.0
		if d > 0 {
			gain = d
		}
		if d < 0 {
			loss = -d
		}
		g := (g0*(pf-1) + gain) / pf
		l := (l0*(pf-1) + loss) / pf
		if l == 0 {
			out[i] = 100
		} else {
			out[i] = 100 - 100/(1+g/l)
		}
	}
	rows, width := barRows(out)
	return rows, width, nil
}

// TVA: the TVA optimizer's oscillator (lib/tva.ts tvaCompute). The volume-weighted average of the close over length
// bars less its simple average (a window with a missing close or volume, or a negative volume, has none; with no
// volume at all the two are equal), that line's EMA over smo bars (restarted after a gap), and envelopes mult
// population deviations of the line over length bars either side of it, each EMA-smoothed likewise. Rows: the line,
// its EMA, the upper and lower envelopes, their EMAs (bull and bear pressure). Params: length (15), smo (3), mult (5).
func TVA(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	n := data.Len()
	length, smo, mult := paramInt(params, "length", 15), paramInt(params, "smo", 3), paramFloat(params, "mult", 5)
	if length < 1 {
		return nil, 0, fmt.Errorf("tva length must be at least 1, got %d", length)
	}
	// Written straight into the rows, with one column beside them: a dozen series of their own, and the collector's
	// work on them, cost more than the sums (WebAssembly's collector most of all).
	c, v := data.Close, data.Volume
	const w = 6
	rows := make([]float64, n*w)
	raw := make([]float64, n)
	lf := float64(length)
	unreadable := func(i int) bool { return !finiteNum(c[i]) || !finiteNum(v[i]) || v[i] < 0 }
	bad := 0 // bars in the window a window can't read (a missing close or volume, a negative volume)
	for i := 0; i < n; i++ {
		raw[i] = math.NaN()
		if unreadable(i) {
			bad++
		}
		if i >= length && unreadable(i-length) {
			bad--
		}
		if i < length-1 || bad > 0 {
			continue
		}
		// The sums run left to right, as Charts' TypeScript adds them.
		a := i - length + 1
		volPriceSum, volSum, smaSum := tvaSums(c[a:i+1], v[a:i+1])
		sma := smaSum / lf
		vwma := sma
		if volSum > 0 {
			vwma = volPriceSum / volSum
		}
		raw[i] = vwma - sma
	}
	gaps := 0 // values of raw in the window that aren't finite
	for i := 0; i < n; i++ {
		r := rows[i*w : i*w+w : i*w+w]
		r[0], r[2], r[3] = raw[i], math.NaN(), math.NaN()
		if !finiteNum(raw[i]) {
			gaps++
		}
		if i >= length && !finiteNum(raw[i-length]) {
			gaps--
		}
		if i < 2*length-2 || gaps > 0 {
			continue
		}
		sum, sum2 := sumAndSquares(raw[i-length+1 : i+1])
		mean := sum / lf
		sigma := math.Sqrt(math.Max(0, sum2/lf-mean*mean))
		r[2] = raw[i] + mult*sigma
		r[3] = raw[i] - mult*sigma
	}
	// The three EMAs (chartsEMA's: a missing value has none and starts it again; smo 1 or less copies).
	ema := func(from, to int) {
		if smo <= 1 {
			for i := 0; i < n; i++ {
				rows[i*w+to] = rows[i*w+from]
			}
			return
		}
		k := 2 / (float64(smo) + 1)
		prev, seeded := 0.0, false
		for i := 0; i < n; i++ {
			x := rows[i*w+from]
			if !finiteNum(x) {
				rows[i*w+to], seeded = math.NaN(), false
				continue
			}
			if !seeded {
				prev, seeded = x, true
			} else {
				prev = x*k + prev*(1-k)
			}
			rows[i*w+to] = prev
		}
	}
	ema(0, 1)
	ema(2, 4)
	ema(3, 5)
	return rows, w, nil
}

// The flags of an MA Slope bar (ma_slope_series' fourth column).
const (
	maSlopeTurnUp   = 1 // the slope turned up
	maSlopeTurnDown = 2
	maSlopeBendUp   = 4 // the curvature turned up
	maSlopeBendDown = 8
)

// MASlopeSeries: the MA Slope engine's whole reading in one call (lib/maSlope.ts computeMaSlopeSeries, the engine
// ma_slope_curve_* read): the average, its normalised slope, the slope's change, and each bar's turns as flags (1 the
// slope turned up, 2 down, 4 the curvature turned up, 8 down; after the trend filter). Rows: those four. Params as
// ma_slope_curve_*.
func MASlopeSeries(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, 0, err
	}
	src := resolveInput(data, params)
	res := computeMaSlopeSeries(src, data.High, data.Low, parseMaSlopeConfig(params))
	flags := make([]float64, len(src))
	for _, e := range res.events {
		if e.Idx < 0 || e.Idx >= len(flags) {
			continue
		}
		switch {
		case e.Kind == "slope" && e.Dir == "up":
			flags[e.Idx] += maSlopeTurnUp
		case e.Kind == "slope":
			flags[e.Idx] += maSlopeTurnDown
		case e.Dir == "up":
			flags[e.Idx] += maSlopeBendUp
		default:
			flags[e.Idx] += maSlopeBendDown
		}
	}
	rows, width := barRows(res.ma, res.slope, res.curvature, flags)
	return rows, width, nil
}

// trendHighsLows: the highs and lows the Trend Template reads, or the closes when any bar lacks one (Charts' rule).
func trendHighsLows(data *OHLCV) (highs, lows []float64) {
	c := data.Close
	if len(data.High) != len(c) || len(data.Low) != len(c) || len(c) == 0 {
		return c, c
	}
	for i := range c {
		if !finiteNum(data.High[i]) || !finiteNum(data.Low[i]) {
			return c, c
		}
	}
	return data.High, data.Low
}

// TrendTemplateParts: what the Trend Template's grade reads on each bar (lib/trendTemplate.ts gradeTrendTemplate), on
// the frame's averages: the fast, middle and slow simple averages of the close, and the 52-week low and high (from
// the highs and lows, or the closes when the bars lack them; none before a full year). trend_template counts the
// criteria from the same numbers. Rows: those five. Params: frame ('daily', 'weekly' or 'monthly').
func TrendTemplateParts(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	_, f, err := TrendTemplateFrame(params)
	if err != nil {
		return nil, 0, err
	}
	c := data.Close
	highs, lows := trendHighsLows(data)
	low52, high52 := slidingMin(lows, f.year), slidingMax(highs, f.year)
	for i := 0; i < len(c) && i+1 < f.year; i++ {
		low52[i], high52[i] = math.NaN(), math.NaN()
	}
	rows, width := barRows(chartsSMA(c, f.fast), chartsSMA(c, f.mid), chartsSMA(c, f.slow), low52, high52)
	return rows, width, nil
}

// HARSICharts is Charts' whole HARSI in one pass, for the research pages that read several of its lines (the HARSI
// optimizer reads every one): width 7 = harsi_charts_rsi, harsi_charts_k, harsi_charts_d with their settings, and the
// price Heikin-Ashi candles' open, high, low and close (harsi_charts_candles). The three lines are the registry's to the
// bit, E1 included (the same frozen windows): computed apart they built the candles four times, and the engine's calls
// cost more than the TypeScript's single pass did.
func HARSICharts(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	simple, err := chartsHARSIRsiType(params)
	if err != nil {
		return nil, 0, err
	}
	period, cs := paramInt(params, "timeperiod", 14), paramInt(params, "candle_smoothing", 1)
	stochLength := paramInt(params, "stoch_length", 14)
	rsi := chartsHARSI(data, period, cs, paramFloat(params, "scale", 80), simple)
	haO, haH, haL, haC := chartsHACandles(data, cs)
	k, d := chartsHARSIStochOn(haH, haL, haC, stochLength, paramInt(params, "smooth_k", 3), paramInt(params, "smooth_d", 3))
	// E1 as the registry applies it (frozenRules: open, high, low and close; the RSI's window and the stochastic's).
	run := frozenRun(frozenOHLC, data, params)
	wr, ws := max(period+1, 2), max(stochLength+1, 2)
	for i, r := range run {
		if r >= wr {
			rsi[i] = math.NaN()
		}
		if r >= ws {
			k[i], d[i] = math.NaN(), math.NaN()
		}
	}
	rows, width := barRows(rsi, k, d, haO, haH, haL, haC)
	return rows, width, nil
}

// tvaSums: Σ c·v, Σ v and Σ c over a window, each added up from the first as a plain loop adds them, four to a pass
// (window.go's reason: WebAssembly pays for each pass and each bounds check); v is as long as c.
func tvaSums(c, v []float64) (cv, sv, sc float64) {
	v = v[:len(c)]
	for len(c) >= 4 {
		cv += c[0] * v[0]
		sv += v[0]
		sc += c[0]
		cv += c[1] * v[1]
		sv += v[1]
		sc += c[1]
		cv += c[2] * v[2]
		sv += v[2]
		sc += c[2]
		cv += c[3] * v[3]
		sv += v[3]
		sc += c[3]
		c, v = c[4:], v[4:]
	}
	for k, x := range c {
		cv += x * v[k]
		sv += v[k]
		sc += x
	}
	return cv, sv, sc
}

// sumAndSquares: Σ x and Σ x², each added up from the first, four to a pass.
func sumAndSquares(xs []float64) (s, s2 float64) {
	for len(xs) >= 4 {
		s += xs[0]
		s2 += xs[0] * xs[0]
		s += xs[1]
		s2 += xs[1] * xs[1]
		s += xs[2]
		s2 += xs[2] * xs[2]
		s += xs[3]
		s2 += xs[3] * xs[3]
		xs = xs[4:]
	}
	for _, x := range xs {
		s += x
		s2 += x * x
	}
	return s, s2
}
