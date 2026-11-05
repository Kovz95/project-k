package indicator

import (
	"math"
	"strings"
)

// MACD Support & Resistance — single-timeframe port of the Pine v6
// "MACD Support and Resistance MTF [ChartPrime]" script.
//
// The original is a drawing indicator. On every MACD-line / signal-line
// crossunder it stamps a resistance level at the highest high of the last
// `lookback` bars; on every crossover it stamps a support level at the lowest
// low. Levels persist until price trades through them (a later bar's low below
// a support, or high above a resistance) or until more than `max_levels` are
// alive, in which case the oldest is dropped. Both the oscillator and the
// signal line may be SMA or EMA.
//
// This port keeps the full level book bar by bar and exposes it as numeric
// series: the nearest active support / resistance price, the % distance from
// the close to each, 0/1 pulses for level creation and level breaks, and the
// live level counts. The script's higher-timeframe panes are not ported — each
// alert / scan already runs on its own timeframe, so a daily alert gets the
// daily MACD levels and a weekly alert the weekly ones.
//
// Params (all keyword, positional order fast/slow/signal/lookback):
//
//	fast           int    MACD fast length            (default 12)
//	slow           int    MACD slow length            (default 26)
//	signal         int    signal smoothing            (default 9)
//	lookback       int    bars for the high/low stamp (default 6)
//	max_levels     int    cap on live levels          (default 20)
//	ma_type        string "EMA" | "SMA" oscillator MA (default EMA)
//	signal_ma_type string "EMA" | "SMA" signal MA     (default EMA)
//
// fast_period / slow_period / signal_period are accepted as aliases.

type macdSRLevel struct {
	price     float64
	isSupport bool
	createdAt int
}

// macdSRResult holds every per-bar series computeMACDSR produces.
type macdSRResult struct {
	support, resistance         []float64 // nearest live level price (NaN when none)
	supportDist, resistanceDist []float64 // % distance from close to that level (NaN when none)
	breakDown, breakUp          []float64 // 1 on bars where a support / resistance was broken
	newSupport, newResistance   []float64 // 1 on bars where a level was created
	newLevel                    []float64 // 1 on bars where a level of either kind was created (any MACD cross)
	supportCount, resistCount   []float64 // live level counts after processing the bar
}

type macdSRParams struct {
	fast, slow, signal, lookback, maxLevels int
	oscSMA, sigSMA                          bool
}

func parseMACDSRParams(params map[string]interface{}) macdSRParams {
	fast, slow, signal := macdParams(params)
	p := macdSRParams{
		fast:      fast,
		slow:      slow,
		signal:    signal,
		lookback:  paramInt(params, "lookback", 6),
		maxLevels: paramInt(params, "max_levels", 20),
		oscSMA:    strings.EqualFold(paramString(params, "ma_type", "EMA"), "SMA"),
		sigSMA:    strings.EqualFold(paramString(params, "signal_ma_type", "EMA"), "SMA"),
	}
	if p.lookback < 1 {
		p.lookback = 1
	}
	if p.maxLevels < 1 {
		p.maxLevels = 1
	}
	return p
}

// maSMASeeded computes an SMA or an SMA-seeded EMA (TA-Lib / Pine ta.ema
// semantics) over a series that may carry a leading NaN warmup. Output is NaN
// until period values are available.
func maSMASeeded(src []float64, period int, useSMA bool) []float64 {
	n := len(src)
	out := NaN(n)
	if period < 1 {
		return out
	}
	start := -1
	for i, v := range src {
		if !math.IsNaN(v) {
			start = i
			break
		}
	}
	if start < 0 || n-start < period {
		return out
	}
	sum := 0.0
	for i := start; i < start+period; i++ {
		sum += src[i]
	}
	first := start + period - 1
	out[first] = sum / float64(period)
	if useSMA {
		for i := first + 1; i < n; i++ {
			sum += src[i] - src[i-period]
			out[i] = sum / float64(period)
		}
		return out
	}
	alpha := 2.0 / (float64(period) + 1.0)
	for i := first + 1; i < n; i++ {
		out[i] = alpha*src[i] + (1-alpha)*out[i-1]
	}
	return out
}

// macdSRLines returns the MACD line and signal line for the chosen MA types.
func macdSRLines(close []float64, p macdSRParams) (line, signal []float64) {
	fastMA := maSMASeeded(close, p.fast, p.oscSMA)
	slowMA := maSMASeeded(close, p.slow, p.oscSMA)
	line = make([]float64, len(close))
	for i := range line {
		line[i] = fastMA[i] - slowMA[i] // NaN propagates
	}
	signal = maSMASeeded(line, p.signal, p.sigSMA)
	return line, signal
}

// computeMACDSR walks the bars once, replaying the script's level book.
func computeMACDSR(data *OHLCV, p macdSRParams) macdSRResult {
	n := data.Len()
	r := macdSRResult{
		support:        NaN(n),
		resistance:     NaN(n),
		supportDist:    NaN(n),
		resistanceDist: NaN(n),
		breakDown:      make([]float64, n),
		breakUp:        make([]float64, n),
		newSupport:     make([]float64, n),
		newResistance:  make([]float64, n),
		newLevel:       make([]float64, n),
		supportCount:   make([]float64, n),
		resistCount:    make([]float64, n),
	}
	if n == 0 {
		return r
	}

	line, sig := macdSRLines(data.Close, p)
	up := crossUp(line, sig)
	dn := crossDown(line, sig)
	hi := RollingMax(data.High, p.lookback)
	lo := RollingMin(data.Low, p.lookback)

	levels := make([]macdSRLevel, 0, p.maxLevels+1)

	for i := 0; i < n; i++ {
		// 1. New levels on this bar's cross (the script adds before pruning).
		if dn[i] == 1 && !math.IsNaN(hi[i]) {
			levels = append(levels, macdSRLevel{price: hi[i], isSupport: false, createdAt: i})
			r.newResistance[i] = 1
			r.newLevel[i] = 1
		}
		if up[i] == 1 && !math.IsNaN(lo[i]) {
			levels = append(levels, macdSRLevel{price: lo[i], isSupport: true, createdAt: i})
			r.newSupport[i] = 1
			r.newLevel[i] = 1
		}

		// 2. Cap the book, oldest first.
		for len(levels) > p.maxLevels {
			levels = levels[1:]
		}

		// 3. Drop levels price traded through on a bar after their creation.
		kept := levels[:0]
		for _, lv := range levels {
			broken := false
			if i > lv.createdAt {
				if lv.isSupport {
					broken = data.Low[i] < lv.price
				} else {
					broken = data.High[i] > lv.price
				}
			}
			if broken {
				if lv.isSupport {
					r.breakDown[i] = 1
				} else {
					r.breakUp[i] = 1
				}
				continue
			}
			kept = append(kept, lv)
		}
		levels = kept

		// 4. Snapshot the book: nearest support is the highest live support
		// (all live supports sit at or below the bar's low), nearest
		// resistance the lowest live resistance.
		bestSup, bestRes := math.NaN(), math.NaN()
		supCount, resCount := 0, 0
		for _, lv := range levels {
			if lv.isSupport {
				supCount++
				if math.IsNaN(bestSup) || lv.price > bestSup {
					bestSup = lv.price
				}
			} else {
				resCount++
				if math.IsNaN(bestRes) || lv.price < bestRes {
					bestRes = lv.price
				}
			}
		}
		r.support[i] = bestSup
		r.resistance[i] = bestRes
		r.supportCount[i] = float64(supCount)
		r.resistCount[i] = float64(resCount)
		if c := data.Close[i]; c != 0 && !math.IsNaN(c) {
			if !math.IsNaN(bestSup) {
				r.supportDist[i] = (c - bestSup) / c * 100
			}
			if !math.IsNaN(bestRes) {
				r.resistanceDist[i] = (bestRes - c) / c * 100
			}
		}
	}
	return r
}

func macdSRSeries(data *OHLCV, params map[string]interface{}, pick func(macdSRResult) []float64) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	return pick(computeMACDSR(data, parseMACDSRParams(params))), nil
}

// MACDSRLine is the MACD line exactly as the level engine computes it (SMA-seeded
// EMA or SMA per ma_type), so convergence signals on the colour flip use the
// same lines that create the levels.
func MACDSRLine(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	line, _ := macdSRLines(data.Close, parseMACDSRParams(params))
	return line, nil
}

// MACDSRSignal is the signal line paired with MACDSRLine (signal_ma_type honoured).
func MACDSRSignal(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	_, sig := macdSRLines(data.Close, parseMACDSRParams(params))
	return sig, nil
}

// MACDSRSupport is the nearest live support level price (NaN when none).
func MACDSRSupport(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.support })
}

// MACDSRResistance is the nearest live resistance level price (NaN when none).
func MACDSRResistance(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.resistance })
}

// MACDSRSupportDist is the % the close sits above the nearest live support.
func MACDSRSupportDist(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.supportDist })
}

// MACDSRResistanceDist is the % the nearest live resistance sits above the close.
func MACDSRResistanceDist(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.resistanceDist })
}

// MACDSRBreakDown is 1 on bars where price traded below a live support level.
func MACDSRBreakDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.breakDown })
}

// MACDSRBreakUp is 1 on bars where price traded above a live resistance level.
func MACDSRBreakUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.breakUp })
}

// MACDSRNewSupport is 1 on bars where a MACD bullish cross created a support level.
func MACDSRNewSupport(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.newSupport })
}

// MACDSRNewResistance is 1 on bars where a MACD bearish cross created a resistance level.
func MACDSRNewResistance(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.newResistance })
}

// MACDSRNewLevel is 1 on bars where a MACD cross in either direction created
// a level (the script's line-colour flip: blue→orange or orange→blue).
func MACDSRNewLevel(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.newLevel })
}

// MACDSRSupportCount is the number of live support levels.
func MACDSRSupportCount(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.supportCount })
}

// MACDSRResistanceCount is the number of live resistance levels.
func MACDSRResistanceCount(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return macdSRSeries(data, params, func(r macdSRResult) []float64 { return r.resistCount })
}
