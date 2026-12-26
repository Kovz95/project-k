package indicator

import (
	"math"
	"strings"

	"github.com/markcheno/go-talib"
)

// HMA computes Hull Moving Average.
// Params: timeperiod (int, required), input (string, default "Close").
func HMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	return blankFirst(computeHMA(input, period), hmaLookback(period)), nil
}

// hmaLookback is the bars computeHMA needs before a reading: the full WMA's, then the √n WMA's over 2·WMA(n/2) −
// WMA(n). Before it computeHMA gives go-talib's zeros, then a stretch where the full WMA is still 0, so the HMA there
// is twice the half-length WMA (79.8 on a price of 100) (warmup.go).
func hmaLookback(period int) int {
	return (period - 1) + (int(math.Sqrt(float64(period))) - 1)
}

// computeHMA is the core HMA algorithm, usable by other indicators.
func computeHMA(prices []float64, period int) []float64 {
	halfPeriod := period / 2
	sqrtPeriod := int(math.Sqrt(float64(period)))

	wmaHalf := talib.Wma(prices, halfPeriod)
	wmaFull := talib.Wma(prices, period)

	// 2 * WMA(half) - WMA(full)
	delta := make([]float64, len(prices))
	for i := range delta {
		delta[i] = 2*wmaHalf[i] - wmaFull[i]
	}

	return talib.Wma(delta, sqrtPeriod)
}

// FRAMA computes Fractal Adaptive Moving Average.
// Params: length (int, default 16), FC (int, default 1), SC (int, default 198),
//
//	price_type (string, default "HL2").
func FRAMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

	// Each half's high and low by sliding windows (window.go): the first half is the len1 bars before the bar, the second
	// the length − len1 before those.
	his1, los1 := slidingMax(data.High, len1), slidingMin(data.Low, len1)
	his2, los2 := slidingMax(data.High, length-len1), slidingMin(data.Low, length-len1)

	for i := length; i < n; i++ {
		// First half period
		h1, l1 := his1[i-1], los1[i-1]
		n1 := 0.0
		if len1 > 0 {
			n1 = (h1 - l1) / float64(len1)
		}

		// Second half period
		h2, l2 := his2[i-len1-1], los2[i-len1-1]
		n2 := 0.0
		if len1 > 0 {
			n2 = (h2 - l2) / float64(len1)
		}

		// Full period: the two halves together
		h3, l3 := h2, l2
		if h1 > h3 {
			h3 = h1
		}
		if l1 < l3 {
			l3 = l1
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

// KAMA computes Kaufman Adaptive Moving Average.
// Params: length (int, default 21), price_type (string, default "Close"),
//
//	fast_end (float64, default 0.666), slow_end (float64, default 0.0645).
func KAMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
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

	return kamaSeries(price, length, fastEnd, slowEnd), nil
}

// kamaSeries is Kaufman's adaptive MA of price: efficiency ratio over `length`
// bars, smoothing (ER·(fast−slow)+slow)², seeded with the SMA at bar `length`.
func kamaSeries(price []float64, length int, fastEnd, slowEnd float64) []float64 {
	n := len(price)
	kama := make([]float64, n)
	for i := range kama {
		kama[i] = math.NaN()
	}
	if length < 1 {
		return kama
	}

	// The bar-to-bar changes once, each window's noise added up from the oldest as before (window.go): a sweep in viz
	// reads KAMA hundreds of times, and in WebAssembly re-reading every change of every window was most of its cost.
	absd := absChanges(price)
	for i := length; i < n; i++ {
		signal := math.Abs(price[i] - price[i-length])

		noise := sumInOrder(absd[i-length+1 : i+1])

		er := 0.0
		if noise != 0 {
			er = signal / noise
		}

		sc := er*(fastEnd-slowEnd) + slowEnd
		smooth := sc * sc // what math.Pow(sc, 2) gives, without its call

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

	return kama
}

// EWO computes Elliott Wave Oscillator.
// Params: sma1_length (int, default 5), sma2_length (int, default 35),
//
//	source (string, default "Close"), use_percent (bool, default true).
func EWO(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	sma1Len := paramInt(params, "sma1_length", 5)
	sma2Len := paramInt(params, "sma2_length", 35)
	source := paramString(params, "source", "Close")
	usePercent := paramBool(params, "use_percent", true)

	src, err := data.Column(source)
	if err != nil {
		src = data.Close
	}

	sma1 := talib.Sma(src, sma1Len)
	sma2 := talib.Sma(src, sma2Len)

	// go-talib returns 0 (not NaN) for the warmup period. Both SMAs must be
	// fully warmed up before the EWO value is meaningful.
	warmup := sma2Len - 1 // sma2 has the longer period
	if sma1Len > sma2Len {
		warmup = sma1Len - 1
	}

	n := len(src)
	out := make([]float64, n)
	for i := range out {
		if i < warmup {
			out[i] = math.NaN()
			continue
		}
		diff := sma1[i] - sma2[i]
		if usePercent && src[i] != 0 {
			out[i] = (diff / src[i]) * 100
		} else {
			out[i] = diff
		}
	}

	return out, nil
}

// MASpreadZscore computes the z-score of the spread between price and a moving average.
// Params: price_col (string, default "Close"), ma_length (int, default 20),
//
//	spread_mean_window (int), spread_std_window (int), ma_type (string, default "SMA"),
//	use_percent (bool, default false).
//
// Returns the zscore series.
func MASpreadZscore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	priceCol := paramString(params, "price_col", "Close")
	maLength := paramInt(params, "ma_length", 20)
	maType := paramString(params, "ma_type", "SMA")
	usePercent := paramBool(params, "use_percent", false)
	spreadMeanWindow := paramInt(params, "spread_mean_window", 0)
	spreadStdWindow := paramInt(params, "spread_std_window", 0)

	if spreadMeanWindow == 0 {
		spreadMeanWindow = maLength
	}
	if spreadStdWindow == 0 {
		spreadStdWindow = spreadMeanWindow
	}

	price, err := data.Column(priceCol)
	if err != nil {
		return nil, err
	}

	var ma []float64
	switch maType {
	case "EMA":
		ma = talib.Ema(price, maLength)
	case "HMA":
		ma = computeHMA(price, maLength)
	default:
		ma = talib.Sma(price, maLength)
	}
	// The average's warm-up is go-talib's zeros, which made the spread the price itself there, and the z-score's
	// windows averaged it in for their first 19 bars. Empty, the windows wait for a full one (warmup.go).
	if maType == "HMA" {
		ma = blankFirst(ma, hmaLookback(maLength))
	} else {
		ma = blankFirst(ma, maLength-1)
	}

	n := len(price)
	spread := make([]float64, n)
	for i := range spread {
		if usePercent {
			if ma[i] != 0 {
				spread[i] = (price[i] - ma[i]) / ma[i] * 100
			} else {
				spread[i] = math.NaN()
			}
		} else {
			spread[i] = price[i] - ma[i]
		}
	}

	// talib.Sma and talib.StdDev use a running-sum that is permanently
	// poisoned by the leading NaN values in spread (from MA warmup).
	// Use NaN-aware per-window implementations instead.
	spreadMean := nanAwareSMA(spread, spreadMeanWindow)
	spreadStd := nanAwareRollingStdDev(spread, spreadStdWindow, 1.0)

	zscore := make([]float64, n)
	for i := range zscore {
		if spreadStd[i] != 0 && !math.IsNaN(spreadStd[i]) {
			zscore[i] = (spread[i] - spreadMean[i]) / spreadStd[i]
		} else {
			zscore[i] = math.NaN()
		}
	}

	return zscore, nil
}

// harsiComponents holds the intermediate series of the Heikin-Ashi RSI, shared
// by all the harsi_* indicators so their maths cannot drift apart.
type harsiComponents struct {
	cRSI    []float64 // RSI(close) - 50: the RSI line the HARSI is built on, centered at zero
	openHA  []float64 // HA-RSI candle open
	closeHA []float64 // HA-RSI candle close: the HARSI oscillator value (~ -50..+50)
	hRSI    []float64 // RSI(high) - 50
	lRSI    []float64 // RSI(low) - 50
}

// computeHARSI builds the Heikin-Ashi RSI candle series from OHLCV data.
// period is the RSI length; smoothing controls the recursive HA-open blend.
// Charts draws a copy of it as "HARSI (alert version)"
// (reit-viz/client/src/lib/harsiAlert.ts, go-talib's warm-up included);
// expr's indicator_parity_test.go holds the two to the same numbers.
func computeHARSI(data *OHLCV, period, smoothing int) harsiComponents {
	n := data.Len()

	// Calculate RSI for Close, High, Low then subtract 50 (center at zero)
	cRSI := talib.Rsi(data.Close, period)
	hRSI := talib.Rsi(data.High, period)
	lRSI := talib.Rsi(data.Low, period)

	for i := range cRSI {
		cRSI[i] -= 50
		hRSI[i] -= 50
		lRSI[i] -= 50
	}

	// oRSI = previous close RSI (shifted)
	oRSI := Shift(cRSI, 1)
	if n > 0 {
		oRSI[0] = cRSI[0]
	}

	// HA Close = (oRSI + max(hRSI,lRSI) + min(hRSI,lRSI) + cRSI) / 4
	closeHA := make([]float64, n)
	for i := 0; i < n; i++ {
		hi := math.Max(hRSI[i], lRSI[i])
		lo := math.Min(hRSI[i], lRSI[i])
		closeHA[i] = (oRSI[i] + hi + lo + cRSI[i]) / 4
	}

	// HA Open (recursive)
	openHA := make([]float64, n)
	if n > 0 {
		openHA[0] = (oRSI[0] + cRSI[0]) / 2
		sm := float64(smoothing)
		for i := 1; i < n; i++ {
			openHA[i] = (openHA[i-1]*sm + closeHA[i-1]) / (sm + 1)
		}
	}

	return harsiComponents{cRSI: cRSI, openHA: openHA, closeHA: closeHA, hRSI: hRSI, lRSI: lRSI}
}

// HARSIFlip computes the Heikin-Ashi RSI Flip indicator.
// Returns: 0 = no change, 1 = green to red (sell), 2 = red to green (buy).
// Params: timeperiod (int, default 14), smoothing (int, default 1).
func HARSIFlip(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	smoothing := paramInt(params, "smoothing", 1)
	c := computeHARSI(data, period, smoothing)
	n := data.Len()

	// Colors: green if close > open, else red
	colors := make([]int, n) // 0=red, 1=green
	for i := range colors {
		if c.closeHA[i] > c.openHA[i] {
			colors[i] = 1
		}
	}

	// Transitions
	out := make([]float64, n)
	for i := 1; i < n; i++ {
		if colors[i-1] == 1 && colors[i] == 0 {
			out[i] = 1 // green to red
		} else if colors[i-1] == 0 && colors[i] == 1 {
			out[i] = 2 // red to green
		}
	}

	return out, nil
}

// HARSIClose returns the Heikin-Ashi RSI candle close — the HARSI oscillator
// value that swings roughly within -50..+50 (above zero = bullish candle).
// Params: timeperiod (int, default 14), smoothing (int, default 1).
func HARSIClose(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	smoothing := paramInt(params, "smoothing", 1)
	return computeHARSI(data, period, smoothing).closeHA, nil
}

// HARSIOpen, HARSIHigh and HARSILow are the rest of the HARSI candle harsi_close closes: its open, and the high and
// low Charts' HARSI (alert version) draws, the highest and lowest of the RSIs of the high and low and of the body.
// Unlike harsi_close they have no reading in the RSI's warm-up, the first `timeperiod` bars, as Charts draws them.
// Params: timeperiod (int, default 14), smoothing (int, default 1).
func HARSIOpen(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return blankFirst(computeHARSI(data, period, paramInt(params, "smoothing", 1)).openHA, period), nil
}

// HARSIHigh: see HARSIOpen.
func HARSIHigh(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return harsiWick(data, params, math.Max)
}

// HARSILow: see HARSIOpen.
func HARSILow(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return harsiWick(data, params, math.Min)
}

func harsiWick(data *OHLCV, params map[string]interface{}, pick func(a, b float64) float64) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	c := computeHARSI(data, period, paramInt(params, "smoothing", 1))
	out := make([]float64, len(c.closeHA))
	for i := range out {
		out[i] = pick(pick(c.hRSI[i], c.lRSI[i]), pick(c.openHA[i], c.closeHA[i]))
	}
	return blankFirst(out, period), nil
}

// HARSIRsi returns the RSI line the HARSI candles are built on, centered at
// zero (RSI(close) - 50, so +20 ≈ RSI 70 and -20 ≈ RSI 30). When smoothing > 1
// the line is EMA-smoothed, matching the HARSI "RSI Plot" overlay.
// Params: timeperiod (int, default 14), smoothing (int, default 1 = raw).
//
// Its warm-up has no reading (the first `timeperiod` bars, and the EMA's when smoothed), as Charts' HARSI (alert
// version) draws it (reit-viz lib/harsiAlert.ts rsiStart). Until 2026-12-16 it read TA-Lib's 0 − 50 there: a condition
// held against −50, and Indicator Response on it (Add Alert's ind_response_pctile(harsi_rsi(14), 500)) took the jump
// from −50 to the first RSI for a leg. The candles, their MA and the flips keep TA-Lib's warm-up (computeHARSI).
func HARSIRsi(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	smoothing := paramInt(params, "smoothing", 1)
	cRSI := computeHARSI(data, period, smoothing).cRSI
	start := period
	if smoothing > 1 {
		cRSI = talib.Ema(cRSI, smoothing)
		start = max(start, smoothing-1)
	}
	return blankFirst(cRSI, start), nil
}

// HARSIMa returns a moving average of the HARSI candle close — the signal line
// you draw over the Heikin-Ashi RSI candles.
// Params: period (MA length, default 9), ma_type (SMA/EMA/HMA/WMA/RMA, default
// EMA), harsi_period (RSI length, default 14), smoothing (HA smoothing, default 1).
func HARSIMa(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	maPeriod := paramInt(params, "period", 9)
	maType := strings.ToUpper(paramString(params, "ma_type", "EMA"))
	harsiPeriod := paramInt(params, "harsi_period", 14)
	smoothing := paramInt(params, "smoothing", 1)
	if err := checkMaType("harsi_ma", maType); err != nil {
		return nil, err
	}
	closeHA := computeHARSI(data, harsiPeriod, smoothing).closeHA
	return fMa(closeHA, maType, maPeriod), nil
}

// ZScore computes a rolling z-score of the input series.
// The input series is typically a nested indicator expression (e.g. zscore(rsi(14), lookback=20))
// which the evaluator resolves into a pre-computed series passed as "_computed_input".
// Falls back to a price column (default "Close") when no nested series is provided.
// σ is the sample standard deviation (÷ n−1), as Charts' Rolling Z-Score draws it
// (reit-viz quantIndicators.ts computeRollingZScore; the population σ until 2026-12-15).
// Params: lookback (int, default 20).
func ZScore(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	lookback := paramInt(params, "lookback", 20)
	if lookback < 2 {
		lookback = 2
	}
	input := resolveInput(data, params)
	n := len(input)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	for i := lookback - 1; i < n; i++ {
		window := input[i-lookback+1 : i+1]
		// Compute mean
		sum := 0.0
		valid := 0
		for _, v := range window {
			if !math.IsNaN(v) {
				sum += v
				valid++
			}
		}
		if valid < 2 {
			continue
		}
		mean := sum / float64(valid)
		// Sample std dev
		variance := 0.0
		for _, v := range window {
			if !math.IsNaN(v) {
				d := v - mean
				variance += d * d
			}
		}
		std := math.Sqrt(variance / float64(valid-1))
		if std == 0 {
			out[i] = 0
		} else {
			out[i] = (input[i] - mean) / std
		}
	}
	return out, nil
}

// SlopeSMA computes the gradient of SMA.
// Params: timeperiod (int, required), input (string, default "Close").
func SlopeSMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	sma := talib.Sma(input, period)
	// Gradient's first reading needs the average on the bar before: a slope taken across its warm-up's zeros was
	// hundreds of times off.
	return blankFirst(Gradient(sma), period), nil
}

// SlopeEMA computes the gradient of EMA.
// Params: timeperiod (int, required), input (string, default "Close").
func SlopeEMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	ema := talib.Ema(input, period)
	return blankFirst(Gradient(ema), period), nil
}

// SlopeHMA computes the gradient of HMA.
// Params: timeperiod (int, required), input (string, default "Close").
func SlopeHMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	hma := computeHMA(input, period)
	return blankFirst(Gradient(hma), hmaLookback(period)+1), nil
}
