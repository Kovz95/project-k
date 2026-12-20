package indicator

import (
	"math"
)

// Bases: Charts' Bases (long sideways stretches; reit-viz client/src/lib/bases.ts, computeBases' walk), read on each
// bar as known on that bar (indicator-gaps-plan.md step 5; Charts' baseReadings), number for number.
//
// A base is a run of at least min_bars bars whose closes stay in a box much shorter than a random walk with the
// stock's own typical move would cover in that time (tightness, % of that range), no taller than max_height % and
// without a steady climb or slide across it. The walk is causal: one base at a time, confirmed on the bar the
// tightest qualifying window ends; a close beyond the box by more than a typical bar's move is a break; a break that
// comes back inside soon after without going far is a failed break, and the base goes on (its box may take in the
// excursion). The readings come from the walk's events, so they never carry a box a later failed break widened, as
// the drawn box can.
//
//   - base_open: 1 in a base, else 0;
//   - base_bars: bars since the base's first bar, this one included (0 outside a base);
//   - base_top_pct, base_bottom_pct: from the close up to the box's top and down to its bottom, in % of the close
//     (no reading outside a base); slightly negative when the close is beyond an edge by less than a break;
//   - base_break: 1 on the bar of a break up, -1 down, else 0 (a break that later fails included).
//
// No reading on a bar where more than 2% of the closes so far aren't above 0: heights are in %, so a series around
// zero has no bases (Charts' drawing applies the rule as of its last bar). σ reads 500 bars and the start search
// 1,500, and the walk carries its state from the first bar, so an alert loads every stored bar (start.go).
//
// Params: min_bars (126: Charts' daily; 52 weekly, 24 monthly, 140 hourly), tightness (50), max_height (40).

const (
	basesVolBars  = 500
	basesMaxBars  = 1500
	basesMaxDrift = 0.5
	basesFarOut   = 0.5
	basesPatience = 0.1
	basesBreakPct = 0.005 // keyTechnicals.ts KEY_DEFAULTS.breakPct
	basesBadShare = 0.02
)

var (
	basesRangeK     = math.Sqrt(8 / math.Pi)
	basesMadToSigma = math.Sqrt(math.Pi / 2)
)

const (
	baseConfirmed = iota
	baseUp
	baseDown
	baseFailed
)

type baseEvent struct {
	idx, kind, startIdx int
	top, bottom         float64
}

type baseBox struct {
	s           int
	lo, hi      float64
	failed, out int
}

// walkBases is computeBases' walk: the events, each on the bar it was known.
func walkBases(closes []float64, minBarsIn, maxTightness, maxHeightPct float64) []baseEvent {
	minBars := int(math.Max(10, jsRound(minBarsIn)))
	maxHeight := math.Log(1 + maxHeightPct/100)
	n := len(closes)
	if n < minBars {
		return nil
	}
	// Log closes (a bad print carries the previous close), |move| and regression prefix sums.
	y := make([]float64, n)
	for i, c := range closes {
		if c > 0 {
			y[i] = math.Log(c)
		} else if i > 0 {
			y[i] = y[i-1]
		}
	}
	cumAbs, cumY, cumXY := make([]float64, n+1), make([]float64, n+1), make([]float64, n+1)
	for i := 0; i < n; i++ {
		move := 0.0
		if i > 0 {
			move = math.Abs(y[i] - y[i-1])
		}
		cumAbs[i+1] = cumAbs[i] + move
		cumY[i+1] = cumY[i] + y[i]
		cumXY[i+1] = cumXY[i] + float64(i)*y[i]
	}
	sigmaAt := func(i int) float64 {
		w := basesVolBars
		if i < w {
			w = i
		}
		if w <= 0 {
			return 0
		}
		return ((cumAbs[i+1] - cumAbs[i+1-w]) / float64(w)) * basesMadToSigma
	}
	// The fitted change from the first to the last bar of [s, e].
	driftOf := func(s, e int) float64 {
		l := float64(e - s + 1)
		mx := float64(s+e) / 2
		sxy := cumXY[e+1] - cumXY[s] - mx*(cumY[e+1]-cumY[s])
		return (sxy / ((l * (l*l - 1)) / 12)) * (l - 1)
	}
	// The tightness of [s, e] with box [lo, hi], and whether it is a base.
	grade := func(s, e int, lo, hi, sigma float64) (float64, bool) {
		h := hi - lo
		if !(h > 0) || !(sigma > 0) || h > maxHeight {
			return 0, false
		}
		t := h / (basesRangeK * sigma * math.Sqrt(float64(e-s+1)))
		if t <= maxTightness && math.Abs(driftOf(s, e)) <= basesMaxDrift*h {
			return t, true
		}
		return 0, false
	}

	var events []baseEvent
	note := func(idx, kind int, b *baseBox) {
		events = append(events, baseEvent{idx: idx, kind: kind, startIdx: b.s, top: math.Exp(b.hi), bottom: math.Exp(b.lo)})
	}
	var open, broke *baseBox
	brokeIdx := 0
	floor := 0 // a new base can't start before this bar
	for t := minBars - 1; t < n; t++ {
		sigma := sigmaAt(t)
		if broke != nil {
			b := broke
			if y[t] <= b.hi && y[t] >= b.lo {
				lo, hi := b.lo, b.hi
				for i := brokeIdx; i <= t; i++ {
					if y[i] < lo {
						lo = y[i]
					}
					if y[i] > hi {
						hi = y[i]
					}
				}
				back := *b
				if _, wider := grade(b.s, t, lo, hi, sigma); wider {
					back.lo, back.hi = lo, hi
				}
				back.failed = b.failed + 1
				back.out = b.out + (t - brokeIdx)
				open, broke = &back, nil
				note(t, baseFailed, open)
				continue
			}
			away := math.Max(y[t]-b.hi, b.lo-y[t])
			patience := int(math.Max(5, jsRound(float64(brokeIdx-b.s)*basesPatience)))
			if away <= basesFarOut*(b.hi-b.lo) && b.out+t-brokeIdx < patience {
				continue
			}
			floor = brokeIdx
			broke = nil
		}
		if open != nil {
			buf := math.Max(basesBreakPct, sigma)
			kind := -1
			if y[t] > open.hi+buf {
				kind = baseUp
			} else if y[t] < open.lo-buf {
				kind = baseDown
			}
			if kind >= 0 {
				note(t, kind, open)
				broke, brokeIdx, open = open, t, nil
			}
			continue
		}
		// Searching: the tightest qualifying window that ends at this bar.
		lo, hi, bestT := math.Inf(1), math.Inf(-1), math.Inf(1)
		var best *baseBox
		first := t - basesMaxBars + 1
		if first < floor {
			first = floor
		}
		for s := t; s >= first; s-- {
			if y[s] < lo {
				lo = y[s]
			}
			if y[s] > hi {
				hi = y[s]
			}
			if hi-lo > maxHeight {
				break
			}
			if t-s+1 < minBars {
				continue
			}
			if g, ok := grade(s, t, lo, hi, sigma); ok && g < bestT {
				bestT, best = g, &baseBox{s: s, lo: lo, hi: hi}
			}
		}
		if best != nil {
			open = best
			note(t, baseConfirmed, best)
		}
	}
	return events
}

// basesRead gives each bar's reading of one kind, from the walk's events up to it.
func basesRead(data *OHLCV, params map[string]interface{}, read func(t int, open bool, startIdx int, top, bottom, brk float64) float64) ([]float64, error) {
	closes := data.Close
	events := walkBases(closes, paramFloat(params, "min_bars", 126), paramFloat(params, "tightness", 50)/100,
		paramFloat(params, "max_height", 40))
	out := make([]float64, len(closes))
	bad, e, open, startIdx, top, bottom := 0, 0, false, 0, math.NaN(), math.NaN()
	for t, c := range closes {
		brk := 0.0
		for ; e < len(events) && events[e].idx == t; e++ {
			ev := events[e]
			open = ev.kind == baseConfirmed || ev.kind == baseFailed
			switch ev.kind {
			case baseUp:
				brk = 1
			case baseDown:
				brk = -1
			}
			startIdx, top, bottom = ev.startIdx, ev.top, ev.bottom
		}
		if !(c > 0) {
			bad++
		}
		if float64(bad) > float64(t+1)*basesBadShare {
			out[t] = math.NaN()
			continue
		}
		out[t] = read(t, open, startIdx, top, bottom, brk)
	}
	return out, nil
}

// BaseOpen is 1 in a base, else 0.
func BaseOpen(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return basesRead(data, params, func(_ int, open bool, _ int, _, _, _ float64) float64 {
		if open {
			return 1
		}
		return 0
	})
}

// BaseBars is how many bars the base has run, this one included; 0 outside a base.
func BaseBars(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return basesRead(data, params, func(t int, open bool, startIdx int, _, _, _ float64) float64 {
		if open {
			return float64(t - startIdx + 1)
		}
		return 0
	})
}

// BaseTopPct is how far the box's top is above the close, in % of the close.
func BaseTopPct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return basesRead(data, params, func(t int, open bool, _ int, top, _, _ float64) float64 {
		c := data.Close[t]
		if !open || !(c > 0) {
			return math.NaN()
		}
		return ((top - c) / c) * 100
	})
}

// BaseBottomPct is how far the box's bottom is below the close, in % of the close.
func BaseBottomPct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return basesRead(data, params, func(t int, open bool, _ int, _, bottom, _ float64) float64 {
		c := data.Close[t]
		if !open || !(c > 0) {
			return math.NaN()
		}
		return ((c - bottom) / c) * 100
	})
}

// BaseBreak is 1 on the bar of a break up, -1 down, else 0.
func BaseBreak(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	return basesRead(data, params, func(_ int, _ bool, _ int, _, _, brk float64) float64 { return brk })
}
