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
// default is ±80, so +20 is an RSI of 62.5). NaN during warm-up.
func chartsHARSI(data *OHLCV, period, candleSmoothing int, scale float64) []float64 {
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
	// Wilder RSI of it.
	rsi := func(gain, loss float64) float64 {
		if loss == 0 {
			return 100
		}
		return 100 - 100/(1+gain/loss)
	}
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
		nextO := (prev + v) / 2
		if !math.IsNaN(haO) {
			nextO = (haO + haC) / 2
		}
		haO, haC = nextO, (prev+math.Max(prev, v)+math.Min(prev, v)+v)/4
		if haC > haO {
			color = 1
		} else if haC < haO {
			color = 0
		}
		out[i] = color
		prev = v
	}
	return out
}

// HARSIChartsRsi is Charts' HARSI RSI line.
// Params: timeperiod (int, default 14), candle_smoothing (int, default 1 = off),
// scale (float, default 80).
func HARSIChartsRsi(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return chartsHARSI(data, paramInt(params, "timeperiod", 14), paramInt(params, "candle_smoothing", 1), paramFloat(params, "scale", 80)), nil
}

// HARSIChartsColor is the colour of Charts' HARSI candles: 1 green, 0 red.
func HARSIChartsColor(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return chartsHARSIColors(chartsHARSI(data, paramInt(params, "timeperiod", 14), paramInt(params, "candle_smoothing", 1), 80)), nil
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
