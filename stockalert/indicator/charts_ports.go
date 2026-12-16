package indicator

import (
	"fmt"
	"math"
	"strings"
)

// Indicators ported from viz's Charts (reit-viz/docs/indicator-set-parity-plan.md step 8, choice B1), so the Scanner and
// alerts can read what Charts draws. Each must give Charts' own numbers (reit-viz/client/src/lib/quantIndicators.ts):
// stockalert/expr/testdata/indicator_parity.json holds Charts' line for each, and indicator_parity_test.go fails where
// the two part. Each reads its input (`input=`, default the close) and only bars up to the one it is read on.

// bollingerSample: Charts' Bollinger statistics for %B and bandwidth (quantIndicators.ts bollingerStats): the SMA basis
// and the sample σ (÷ period − 1) over period bars, NaN where the window holds a NaN. Charts' Bollinger Bands, and the
// engine's bbands, use the population σ: these bands are √(n/(n−1)) wider, 2.6% at 20 bars.
func bollingerSample(x []float64, period int) (mean, sd []float64) {
	n := len(x)
	mean, sd = make([]float64, n), make([]float64, n)
	for i := range x {
		mean[i], sd[i] = math.NaN(), math.NaN()
		if i < period-1 {
			continue
		}
		sum := 0.0
		for j := i - period + 1; j <= i; j++ {
			sum += x[j]
		}
		m := sum / float64(period)
		ss := 0.0
		for j := i - period + 1; j <= i; j++ {
			ss += (x[j] - m) * (x[j] - m)
		}
		if !math.IsNaN(ss) {
			mean[i], sd[i] = m, math.Sqrt(ss/float64(period-1))
		}
	}
	return mean, sd
}

func bollingerParams(params map[string]interface{}, name string) (int, float64, error) {
	period := paramInt(params, "timeperiod", 20)
	if period < 3 {
		return 0, 0, fmt.Errorf("%s timeperiod must be >= 3, got %d", name, period)
	}
	return period, paramFloat(params, "std_dev", 2.0), nil
}

// BBPercentB: where the input sits between its Bollinger Bands, (x − lower) ÷ (upper − lower): 0 on the lower band, 1 on
// the upper, beyond them outside. The bands are the SMA ± std_dev sample σ (see bollingerSample). Params: timeperiod
// (20), std_dev (2), input. No reading where the bands touch.
func BBPercentB(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, mult, err := bollingerParams(params, "bb_percent_b")
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	mean, sd := bollingerSample(x, period)
	out := make([]float64, len(x))
	for i := range out {
		out[i] = math.NaN()
		if span := 2 * mult * sd[i]; span > 0 {
			out[i] = (x[i] - (mean[i] - mult*sd[i])) / span
		}
	}
	return out, nil
}

// BBWidth: the Bollinger Bands' width as a percent of the basis, 2 × std_dev × σ ÷ |basis| × 100, on the same bands as
// bb_percent_b. Params: timeperiod (20), std_dev (2), input. No reading on a basis of 0.
func BBWidth(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, mult, err := bollingerParams(params, "bb_width")
	if err != nil {
		return nil, err
	}
	mean, sd := bollingerSample(resolveInput(data, params), period)
	out := make([]float64, len(mean))
	for i := range out {
		out[i] = math.NaN()
		if m := math.Abs(mean[i]); m > 1e-12 {
			out[i] = 2 * mult * sd[i] / m * 100
		}
	}
	return out, nil
}

// Drawdown: percent below the highest input of the last timeperiod bars (252), the bar itself included: 0 at the high,
// negative below it. Fewer bars than that at the start: the highest of those there are, as Charts draws it.
func Drawdown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window := paramInt(params, "timeperiod", 252)
	if window < 2 {
		return nil, fmt.Errorf("drawdown timeperiod must be >= 2, got %d", window)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if math.IsNaN(x[i]) {
			continue
		}
		hi := math.Inf(-1)
		for j := max(0, i-window+1); j <= i; j++ {
			if !math.IsNaN(x[j]) && x[j] > hi {
				hi = x[j]
			}
		}
		if hi > 0 {
			out[i] = (x[i]/hi - 1) * 100
		}
	}
	return out, nil
}

// pathOf: the sum of the absolute bar-to-bar changes over the period ending at i (period changes), or NaN.
func pathOf(x []float64, i, period int) float64 {
	path := 0.0
	for j := i - period + 1; j <= i; j++ {
		d := x[j] - x[j-1]
		if math.IsNaN(d) {
			return math.NaN()
		}
		path += math.Abs(d)
	}
	return path
}

// EfficiencyRatio: Kaufman's efficiency ratio, the net move over timeperiod bars (20) ÷ the path it took (the sum of the
// bar-to-bar moves): 1 a straight line, near 0 noise. Params: timeperiod, input. No reading on a flat path.
func EfficiencyRatio(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	if period < 2 {
		return nil, fmt.Errorf("efficiency_ratio timeperiod must be >= 2, got %d", period)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < period {
			continue
		}
		path := pathOf(x, i, period)
		if path > 0 {
			out[i] = math.Abs(x[i]-x[i-period]) / path
		}
	}
	return out, nil
}

// VHF: the Vertical Horizontal Filter, the range of the input over timeperiod bars (28) ÷ the sum of its bar-to-bar
// moves over them: high when the move is a trend, low in a range. Params: timeperiod, input. No reading on a flat path.
func VHF(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 28)
	if period < 2 {
		return nil, fmt.Errorf("vhf timeperiod must be >= 2, got %d", period)
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < period {
			continue
		}
		path := pathOf(x, i, period)
		if !(path > 0) {
			continue
		}
		hi, lo := math.Inf(-1), math.Inf(1)
		for j := i - period + 1; j <= i; j++ {
			hi = math.Max(hi, x[j])
			lo = math.Min(lo, x[j])
		}
		out[i] = (hi - lo) / path
	}
	return out, nil
}

// windowOf: the input's timeperiod bars ending at i, false when one is NaN.
func windowOf(x []float64, i, window int, buf []float64) ([]float64, bool) {
	buf = buf[:0]
	for j := i - window + 1; j <= i; j++ {
		if math.IsNaN(x[j]) {
			return buf, false
		}
		buf = append(buf, x[j])
	}
	return buf, true
}

func statWindow(params map[string]interface{}, name string, least int) (int, error) {
	window := paramInt(params, "timeperiod", 63)
	if window < least {
		return 0, fmt.Errorf("%s timeperiod must be >= %d, got %d", name, least, window)
	}
	return window, nil
}

// rankInWindow: Charts' rolling percentile rank (quantIndicators.ts rollPctRank, the engine's percent_rank without
// smoothing): the share of the window's other bars at or below the bar itself, 0–100. NaN where the window has one.
func rankInWindow(x []float64, window int) []float64 {
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		below, ok := 0, true
		for j := i - window + 1; j <= i; j++ {
			if math.IsNaN(x[j]) {
				ok = false
				break
			}
			if x[j] <= x[i] {
				below++
			}
		}
		if ok {
			out[i] = float64(below-1) / float64(window-1) * 100
		}
	}
	return out
}

// MinMaxNorm: where the input sits in its range over the last timeperiod bars (63), (x − low) ÷ (high − low) × 100:
// 0 at the window's low, 100 at its high. Charts' Min-Max Normalize. No reading on a flat window.
func MinMaxNorm(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "minmax_norm", 2)
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		lo, hi := math.Inf(1), math.Inf(-1)
		for _, v := range w {
			lo, hi = math.Min(lo, v), math.Max(hi, v)
		}
		if hi > lo {
			out[i] = (x[i] - lo) / (hi - lo) * 100
		}
	}
	return out, nil
}

// IQRPosition: where the input sits against its window's quartiles (63 bars), (x − Q1) ÷ (Q3 − Q1) × 100: 0 at Q1, 100
// at Q3, unclamped; Tukey's fences sit at −150 and 250. Quartiles by linear interpolation. Charts' IQR Position.
func IQRPosition(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "iqr_position", 5)
	if err != nil {
		return nil, err
	}
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		q1, q3 := percentileOf(w, 25, "linear"), percentileOf(w, 75, "linear")
		if iqr := q3 - q1; iqr > 0 {
			out[i] = (x[i] - q1) / iqr * 100
		}
	}
	return out, nil
}

// RankROC: how far the input's percentile rank in its window (timeperiod, 63) moved over lookback bars (10), in rank
// points (−100 to 100). Charts' Rank Rate-of-Change.
func RankROC(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "rank_roc", 5)
	if err != nil {
		return nil, err
	}
	lookback := paramInt(params, "lookback", 10)
	if lookback < 1 {
		return nil, fmt.Errorf("rank_roc lookback must be >= 1, got %d", lookback)
	}
	rank := rankInWindow(resolveInput(data, params), window)
	out := make([]float64, len(rank))
	for i := range rank {
		out[i] = math.NaN()
		if i >= lookback {
			out[i] = rank[i] - rank[i-lookback] // NaN while either has none
		}
	}
	return out, nil
}

// PctlDispersion: the width between the window's upper (90) and lower (10) percentiles, as a percent of its median;
// the raw width when the median isn't above 0. A volatility measure one spike can't stretch. Charts' Percentile
// Dispersion. Params: timeperiod (63), upper, lower, input.
func PctlDispersion(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "pctl_dispersion", 5)
	if err != nil {
		return nil, err
	}
	clamp := func(p float64) float64 { return math.Max(0, math.Min(100, p)) }
	upper, lower := clamp(paramFloat(params, "upper", 90)), clamp(paramFloat(params, "lower", 10))
	x := resolveInput(data, params)
	out := make([]float64, len(x))
	buf := make([]float64, 0, window)
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 {
			continue
		}
		w, ok := windowOf(x, i, window, buf)
		if !ok {
			continue
		}
		width := percentileOf(w, upper, "linear") - percentileOf(w, lower, "linear")
		if med := percentileOf(w, 50, "linear"); med > 0 {
			out[i] = width / med * 100
		} else {
			out[i] = width
		}
	}
	return out, nil
}

// BandPersistence: how many bars in a row the input has sat in the top or bottom pct (20) of its window (timeperiod,
// 63) by percentile rank, signed: +N in the top band, −N in the bottom, 0 in between. Charts' Band Persistence. A run
// counts back only over the bars loaded: on an alert, about 280 daily bars less the window.
func BandPersistence(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "band_persistence", 5)
	if err != nil {
		return nil, err
	}
	pct := paramFloat(params, "pct", 20)
	rank := rankInWindow(resolveInput(data, params), window)
	out := make([]float64, len(rank))
	run, prev := 0, 0
	for i, rk := range rank {
		out[i] = math.NaN()
		if math.IsNaN(rk) {
			run, prev = 0, 0
			continue
		}
		state := 0
		if rk <= pct {
			state = -1
		} else if rk >= 100-pct {
			state = 1
		}
		switch {
		case state != 0 && state == prev:
			run++
		case state == 0:
			run = 0
		default:
			run = 1
		}
		prev = state
		out[i] = float64(state * run)
	}
	return out, nil
}

// logOrRaw: Charts' choice for its regression statistics (quantIndicators.ts logOrRaw): the log of the series when
// every value is above 0, else the series itself. Made over the whole series given, as Charts makes it over the
// whole history it draws: on prices it is always the log.
func logOrRaw(x []float64) ([]float64, bool) {
	for _, v := range x {
		if !math.IsNaN(v) && !(v > 0) {
			out := make([]float64, len(x))
			copy(out, x)
			return out, false
		}
	}
	out := make([]float64, len(x))
	for i, v := range x {
		out[i] = math.Log(v) // NaN stays NaN
	}
	return out, true
}

func noNaN(x []float64, from, to int) bool {
	for j := from; j <= to; j++ {
		if math.IsNaN(x[j]) {
			return false
		}
	}
	return true
}

func regWindow(params map[string]interface{}, name string, def, least int) (int, error) {
	window := paramInt(params, "timeperiod", def)
	if window < least {
		return 0, fmt.Errorf("%s timeperiod must be >= %d, got %d", name, least, window)
	}
	return window, nil
}

// regLine: Charts' least-squares line of the window ending at i against bar number (computeRegSlope and
// computeRegResidual): its slope per bar, the window's mean, Σ(k − k̄)(y − ȳ), Σ(k − k̄)² and Σ(y − ȳ)².
func regLine(x []float64, i, window int) (b, my, cov, varI, ssy float64) {
	from := i - window + 1
	mi := float64(window-1) / 2
	for k := 0; k < window; k++ {
		varI += (float64(k) - mi) * (float64(k) - mi)
	}
	for k := 0; k < window; k++ {
		my += x[from+k]
	}
	my /= float64(window)
	for k := 0; k < window; k++ {
		dy := x[from+k] - my
		cov += (float64(k) - mi) * dy
		ssy += dy * dy
	}
	return cov / varI, my, cov, varI, ssy
}

// regSeries runs one of the regression lines' readings over the input.
func regSeries(data *OHLCV, params map[string]interface{}, name string, read func(x []float64, i, window int, isLog bool) float64) ([]float64, error) {
	window, err := regWindow(params, name, 63, 10)
	if err != nil {
		return nil, err
	}
	x, isLog := logOrRaw(resolveInput(data, params))
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i >= window-1 && noNaN(x, i-window+1, i) {
			out[i] = read(x, i, window, isLog)
		}
	}
	return out, nil
}

// RegSlope: the least-squares slope of the log close over the last timeperiod bars (63), as a yearly % at 252 bars a
// year, held to ±1000 (a series that isn't above 0 throughout: its own units a year). Charts' Regression Slope + R²'s
// slope. 252 on every timeframe, as Charts annualises: on weekly bars it is a relative number.
func RegSlope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return regSeries(data, params, "reg_slope", func(x []float64, i, window int, isLog bool) float64 {
		b, _, _, _, _ := regLine(x, i, window)
		ann := b * 252
		if isLog {
			ann = (math.Exp(b*252) - 1) * 100
		}
		if math.IsNaN(ann) || math.IsInf(ann, 0) {
			return math.NaN()
		}
		return math.Max(-1000, math.Min(1000, ann))
	})
}

// RegR2: how well that line fits, R² from 0 to 1 (0 on a flat window). Charts' Regression Slope + R²'s R².
func RegR2(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return regSeries(data, params, "reg_r2", func(x []float64, i, window int, isLog bool) float64 {
		b, _, cov, varI, ssy := regLine(x, i, window)
		ann := b * 252
		if isLog {
			ann = math.Exp(b*252) - 1
		}
		if math.IsNaN(ann) || math.IsInf(ann, 0) {
			return math.NaN() // Charts draws neither line where the slope isn't a number
		}
		rr := 0.0
		if ssy > 0 {
			rr = cov * cov / (varI * ssy)
		}
		return math.Max(0, math.Min(1, rr))
	})
}

// RegResidual: how far the close sits from that line's value on the bar, in % (a series that isn't above 0
// throughout: in its own units). 0 = on the trend. Charts' Regression Residual.
func RegResidual(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return regSeries(data, params, "reg_residual", func(x []float64, i, window int, isLog bool) float64 {
		b, my, _, _, _ := regLine(x, i, window)
		mi := float64(window-1) / 2
		resid := x[i] - (my + b*(float64(window-1)-mi))
		if isLog {
			return (math.Exp(resid) - 1) * 100
		}
		return resid
	})
}

// Hurst: the Hurst exponent over the last timeperiod bars (252) from how the spread of the log close's changes over
// 1, 2, 4, 8 and 16 bars grows with the distance: below 0.5 reverting, 0.5 a random walk, above 0.5 trending; held to
// 0–1.5. The spread isn't centred, so a steady drift reads as trending. Charts' Hurst Exponent.
func Hurst(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := regWindow(params, "hurst", 252, 48)
	if err != nil {
		return nil, err
	}
	x, _ := logOrRaw(resolveInput(data, params))
	taus := []int{1, 2, 4, 8, 16}
	out := make([]float64, len(x))
	lt, ls := make([]float64, 0, len(taus)), make([]float64, 0, len(taus))
	for i := range x {
		out[i] = math.NaN()
		if i < window-1 || !noNaN(x, i-window+1, i) {
			continue
		}
		from := i - window + 1
		lt, ls = lt[:0], ls[:0]
		for _, tau := range taus {
			n, ss := 0, 0.0
			for j := from + tau; j <= i; j++ {
				d := x[j] - x[j-tau]
				n++
				ss += d * d
			}
			if n < 8 {
				continue
			}
			vard := ss / float64(n)
			if vard <= 0 {
				continue
			}
			lt = append(lt, math.Log(float64(tau)))
			ls = append(ls, 0.5*math.Log(vard))
		}
		if len(lt) < 3 {
			continue
		}
		mlt, mls := 0.0, 0.0
		for k := range lt {
			mlt += lt[k]
		}
		mlt /= float64(len(lt))
		for k := range ls {
			mls += ls[k]
		}
		mls /= float64(len(ls))
		cov, varlt := 0.0, 0.0
		for k := range lt {
			cov += (lt[k] - mlt) * (ls[k] - mls)
			varlt += (lt[k] - mlt) * (lt[k] - mlt)
		}
		if varlt <= 0 {
			continue
		}
		out[i] = math.Max(0, math.Min(1.5, cov/varlt))
	}
	return out, nil
}

// HalfLife: how many bars the log close takes to close half its gap to its mean, from the AR(1) fit of each bar's
// change on the bar before over the last timeperiod changes (126): −ln 2 ÷ ln(1 + β). No reading where it isn't
// reverting (β ≥ 0); held to 3 × the window. Charts' AR(1) Half-Life.
func HalfLife(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := regWindow(params, "half_life", 126, 20)
	if err != nil {
		return nil, err
	}
	x, _ := logOrRaw(resolveInput(data, params))
	out := make([]float64, len(x))
	for i := range x {
		out[i] = math.NaN()
		if i < window || !noNaN(x, i-window, i) {
			continue
		}
		sx, sy := 0.0, 0.0
		for j := i - window + 1; j <= i; j++ {
			sx += x[j-1]
			sy += x[j] - x[j-1]
		}
		mx, my := sx/float64(window), sy/float64(window)
		cov, varx := 0.0, 0.0
		for j := i - window + 1; j <= i; j++ {
			dx := x[j-1] - mx
			cov += dx * (x[j] - x[j-1] - my)
			varx += dx * dx
		}
		if varx <= 0 {
			continue
		}
		beta := cov / varx
		if beta >= 0 || beta <= -1 {
			continue
		}
		if hl := -math.Ln2 / math.Log(1+beta); !math.IsNaN(hl) && !math.IsInf(hl, 0) && hl > 0 {
			out[i] = math.Min(hl, float64(window*3))
		}
	}
	return out, nil
}

// chartsRSI is Charts' RSI line for line (indicators.ts computeRSI): Wilder's averages seeded on the first period
// changes, 100 when there was no loss. Autocorrelation rounds to 4 places, so its RSI must be Charts' to the last bit.
func chartsRSI(x []float64, period int) []float64 {
	out := make([]float64, len(x))
	for i := range out {
		out[i] = math.NaN()
	}
	start := 0
	for start < len(x) && math.IsNaN(x[start]) {
		start++
	}
	if len(x)-start < period+1 {
		return out
	}
	avgGain, avgLoss := 0.0, 0.0
	for i := start + 1; i <= start+period; i++ {
		change := x[i] - x[i-1]
		if change > 0 {
			avgGain += change
		} else {
			avgLoss += math.Abs(change)
		}
	}
	avgGain /= float64(period)
	avgLoss /= float64(period)
	rsi := func() float64 {
		if avgLoss == 0 {
			return 100
		}
		return 100 - 100/(1+avgGain/avgLoss)
	}
	out[start+period] = rsi()
	for i := start + period + 1; i < len(x); i++ {
		change := x[i] - x[i-1]
		gain, loss := 0.0, 0.0
		if change > 0 {
			gain = change
		} else if change < 0 {
			loss = math.Abs(change)
		}
		avgGain = (avgGain*float64(period-1) + gain) / float64(period)
		avgLoss = (avgLoss*float64(period-1) + loss) / float64(period)
		out[i] = rsi() // a NaN in the input stays in the averages, as in Charts' compacted line it can't occur
	}
	return out
}

// jsRound4 is JavaScript's Math.round(v × 10⁴) ÷ 10⁴: halves round up, as Charts rounds its autocorrelation.
func jsRound4(v float64) float64 {
	s := v * 10000
	r := math.Floor(s)
	if s-r >= 0.5 {
		r++
	}
	return r / 10000
}

// Autocorr: the correlation of a series with itself lag bars earlier (6), over the last timeperiod bars (63): −1 to 1,
// rounded to 4 places, 0 on a flat window. Its source: "returns" (the close's log returns, the default), "rsi" (the
// RSI's level, rsi_period 14) or "rsi_change" (the RSI's change from the bar before). Charts' Autocorrelation.
func Autocorr(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	lag := paramInt(params, "lag", 6)
	window := paramInt(params, "timeperiod", 63)
	if lag < 1 {
		return nil, fmt.Errorf("autocorr lag must be >= 1, got %d", lag)
	}
	pairs := window - lag
	if pairs < 5 {
		return nil, fmt.Errorf("autocorr needs timeperiod − lag >= 5, got %d − %d", window, lag)
	}
	in := resolveInput(data, params)
	var s []float64
	switch src := strings.ToLower(strings.TrimSpace(paramString(params, "source", "returns"))); src {
	case "returns":
		s = make([]float64, len(in))
		for i := range s {
			s[i] = math.NaN()
			if i > 0 && in[i] > 0 && in[i-1] > 0 {
				s[i] = math.Log(in[i] / in[i-1])
			}
		}
	case "rsi", "rsi_change":
		period := paramInt(params, "rsi_period", 14)
		if period < 2 {
			return nil, fmt.Errorf("autocorr rsi_period must be >= 2, got %d", period)
		}
		s = chartsRSI(in, period)
		if src == "rsi_change" {
			d := make([]float64, len(s))
			for i := range d {
				d[i] = math.NaN()
				if i > 0 {
					d[i] = s[i] - s[i-1]
				}
			}
			s = d
		}
	default:
		return nil, fmt.Errorf("autocorr source must be 'returns', 'rsi' or 'rsi_change', got %q", src)
	}
	out := make([]float64, len(s))
	for i := range s {
		out[i] = math.NaN()
		if i < window-1 || !noNaN(s, i-window+1, i) {
			continue
		}
		sumX, sumY := 0.0, 0.0
		for j := i - pairs + 1; j <= i; j++ {
			sumX += s[j-lag]
			sumY += s[j]
		}
		meanX, meanY := sumX/float64(pairs), sumY/float64(pairs)
		cov, varX, varY := 0.0, 0.0, 0.0
		for j := i - pairs + 1; j <= i; j++ {
			dx, dy := s[j-lag]-meanX, s[j]-meanY
			cov += dx * dy
			varX += dx * dx
			varY += dy * dy
		}
		if denom := math.Sqrt(varX * varY); denom == 0 {
			out[i] = 0
		} else {
			out[i] = jsRound4(cov / denom)
		}
	}
	return out, nil
}

// ── Batch 5: the Trend Template's price criteria and fractional difference ──

// trendFrame: the Trend Template's moving averages for a frame, its 52 weeks and its month, in that frame's bars
// (Charts' TREND_FRAMES).
type trendFrame struct{ fast, mid, slow, year, month int }

var trendFrames = map[string]trendFrame{
	"daily":   {50, 150, 200, 252, 21},
	"weekly":  {10, 30, 40, 52, 4},
	"monthly": {3, 7, 10, 12, 1},
}

// TrendTemplateFrame reads trend_template's frame: daily, weekly or monthly (Charts' Frame, which can also pick by
// bar spacing; the engine is told).
func TrendTemplateFrame(params map[string]interface{}) (string, trendFrame, error) {
	name := strings.ToLower(strings.TrimSpace(paramString(params, "frame", "daily")))
	f, ok := trendFrames[name]
	if !ok {
		return "", trendFrame{}, fmt.Errorf("trend_template frame must be 'daily', 'weekly' or 'monthly', got %q", name)
	}
	return name, f, nil
}

// TrendTemplateBars is how many bars trend_template needs before it has a reading: its 52 weeks, or its slow average
// a slope step back, in the frame's bars. Loaders widen their history for it (expr.RequiredHistoryBars).
func TrendTemplateBars(params map[string]interface{}) int {
	_, f, err := TrendTemplateFrame(params)
	if err != nil {
		return 0
	}
	months := int(math.Max(1, jsRound(paramFloat(params, "slope_months", 1))))
	if n := f.slow + f.month*months; n > f.year {
		return n
	}
	return f.year
}

// jsRound is JavaScript's Math.round: halves round up.
func jsRound(v float64) float64 {
	r := math.Floor(v)
	if v-r >= 0.5 {
		r++
	}
	return r
}

// chartsSMA: Charts' smaSeries (maEngine.ts), a running sum, NaN before the period's first full window.
func chartsSMA(x []float64, period int) []float64 {
	out := make([]float64, len(x))
	n := 0.0
	for i := range x {
		out[i] = math.NaN()
		n += x[i]
		if i >= period {
			n -= x[i-period]
		}
		if i >= period-1 {
			out[i] = n / float64(period)
		}
	}
	return out
}

// TrendTemplate: how many of the Trend Template's 7 price criteria hold on each bar, 0 to 7 (Charts' Trend Template,
// trendTemplate.ts trendTemplateHistory). On a frame's averages (daily 50/150/200, weekly 10/30/40, monthly 3/7/10):
// the close above the middle and slow averages; the middle above the slow; the slow rising over slope_months months
// (1); the fast above both; the close above the fast; the close at least above_low % (30) over its 52-week low, and
// within within_high % (25) of its 52-week high (from the highs and lows, or the closes when the bars lack them). No
// reading until every criterion can be judged. The eighth, relative strength, ranks a stock against others: not here.
func TrendTemplate(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, f, err := TrendTemplateFrame(params)
	if err != nil {
		return nil, err
	}
	aboveLow := paramFloat(params, "above_low", 30)
	withinHigh := paramFloat(params, "within_high", 25)
	months := paramFloat(params, "slope_months", 1)
	if aboveLow < 0 {
		return nil, fmt.Errorf("trend_template above_low must be >= 0, got %v", aboveLow)
	}
	if withinHigh <= 0 || withinHigh >= 100 {
		return nil, fmt.Errorf("trend_template within_high must be above 0 and below 100, got %v", withinHigh)
	}
	c := data.Close
	highs, lows := c, c
	if len(data.High) == len(c) && len(data.Low) == len(c) && len(c) > 0 {
		ok := true
		for i := range c {
			if math.IsNaN(data.High[i]) || math.IsInf(data.High[i], 0) || math.IsNaN(data.Low[i]) || math.IsInf(data.Low[i], 0) {
				ok = false
				break
			}
		}
		if ok {
			highs, lows = data.High, data.Low
		}
	}
	fast, mid, slow := chartsSMA(c, f.fast), chartsSMA(c, f.mid), chartsSMA(c, f.slow)
	step := f.month * int(math.Max(1, jsRound(months)))
	out := make([]float64, len(c))
	for i := range c {
		out[i] = math.NaN()
		// Charts' null: an average before its first window, a slope with no bar a step back, no full year.
		if i < f.slow-1 || i-step < f.slow-1 || i+1 < f.year {
			continue
		}
		low52, high52 := math.Inf(1), math.Inf(-1)
		for k := i - f.year + 1; k <= i; k++ {
			if lows[k] < low52 {
				low52 = lows[k]
			}
			if highs[k] > high52 {
				high52 = highs[k]
			}
		}
		if !(low52 > 0) || !(high52 > 0) {
			continue
		}
		fi, m, sl := fast[i], mid[i], slow[i]
		pass := 0
		for _, ok := range []bool{
			c[i] > m && c[i] > sl,
			m > sl,
			sl > slow[i-step],
			fi > m && fi > sl,
			c[i] > fi,
			c[i] >= low52*(1+aboveLow/100),
			c[i] >= high52*(1-withinHigh/100),
		} {
			if ok {
				pass++
			}
		}
		out[i] = float64(pass)
	}
	return out, nil
}

// fracDiffWeights: the binomial weights of order d, w₀ = 1, wₖ = −wₖ₋₁(d − k + 1) ÷ k, until one is below 10⁻⁴ in size,
// or limit of them when limit > 0 (Charts stops at the bars it has).
func fracDiffWeights(d float64, limit int) []float64 {
	w := []float64{1}
	for k := 1; limit <= 0 || k < limit; k++ {
		wk := -w[k-1] * (d - float64(k) + 1) / float64(k)
		if math.Abs(wk) < 1e-4 {
			break
		}
		w = append(w, wk)
	}
	return w
}

func fracDiffOrder(params map[string]interface{}) (float64, error) {
	d := paramFloat(params, "d", 0.4)
	if !(d > 0) || d > 1 {
		return 0, fmt.Errorf("frac_diff d must be above 0 and at most 1, got %v", d)
	}
	return d, nil
}

// FracDiffBars is how many bars frac_diff's weights reach back at its order: 282 at d = 0.4, 503 at 0.1. Loaders widen
// their history for it (expr.RequiredHistoryBars).
func FracDiffBars(params map[string]interface{}) int {
	d, err := fracDiffOrder(params)
	if err != nil {
		return 0
	}
	return len(fracDiffWeights(d, 0))
}

// FracDiff: the fractional difference of order d (0.4) of the log close (Charts' Fractional Difference,
// quantIndicators.ts computeFracDiff): each bar's weighted sum of itself and the bars before it, with weights that
// fade below 10⁻⁴ (282 bars at 0.4). d = 1 is the bar's log return; a small d keeps most of the price's level. As
// Charts, the weights stop at the bars there are: on a shorter history only the last bar has a reading, from fewer
// weights. Nothing below 20 bars; the series itself, not its log, when it isn't above 0 throughout.
func FracDiff(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	d, err := fracDiffOrder(params)
	if err != nil {
		return nil, err
	}
	x, _ := logOrRaw(resolveInput(data, params))
	out := make([]float64, len(x))
	for i := range out {
		out[i] = math.NaN()
	}
	if len(x) < 20 {
		return out, nil
	}
	w := fracDiffWeights(d, len(x))
	for i := len(w) - 1; i < len(x); i++ {
		dot := 0.0
		for j, wj := range w {
			dot += wj * x[i-j]
		}
		if !math.IsInf(dot, 0) {
			out[i] = dot
		}
	}
	return out, nil
}
