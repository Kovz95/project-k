package indicator

import (
	"fmt"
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
//	break_rule     string "wick" | "close"            (default wick: a low under a
//	                      support, or a high over a resistance, removes it;
//	                      'close' needs the close through it, Charts' "Close through")
//
// fast_period / slow_period / signal_period are accepted as aliases.
//
// Charts draws the book itself, every level with its span, from MACDSRLevels
// (a record function, records.go): the same book, and the script's
// higher-timeframe sets on the chart's bars.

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
	closeBreak                              bool // break_rule='close'
}

func parseMACDSRParams(params map[string]interface{}) (macdSRParams, error) {
	fast, slow, signal := macdParams(params)
	rule, err := paramChoice(params, "break_rule", "wick", "wick", "close")
	if err != nil {
		return macdSRParams{}, err
	}
	p := macdSRParams{
		closeBreak: rule == "close",
		fast:       fast,
		slow:       slow,
		signal:     signal,
		lookback:   paramInt(params, "lookback", 6),
		maxLevels:  paramInt(params, "max_levels", 20),
		oscSMA:     strings.EqualFold(paramString(params, "ma_type", "EMA"), "SMA"),
		sigSMA:     strings.EqualFold(paramString(params, "signal_ma_type", "EMA"), "SMA"),
	}
	if p.lookback < 1 {
		p.lookback = 1
	}
	if p.maxLevels < 1 {
		p.maxLevels = 1
	}
	return p, nil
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

// macdSRSeed is a level a MACD cross sets: its price and side, the bar of the
// swing extreme it was taken from (the anchor) and the first bar it stands on.
type macdSRSeed struct {
	price           float64
	support         bool
	anchor, created int
}

// macdSRLevel is a level in the book: its seed, the bar it ended on (-1 while it
// stands) and whether price broke it (else it was the oldest past max_levels).
type macdSRLevel struct {
	macdSRSeed
	end    int
	broken bool
}

// swingAt is the bar of the highest (high) or lowest value of vals over the n
// bars to i, the latest on a tie, missing values skipped: -1 when fewer than n
// bars exist or every value is missing (Charts' swingExtreme).
func swingAt(vals []float64, i, n int, high bool) int {
	if i < n-1 {
		return -1
	}
	best := -1
	for k := i; k > i-n && k >= 0; k-- {
		v := vals[k]
		if math.IsNaN(v) || math.IsInf(v, 0) {
			continue
		}
		if best < 0 || (high && v > vals[best]) || (!high && v < vals[best]) {
			best = k
		}
	}
	return best
}

// macdSRCrossSeeds are the levels the MACD's crosses on these bars set, in bar
// order: a cross down sets a resistance at the highest high of the last
// `lookback` bars, a cross up a support at the lowest low.
func macdSRCrossSeeds(high, low, close []float64, p macdSRParams) []macdSRSeed {
	line, sig := macdSRLines(close, p)
	up := crossUp(line, sig)
	dn := crossDown(line, sig)
	var seeds []macdSRSeed
	for i := range close {
		if dn[i] == 1 {
			if a := swingAt(high, i, p.lookback, true); a >= 0 {
				seeds = append(seeds, macdSRSeed{price: high[a], anchor: a, created: i})
			}
		}
		if up[i] == 1 {
			if a := swingAt(low, i, p.lookback, false); a >= 0 {
				seeds = append(seeds, macdSRSeed{price: low[a], support: true, anchor: a, created: i})
			}
		}
	}
	return seeds
}

// macdSRHigherSeeds are a higher timeframe's levels for the book on the chart's
// own bars (the script's processTF). period numbers the higher bar each chart
// bar falls in, ascending; a higher bar is its chart bars' highest high, lowest
// low and last close. A cross on higher bar j sets its level on the first chart
// bar after j ends (none while j is the last, still open), priced at the higher
// bars' swing extreme and anchored at that higher bar's first chart bar.
func macdSRHigherSeeds(data *OHLCV, period []float64, p macdSRParams) []macdSRSeed {
	n := len(data.Close)
	var hh, hl, hc []float64
	var first, last []int
	for i := 0; i < n; i++ {
		if i == 0 || period[i] != period[i-1] {
			hh, hl, hc = append(hh, data.High[i]), append(hl, data.Low[i]), append(hc, data.Close[i])
			first, last = append(first, i), append(last, i)
			continue
		}
		j := len(hh) - 1
		hh[j] = math.Max(hh[j], data.High[i])
		hl[j] = math.Min(hl[j], data.Low[i])
		hc[j] = data.Close[i]
		last[j] = i
	}
	var seeds []macdSRSeed
	for _, s := range macdSRCrossSeeds(hh, hl, hc, p) {
		created := last[s.created] + 1
		if created > n-1 {
			continue
		}
		s.created, s.anchor = created, first[s.anchor]
		seeds = append(seeds, s)
	}
	return seeds
}

// macdSRBook replays the script's level book on the bars: each seed joins on
// its bar, the oldest go once more than max_levels stand, and a level goes the
// first bar after its anchor that trades through it (a low under a support, a
// high over a resistance; with break_rule='close', the close). It returns every
// level in the order they joined; each, when given, sees every bar's changes.
func macdSRBook(data *OHLCV, seeds []macdSRSeed, p macdSRParams, each func(i int, live []*macdSRLevel, joined, broke []*macdSRLevel)) []*macdSRLevel {
	n := len(data.Close)
	all := make([]*macdSRLevel, 0, len(seeds))
	live := make([]*macdSRLevel, 0, p.maxLevels+1)
	var joined, broke []*macdSRLevel
	si := 0
	for i := 0; i < n; i++ {
		joined, broke = joined[:0], broke[:0]
		// 1. New levels on this bar (the script adds before pruning).
		for si < len(seeds) && seeds[si].created <= i {
			lv := &macdSRLevel{macdSRSeed: seeds[si], end: -1}
			si++
			if lv.created < i {
				continue // a seed for a bar before the first: never in the book
			}
			all = append(all, lv)
			live = append(live, lv)
			joined = append(joined, lv)
		}
		// 2. Cap the book, oldest first.
		for len(live) > p.maxLevels {
			live[0].end = i
			live = live[1:]
		}
		// 3. Drop levels price traded through on a bar after their anchor.
		kept := live[:0]
		for _, lv := range live {
			through := false
			if i > lv.anchor {
				c := data.Close[i]
				switch {
				case lv.support && p.closeBreak:
					through = c < lv.price
				case lv.support:
					through = data.Low[i] < lv.price
				case p.closeBreak:
					through = c > lv.price
				default:
					through = data.High[i] > lv.price
				}
			}
			if through {
				lv.end, lv.broken = i, true
				broke = append(broke, lv)
				continue
			}
			kept = append(kept, lv)
		}
		live = kept
		if each != nil {
			each(i, live, joined, broke)
		}
	}
	return all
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
	seeds := macdSRCrossSeeds(data.High, data.Low, data.Close, p)
	macdSRBook(data, seeds, p, func(i int, live, joined, broke []*macdSRLevel) {
		for _, lv := range joined {
			if lv.support {
				r.newSupport[i] = 1
			} else {
				r.newResistance[i] = 1
			}
			r.newLevel[i] = 1
		}
		for _, lv := range broke {
			if lv.support {
				r.breakDown[i] = 1
			} else {
				r.breakUp[i] = 1
			}
		}
		// Snapshot the book: nearest support is the highest live support (all
		// live supports sit at or below the bar's low), nearest resistance the
		// lowest live resistance.
		bestSup, bestRes := math.NaN(), math.NaN()
		supCount, resCount := 0, 0
		for _, lv := range live {
			if lv.support {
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
	})
	return r
}

// macdSRLevelWidth is the numbers a row of MACDSRLevels holds.
const macdSRLevelWidth = 6

// MACDSRLevels is the level book as Charts draws it: every level ever set, in
// the order they joined, one row each of price, side (1 support, -1
// resistance), anchor bar, first bar, the bar it ended on (-1 while it stands)
// and why (0 standing, 1 broken, 2 dropped as the oldest). period, when given,
// numbers each bar's higher-timeframe period, and the book is that timeframe's
// levels on these bars (macdSRHigherSeeds). A record function (records.go).
func MACDSRLevels(data *OHLCV, params map[string]interface{}, period []float64) ([]float64, int, error) {
	if err := data.Validate(); err != nil {
		return nil, 0, err
	}
	p, err := parseMACDSRParams(params)
	if err != nil {
		return nil, 0, err
	}
	n := data.Len()
	var seeds []macdSRSeed
	switch {
	case period == nil:
		seeds = macdSRCrossSeeds(data.High, data.Low, data.Close, p)
	case len(period) != n:
		return nil, 0, fmt.Errorf("macd_sr_levels: %d periods for %d bars", len(period), n)
	default:
		seeds = macdSRHigherSeeds(data, period, p)
	}
	all := macdSRBook(data, seeds, p, nil)
	rows := make([]float64, 0, len(all)*macdSRLevelWidth)
	for _, lv := range all {
		side, why := -1.0, 0.0
		if lv.support {
			side = 1
		}
		switch {
		case lv.broken:
			why = 1
		case lv.end >= 0:
			why = 2
		}
		rows = append(rows, lv.price, side, float64(lv.anchor), float64(lv.created), float64(lv.end), why)
	}
	return rows, macdSRLevelWidth, nil
}

func macdSRSeries(data *OHLCV, params map[string]interface{}, pick func(macdSRResult) []float64) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	p, err := parseMACDSRParams(params)
	if err != nil {
		return nil, err
	}
	return pick(computeMACDSR(data, p)), nil
}

// MACDSRLine is the MACD line exactly as the level engine computes it (SMA-seeded
// EMA or SMA per ma_type), so convergence signals on the colour flip use the
// same lines that create the levels.
func MACDSRLine(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	p, err := parseMACDSRParams(params)
	if err != nil {
		return nil, err
	}
	line, _ := macdSRLines(data.Close, p)
	return line, nil
}

// MACDSRSignal is the signal line paired with MACDSRLine (signal_ma_type honoured).
func MACDSRSignal(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := data.Validate(); err != nil {
		return nil, err
	}
	p, err := parseMACDSRParams(params)
	if err != nil {
		return nil, err
	}
	_, sig := macdSRLines(data.Close, p)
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
