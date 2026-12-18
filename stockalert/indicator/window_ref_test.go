package indicator

// The window functions as they read every window afresh, before they were made faster for the WebAssembly build
// (window.go). window_test.go holds the new ones to these, bit for bit. Copied unchanged but for the names.

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

func refDrawdown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

func refPathOf(x []float64, i, period int) float64 {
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

func refEfficiencyRatio(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		path := refPathOf(x, i, period)
		if path > 0 {
			out[i] = math.Abs(x[i]-x[i-period]) / path
		}
	}
	return out, nil
}

func refVHF(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		path := refPathOf(x, i, period)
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

func refWindowOf(x []float64, i, window int, buf []float64) ([]float64, bool) {
	buf = buf[:0]
	for j := i - window + 1; j <= i; j++ {
		if math.IsNaN(x[j]) {
			return buf, false
		}
		buf = append(buf, x[j])
	}
	return buf, true
}

func refRankInWindow(x []float64, window int) []float64 {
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

func refMinMaxNorm(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refWindowOf(x, i, window, buf)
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

func refIQRPosition(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refWindowOf(x, i, window, buf)
		if !ok {
			continue
		}
		q1, q3 := refPercentileOf(w, 25, "linear"), refPercentileOf(w, 75, "linear")
		if iqr := q3 - q1; iqr > 0 {
			out[i] = (x[i] - q1) / iqr * 100
		}
	}
	return out, nil
}

func refRankROC(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "rank_roc", 5)
	if err != nil {
		return nil, err
	}
	lookback := paramInt(params, "lookback", 10)
	if lookback < 1 {
		return nil, fmt.Errorf("rank_roc lookback must be >= 1, got %d", lookback)
	}
	rank := refRankInWindow(resolveInput(data, params), window)
	out := make([]float64, len(rank))
	for i := range rank {
		out[i] = math.NaN()
		if i >= lookback {
			out[i] = rank[i] - rank[i-lookback] // NaN while either has none
		}
	}
	return out, nil
}

func refPctlDispersion(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refWindowOf(x, i, window, buf)
		if !ok {
			continue
		}
		width := refPercentileOf(w, upper, "linear") - refPercentileOf(w, lower, "linear")
		if med := refPercentileOf(w, 50, "linear"); med > 0 {
			out[i] = width / med * 100
		} else {
			out[i] = width
		}
	}
	return out, nil
}

func refBandPersistence(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window, err := statWindow(params, "band_persistence", 5)
	if err != nil {
		return nil, err
	}
	pct := paramFloat(params, "pct", 20)
	rank := refRankInWindow(resolveInput(data, params), window)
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

func refRegLine(x []float64, i, window int) (b, my, cov, varI, ssy float64) {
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

func refRegSeries(data *OHLCV, params map[string]interface{}, name string, read func(x []float64, i, window int, isLog bool) float64) ([]float64, error) {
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

func refRegSlope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return refRegSeries(data, params, "reg_slope", func(x []float64, i, window int, isLog bool) float64 {
		b, _, _, _, _ := refRegLine(x, i, window)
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

func refRegR2(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return refRegSeries(data, params, "reg_r2", func(x []float64, i, window int, isLog bool) float64 {
		b, _, cov, varI, ssy := refRegLine(x, i, window)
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

func refRegResidual(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return refRegSeries(data, params, "reg_residual", func(x []float64, i, window int, isLog bool) float64 {
		b, my, _, _, _ := refRegLine(x, i, window)
		mi := float64(window-1) / 2
		resid := x[i] - (my + b*(float64(window-1)-mi))
		if isLog {
			return (math.Exp(resid) - 1) * 100
		}
		return resid
	})
}

func refHurst(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

func refHalfLife(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

func refAutocorr(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

func refFracDiff(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

func refMedianOf(window []float64) float64 {
	return refPercentileOf(window, 50, "linear")
}

func refCollectWindow(src []float64, i, length int, buf []float64) ([]float64, bool) {
	buf = buf[:0]
	for j := i - length + 1; j <= i; j++ {
		if math.IsNaN(src[j]) {
			return buf, false
		}
		buf = append(buf, src[j])
	}
	return buf, true
}

func refRollingMedian(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refCollectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		out[i] = refMedianOf(w)
	}
	return out, nil
}

func refMAD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refCollectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		med := refMedianOf(w)
		dev = dev[:0]
		for _, v := range w {
			dev = append(dev, math.Abs(v-med))
		}
		out[i] = refMedianOf(dev)
	}
	return out, nil
}

func refRobustZScore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refCollectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		med := refMedianOf(w)
		dev = dev[:0]
		for _, v := range w {
			dev = append(dev, math.Abs(v-med))
		}
		scaled := madScale * refMedianOf(dev)
		if scaled == 0 {
			out[i] = 0
		} else {
			out[i] = (src[i] - med) / scaled
		}
	}
	return out, nil
}

func refSkewness(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	src := logReturns(resolveInput(data, params))
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := refCollectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		_, m2, m3, _ := windowMoments(w)
		if m2 == 0 {
			out[i] = 0
		} else {
			sd := math.Sqrt(m2)
			out[i] = m3 / (sd * sd * sd)
		}
	}
	return out, nil
}

func refKurtosis(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	src := logReturns(resolveInput(data, params))
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := refCollectWindow(src, i, length, buf)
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

func refWinsorZScore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
		w, ok := refCollectWindow(src, i, length, buf)
		if !ok {
			out[i] = math.NaN()
			continue
		}
		lo := refPercentileOf(w, limit*100, "linear")
		hi := refPercentileOf(w, (1-limit)*100, "linear")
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
		if std == 0 {
			out[i] = 0
		} else {
			out[i] = (src[i] - mean) / std
		}
	}
	return out, nil
}

func refEntropy(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 20)
	if length < 2 {
		length = 2
	}
	bins := paramInt(params, "bins", 8)
	if bins < 2 {
		bins = 2
	}
	src := logReturns(resolveInput(data, params))
	n := len(src)
	out := make([]float64, n)
	buf := make([]float64, 0, length)
	counts := make([]int, bins)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		w, ok := refCollectWindow(src, i, length, buf)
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
			// Charts' order of operations, so a return on a bin edge lands where Charts puts it.
			b := int(math.Floor((v - lo) / span * float64(bins)))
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

func refPercentRank(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "timeperiod", 252)
	if length < 2 {
		return nil, fmt.Errorf("percent_rank timeperiod must be >= 2, got %d", length)
	}
	src := smoothSeries(resolveInput(data, params),
		paramInt(params, "smooth", 0), paramString(params, "smooth_type", "none"))

	n := len(src)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length-1 || math.IsNaN(src[i]) {
			out[i] = math.NaN()
			continue
		}
		cur := src[i]
		count, valid := 0, 0
		for j := i - length + 1; j < i; j++ {
			if math.IsNaN(src[j]) {
				continue
			}
			valid++
			if src[j] <= cur {
				count++
			}
		}
		if valid == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = 100.0 * float64(count) / float64(valid)
	}

	return smoothSeries(out,
		paramInt(params, "output_smooth_len", 3), paramString(params, "output_smooth", "none")), nil
}

func refPercentile(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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
	buf := make([]float64, 0, length)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		buf = buf[:0]
		bad := false
		for j := i - length + 1; j <= i; j++ {
			if math.IsNaN(src[j]) {
				bad = true
				break
			}
			buf = append(buf, src[j])
		}
		if bad {
			out[i] = math.NaN()
			continue
		}
		out[i] = refPercentileOf(buf, p, method)
	}

	return smoothSeries(out,
		paramInt(params, "output_smooth_len", 3), paramString(params, "output_smooth", "none")), nil
}

func refPercentileOf(values []float64, p float64, method string) float64 {
	n := len(values)
	if n == 0 {
		return math.NaN()
	}
	s := make([]float64, n)
	copy(s, values)
	sort.Float64s(s)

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

func refFRAMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 16)
	fc := paramFloat(params, "FC", 1)
	sc := paramFloat(params, "SC", 198)
	priceType := paramString(params, "price_type", "HL2")

	var price []float64
	switch priceType {
	case "HL2":
		price, _ = data.Column("HL2")
	case "Close", "Open", "High", "Low":
		price, _ = data.Column(priceType)
	default:
		price, _ = data.Column("HL2")
	}

	n := data.Len()
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}

	len1 := length / 2
	w := math.Log(2 / (sc + 1))
	// A flat half (no range) has no fractal dimension: the last one carries on, 1 before any. Until 2026-12-15 the
	// previous FRAMA value, a price, was read as the dimension there, which pinned the average to its slowest. Charts
	// computes the same (reit-viz/client/src/lib/maEngine.ts framaSeries).
	prevDimen := 1.0

	for i := length; i < n; i++ {
		// First half period
		h1 := math.Inf(-1)
		l1 := math.Inf(1)
		for j := i - len1; j < i; j++ {
			if data.High[j] > h1 {
				h1 = data.High[j]
			}
			if data.Low[j] < l1 {
				l1 = data.Low[j]
			}
		}
		n1 := 0.0
		if len1 > 0 {
			n1 = (h1 - l1) / float64(len1)
		}

		// Second half period
		h2 := math.Inf(-1)
		l2 := math.Inf(1)
		for j := i - length; j < i-len1; j++ {
			if data.High[j] > h2 {
				h2 = data.High[j]
			}
			if data.Low[j] < l2 {
				l2 = data.Low[j]
			}
		}
		n2 := 0.0
		if len1 > 0 {
			n2 = (h2 - l2) / float64(len1)
		}

		// Full period
		h3 := math.Inf(-1)
		l3 := math.Inf(1)
		for j := i - length; j < i; j++ {
			if data.High[j] > h3 {
				h3 = data.High[j]
			}
			if data.Low[j] < l3 {
				l3 = data.Low[j]
			}
		}
		n3 := 0.0
		if length > 0 {
			n3 = (h3 - l3) / float64(length)
		}

		// Fractal dimension
		var dimen float64
		if n1 > 0 && n2 > 0 && n3 > 0 {
			dimen = (math.Log(n1+n2) - math.Log(n3)) / math.Log(2)
			prevDimen = dimen
		} else {
			dimen = prevDimen
		}

		// Alpha calculation
		alpha1 := math.Exp(w * (dimen - 1))
		oldAlpha := alpha1
		if oldAlpha > 1 {
			oldAlpha = 1
		} else if oldAlpha < 0.01 {
			oldAlpha = 0.01
		}

		oldN := (2 - oldAlpha) / oldAlpha
		nVal := ((sc-fc)*(oldN-1))/(sc-1) + fc
		alpha := 2 / (nVal + 1)
		minAlpha := 2 / (sc + 1)
		if alpha < minAlpha {
			alpha = minAlpha
		} else if alpha > 1 {
			alpha = 1
		}

		if i == length {
			out[i] = price[i]
		} else {
			out[i] = (1-alpha)*out[i-1] + alpha*price[i]
		}
	}

	return out, nil
}

func refKAMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 21)
	priceType := paramString(params, "price_type", "Close")
	fastEnd := paramFloat(params, "fast_end", 0.666)
	slowEnd := paramFloat(params, "slow_end", 0.0645)

	var price []float64
	switch priceType {
	case "HL2":
		price, _ = data.Column("HL2")
	case "Close", "Open", "High", "Low":
		price, _ = data.Column(priceType)
	default:
		price = data.Close
	}

	n := len(price)
	kama := make([]float64, n)
	for i := range kama {
		kama[i] = math.NaN()
	}
	if length < 1 {
		return kama, nil
	}

	for i := length; i < n; i++ {
		signal := math.Abs(price[i] - price[i-length])

		noise := 0.0
		for j := i - length + 1; j <= i; j++ {
			noise += math.Abs(price[j] - price[j-1])
		}

		er := 0.0
		if noise != 0 {
			er = signal / noise
		}

		smooth := math.Pow(er*(fastEnd-slowEnd)+slowEnd, 2)

		if i == length {
			// Initialize with SMA
			sum := 0.0
			for j := i - length + 1; j <= i; j++ {
				sum += price[j]
			}
			kama[i] = sum / float64(length)
		} else {
			kama[i] = kama[i-1] + smooth*(price[i]-kama[i-1])
		}
	}

	return kama, nil
}

func refALMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	window := paramInt(params, "timeperiod", 9)
	offset := paramFloat(params, "offset", 0.85)
	sigma := paramFloat(params, "sigma", 6.0)
	src := resolveInput(data, params)
	n := len(src)
	out := make([]float64, n)
	if window <= 0 || sigma == 0 {
		for i := range out {
			out[i] = math.NaN()
		}
		return out, nil
	}

	m := offset * float64(window-1)
	s := float64(window) / sigma
	weights := make([]float64, window)
	var wsum float64
	for k := 0; k < window; k++ {
		diff := float64(k) - m
		weights[k] = math.Exp(-(diff * diff) / (2 * s * s))
		wsum += weights[k]
	}

	for i := 0; i < n; i++ {
		if i < window-1 || wsum == 0 {
			out[i] = math.NaN()
			continue
		}
		var acc float64
		for k := 0; k < window; k++ {
			acc += weights[k] * src[i-window+1+k]
		}
		out[i] = acc / wsum
	}
	return out, nil
}

// refRollingExtreme is rollingExtreme as it was: each window scanned afresh.
func refRollingExtreme(x []float64, length int, max bool) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < length-1 {
			out[i] = math.NaN()
			continue
		}
		best := math.NaN()
		for j := i - length + 1; j <= i; j++ {
			v := x[j]
			if math.IsNaN(v) {
				continue
			}
			if math.IsNaN(best) || (max && v > best) || (!max && v < best) {
				best = v
			}
		}
		out[i] = best
	}
	return out
}

func refHighest(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return refRollingExtreme(resolveInput(data, params), max(paramInt(params, "length", 14), 1), true), nil
}

func refLowest(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return refRollingExtreme(resolveInput(data, params), max(paramInt(params, "length", 14), 1), false), nil
}

// refFrozen is noReadingWhenFrozen as it was, on the list of counts, with the registry's rule for name.
func refFrozen(name string, fn IndicatorFunc) IndicatorFunc {
	rule := frozenRules[name]
	return func(data *OHLCV, params map[string]interface{}) ([]float64, error) {
		v, err := fn(data, params)
		if err != nil || len(v) != data.Len() {
			return v, err
		}
		window := max(rule.window(params), 2)
		run := refFrozenRun(rule.inputs, data, params)
		var out []float64
		for i, r := range run {
			if r >= window && !math.IsNaN(v[i]) {
				if out == nil {
					out = make([]float64, len(v))
					copy(out, v)
				}
				out[i] = math.NaN()
			}
		}
		if out == nil {
			return v, nil
		}
		return out, nil
	}
}

// refFrozenRun is frozenRun as it was: the counts in a list.
func refFrozenRun(inputs frozenInputs, data *OHLCV, params map[string]interface{}) []int {
	var cols [][]float64
	switch inputs {
	case frozenInput:
		cols = [][]float64{resolveInput(data, params)}
	case frozenHL:
		cols = [][]float64{data.High, data.Low}
	case frozenHLC:
		cols = [][]float64{data.High, data.Low, data.Close}
	case frozenOHLC:
		cols = [][]float64{data.Open, data.High, data.Low, data.Close}
	case frozenZeroVolume:
		cols = [][]float64{data.Volume}
	}
	n := data.Len()
	run := make([]int, n)
	for i := 0; i < n; i++ {
		ok := true
		for _, c := range cols {
			if i >= len(c) || math.IsNaN(c[i]) || (inputs == frozenZeroVolume && c[i] != 0) {
				ok = false
				break
			}
		}
		switch {
		case !ok:
			run[i] = 0
		case inputs == frozenZeroVolume:
			run[i] = 1
			if i > 0 && run[i-1] > 0 {
				run[i] = run[i-1] + 1
			}
		default:
			run[i] = 1
			if i > 0 && run[i-1] > 0 {
				same := true
				for _, c := range cols {
					if c[i] != c[i-1] {
						same = false
						break
					}
				}
				if same {
					run[i] = run[i-1] + 1
				}
			}
		}
	}
	return run
}
