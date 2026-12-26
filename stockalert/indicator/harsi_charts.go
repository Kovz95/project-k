package indicator

import "math"

// Charts' HARSI (reit-viz/client/src/lib/harsi.ts), as separately named
// indicators: harsi_charts_rsi, harsi_charts_color and harsi_charts_flip.
//
// It is not the alert app's HARSI (advanced.go computeHARSI). That one takes
// the RSI of the close; this one takes the RSI of the Heikin-Ashi close, which
// moves later and swings less. Both stay: changing harsi_* would change when
// existing alerts fire. reit-viz/docs/alerts-research-setups-overlap-plan.md §4.
//
// expr/viz_parity_test.go compares these with the numbers viz computes.

// chartsHARSI returns the HARSI RSI line centred at zero on ±scale (Charts'
// default is ±80, so +20 is an RSI of 62.5). NaN during warm-up. simple is Charts'
// "Simple" RSI: the gains and losses of the last `period` changes averaged, where
// Wilder's (the default) smooths them.
func chartsHARSI(data *OHLCV, period, candleSmoothing int, scale float64, simple bool) []float64 {
	n := data.Len()
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if period < 1 || n < period+2 {
		return out
	}
	// Heikin-Ashi close, with the open taken as the previous close (viz's rule:
	// its series often have no open).
	ha := make([]float64, n)
	for i := 0; i < n; i++ {
		open := data.Close[i]
		if i > 0 {
			open = data.Close[i-1]
		}
		ha[i] = (open + data.High[i] + data.Low[i] + data.Close[i]) / 4
	}
	if candleSmoothing > 1 {
		k := 2 / (float64(candleSmoothing) + 1)
		for i := 1; i < n; i++ {
			ha[i] = ha[i]*k + ha[i-1]*(1-k)
		}
	}
	rsi := func(gain, loss float64) float64 {
		if loss == 0 {
			return 100
		}
		return 100 - 100/(1+gain/loss)
	}
	if simple {
		// Charts' rsiSimple: each bar's last `period` changes summed in order, then averaged.
		p := float64(period)
		for i := period; i < n; i++ {
			var gain, loss float64
			for k := i - period + 1; k <= i; k++ {
				d := ha[k] - ha[k-1]
				if d > 0 {
					gain += d
				} else {
					loss -= d
				}
			}
			out[i] = (rsi(gain/p, loss/p) - 50) * scale / 50
		}
		return out
	}
	// Wilder RSI of it.
	var gain, loss float64
	for i := 1; i <= period; i++ {
		d := ha[i] - ha[i-1]
		gain += math.Max(d, 0)
		loss += math.Max(-d, 0)
	}
	p := float64(period)
	gain, loss = gain/p, loss/p
	out[period] = (rsi(gain, loss) - 50) * scale / 50
	for i := period + 1; i < n; i++ {
		d := ha[i] - ha[i-1]
		gain = (gain*(p-1) + math.Max(d, 0)) / p
		loss = (loss*(p-1) + math.Max(-d, 0)) / p
		out[i] = (rsi(gain, loss) - 50) * scale / 50
	}
	return out
}

// chartsHARSIColors is the colour of Charts' HARSI candles: Heikin-Ashi candles
// of the RSI line itself (open = previous value, close = value). 1 = green,
// 0 = red; NaN until the line has two values. A tie keeps the colour.
func chartsHARSIColors(line []float64) []float64 {
	out := make([]float64, len(line))
	haO, haC := math.NaN(), math.NaN()
	prev, color := math.NaN(), math.NaN()
	for i, v := range line {
		out[i] = math.NaN()
		if math.IsNaN(v) {
			continue
		}
		if math.IsNaN(prev) {
			prev = v
			continue
		}
		first := math.IsNaN(haO)
		nextO := (prev + v) / 2
		if !first {
			nextO = (haO + haC) / 2
		}
		haO, haC = nextO, (prev+max(prev, v)+min(prev, v)+v)/4
		// The first candle's open and close are both (prev + v) / 2: a tie, whatever the last digit says.
		if !first && haC > haO {
			color = 1
		} else if !first && haC < haO {
			color = 0
		}
		out[i] = color
		prev = v
	}
	return out
}

// chartsHARSIRsiType reads rsi_type: 'wilder' (the default) or 'simple', Charts' RSI setting.
func chartsHARSIRsiType(params map[string]interface{}) (bool, error) {
	t, err := paramChoice(params, "rsi_type", "wilder", "wilder", "simple")
	return t == "simple", err
}

// HARSIChartsRsi is Charts' HARSI RSI line.
// Params: timeperiod (int, default 14), candle_smoothing (int, default 1 = off),
// scale (float, default 80), rsi_type ('wilder', the default, or 'simple').
func HARSIChartsRsi(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	simple, err := chartsHARSIRsiType(params)
	if err != nil {
		return nil, err
	}
	return chartsHARSI(data, paramInt(params, "timeperiod", 14), paramInt(params, "candle_smoothing", 1), paramFloat(params, "scale", 80), simple), nil
}

// HARSIChartsColor is the colour of Charts' HARSI candles: 1 green, 0 red.
func HARSIChartsColor(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	simple, err := chartsHARSIRsiType(params)
	if err != nil {
		return nil, err
	}
	return chartsHARSIColors(chartsHARSI(data, paramInt(params, "timeperiod", 14), paramInt(params, "candle_smoothing", 1), 80, simple)), nil
}

// HARSIChartsFlip is 2 on the bar the candles turn green, 1 on the bar they
// turn red, else 0 (the codes harsi_flip uses).
func HARSIChartsFlip(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	colors, err := HARSIChartsColor(data, params)
	if err != nil {
		return nil, err
	}
	out := make([]float64, len(colors))
	for i := 1; i < len(colors); i++ {
		if math.IsNaN(colors[i]) || math.IsNaN(colors[i-1]) || colors[i] == colors[i-1] {
			continue
		}
		out[i] = 1
		if colors[i] == 1 {
			out[i] = 2
		}
	}
	return out, nil
}

// chartsEMA is Charts' HARSI ema (lib/harsi.ts): from the first value with a reading, reset by a bar without one, a
// period of 1 or less a copy.
func chartsEMA(x []float64, period int) []float64 {
	out := make([]float64, len(x))
	if period <= 1 {
		copy(out, x)
		return out
	}
	k := 2 / (float64(period) + 1)
	prev, seeded := 0.0, false
	for i, v := range x {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			out[i], seeded = math.NaN(), false
			continue
		}
		if !seeded {
			prev, seeded = v, true
		} else {
			prev = v*k + prev*(1-k)
		}
		out[i] = prev
	}
	return out
}

// chartsHARSIStoch is Charts' HARSI %K and %D (lib/harsi.ts harsiCompute): the Stochastic of the Heikin-Ashi candles
// (each of open, high, low and close EMA-smoothed over candleSmoothing bars when above 1), the close's place in the
// last stochLength bars' range, centred on 0 (−50 to 50; 0 when the range is nil), %K its EMA over smoothK bars and %D
// %K's over smoothD. The candles' open is the previous close, as for the RSI line. Not on the RSI's scale.
func chartsHARSIStoch(data *OHLCV, stochLength, candleSmoothing, smoothK, smoothD int) (k, d []float64) {
	n := data.Len()
	k, d = make([]float64, n), make([]float64, n)
	for i := range k {
		k[i], d[i] = math.NaN(), math.NaN()
	}
	if stochLength < 1 || n < stochLength+2 {
		return k, d
	}
	_, haH, haL, haC := chartsHACandles(data, candleSmoothing)
	return chartsHARSIStochOn(haH, haL, haC, stochLength, smoothK, smoothD)
}

// chartsHARSIStochOn is chartsHARSIStoch on candles already built (harsi_charts, the research pages' whole HARSI).
func chartsHARSIStochOn(haH, haL, haC []float64, stochLength, smoothK, smoothD int) (k, d []float64) {
	n := len(haC)
	if stochLength < 1 || n < stochLength+2 {
		k, d = make([]float64, n), make([]float64, n)
		for i := range k {
			k[i], d[i] = math.NaN(), math.NaN()
		}
		return k, d
	}
	gaps := nanCounts(haH)
	gapsL := nanCounts(haL)
	hi, lo := slidingMax(haH, stochLength), slidingMin(haL, stochLength)
	raw := make([]float64, n)
	for i := range raw {
		raw[i] = math.NaN()
		if i < stochLength-1 || hasNaN(gaps, i-stochLength+1, i) || hasNaN(gapsL, i-stochLength+1, i) || math.IsNaN(haC[i]) {
			continue
		}
		if hi[i] == lo[i] {
			raw[i] = 0
		} else {
			raw[i] = (haC[i]-lo[i])/(hi[i]-lo[i])*100 - 50
		}
	}
	k = chartsEMA(raw, smoothK)
	return k, chartsEMA(k, smoothD)
}

func chartsHARSIStochParams(data *OHLCV, params map[string]interface{}) (k, d []float64) {
	return chartsHARSIStoch(data, paramInt(params, "stoch_length", 14), paramInt(params, "candle_smoothing", 1),
		paramInt(params, "smooth_k", 3), paramInt(params, "smooth_d", 3))
}

// HARSIChartsK is Charts' HARSI %K. Params: stoch_length (14), smooth_k (3), candle_smoothing (1 = off).
func HARSIChartsK(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	k, _ := chartsHARSIStochParams(data, params)
	return k, nil
}

// HARSIChartsD is Charts' HARSI %D, %K's EMA over smooth_d bars (3). Params as harsi_charts_k, and smooth_d.
func HARSIChartsD(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, d := chartsHARSIStochParams(data, params)
	return d, nil
}
