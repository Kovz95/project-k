package indicator

import (
	"math"
)

// Bases: Charts' Bases (long sideways stretches), read on each bar as known on that bar (indicator-gaps-plan.md step 5).
// Since one-indicator-library step 8 part 2 Charts draws its boxes from here: the record function bases, which the
// door reads (reit-viz client/src/lib/engine/charts.ts computeBases).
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
	s, confirmed int
	lo, hi       float64
	failed, out  int
}

// baseFound is a base as the walk ends it: its first, last and confirming bar, box, length, height in %, tightness at
// its last bar, status (0 open at the last bar, 1 broke up, -1 down), the bar of the close that left it for good (-1
// while open) and its failed breaks.
type baseFound struct {
	start, end, confirmed        int
	top, bottom                  float64
	bars                         int
	heightPct, tightness         float64
	status, breakIdx, failedBrks int
}

// walkBases is Charts' Bases' walk: the events, each on the bar it was known, and the bases as they ended (a box a
// later failed break widened is drawn widened). The search for a base's start is most of its time, so it is written for
// it: no closure per window, √L and the regression's Σ(x−x̄)² per window length from tables, the drift only for a window
// that would be the tightest so far. Every decision is the first walk's (bases_ref_test.go), bit for bit.
func walkBases(closes []float64, minBarsIn, maxTightness, maxHeightPct float64) ([]baseEvent, []baseFound) {
	minBars := int(math.Max(10, jsRound(minBarsIn)))
	maxHeight := math.Log(1 + maxHeightPct/100)
	n := len(closes)
	if n < minBars {
		return nil, nil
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
	// The lowest and highest log close of any run of bars, from tables of runs of 2^k bars (the search's jumps).
	levels := 1
	for 1<<levels <= n {
		levels++
	}
	runMin, runMax := make([]float64, levels*n), make([]float64, levels*n)
	copy(runMin, y)
	copy(runMax, y)
	for k := 1; k < levels; k++ {
		half, row, prev := 1<<(k-1), k*n, (k-1)*n
		for i := 0; i+(1<<k) <= n; i++ {
			a, b := runMin[prev+i], runMin[prev+i+half]
			if b < a {
				a = b
			}
			runMin[row+i] = a
			a, b = runMax[prev+i], runMax[prev+i+half]
			if b > a {
				a = b
			}
			runMax[row+i] = a
		}
	}
	rangeMinMax := func(a, b int) (float64, float64) {
		k := 0
		for 1<<(k+1) <= b-a+1 {
			k++
		}
		row, j := k*n, b-(1<<k)+1
		lo, hi := runMin[row+a], runMax[row+a]
		if v := runMin[row+j]; v < lo {
			lo = v
		}
		if v := runMax[row+j]; v > hi {
			hi = v
		}
		return lo, hi
	}
	// Per window length L: √L, and L(L²−1)/12, the regression's Σ(x−x̄)².
	rootL, sxx := make([]float64, n+1), make([]float64, n+1)
	for L := 1; L <= n; L++ {
		l := float64(L)
		rootL[L], sxx[L] = math.Sqrt(l), (l*(l*l-1))/12
	}
	sigmaAt := func(i int) float64 {
		w := min(basesVolBars, i)
		if w <= 0 {
			return 0
		}
		return ((cumAbs[i+1] - cumAbs[i+1-w]) / float64(w)) * basesMadToSigma
	}
	// The tightness of [s, e] with box [lo, hi], and whether it is a base (the failed break's wider box).
	grade := func(s, e int, lo, hi, sigma float64) (float64, bool) {
		h := hi - lo
		if !(h > 0) || !(sigma > 0) || h > maxHeight {
			return 0, false
		}
		L := e - s + 1
		t := h / (basesRangeK * sigma * rootL[L])
		mx := float64(s+e) / 2
		sxy := cumXY[e+1] - cumXY[s] - mx*(cumY[e+1]-cumY[s])
		if t <= maxTightness && math.Abs((sxy/sxx[L])*float64(L-1)) <= basesMaxDrift*h {
			return t, true
		}
		return 0, false
	}

	var events []baseEvent
	var found []baseFound
	note := func(idx, kind int, b *baseBox) {
		events = append(events, baseEvent{idx: idx, kind: kind, startIdx: b.s, top: math.Exp(b.hi), bottom: math.Exp(b.lo)})
	}
	push := func(b *baseBox, endIdx, status, breakIdx int) {
		bars := endIdx - b.s + 1
		found = append(found, baseFound{
			start: b.s, end: endIdx, confirmed: b.confirmed, top: math.Exp(b.hi), bottom: math.Exp(b.lo), bars: bars,
			heightPct: (math.Exp(b.hi-b.lo) - 1) * 100,
			tightness: (b.hi - b.lo) / (basesRangeK * sigmaAt(endIdx) * rootL[bars]),
			status:    status, breakIdx: breakIdx, failedBrks: b.failed,
		})
	}
	var open, broke *baseBox
	brokeIdx, brokeDir := 0, 0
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
			push(b, brokeIdx-1, brokeDir, brokeIdx)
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
				brokeDir = 1
				if kind == baseDown {
					brokeDir = -1
				}
				broke, brokeIdx, open = open, t, nil
			}
			continue
		}
		// Searching: the tightest qualifying window that ends at this bar. Without a typical move nothing qualifies.
		if !(sigma > 0) {
			continue
		}
		kSig := basesRangeK * sigma
		lo, hi, bestT := math.Inf(1), math.Inf(-1), math.Inf(1)
		bestS, bestLo, bestHi := -1, 0.0, 0.0
		yt, xyt := cumY[t+1], cumXY[t+1]
		first := max(floor, t-basesMaxBars+1)
		check := true // whether the box or the best changed since the last look ahead
		for s := t; s >= first; {
			if y[s] < lo {
				lo, check = y[s], true
			}
			if y[s] > hi {
				hi, check = y[s], true
			}
			h := hi - lo
			if h > maxHeight {
				break
			}
			L := t - s + 1
			if L >= minBars && h > 0 {
				if g := h / (kSig * rootL[L]); g <= maxTightness && g < bestT {
					mx := float64(s+t) / 2
					sxy := xyt - cumXY[s] - mx*(yt-cumY[s])
					if math.Abs((sxy/sxx[L])*float64(L-1)) <= basesMaxDrift*h {
						bestT, bestS, bestLo, bestHi, check = g, s, lo, hi, true
					}
				}
			}
			// The box only grows going back, so no window shorter than (h / (kSig·limit))² is tight enough, the limit
			// being the best so far or else the most allowed; a margin far wider than rounding keeps every window that
			// could be. Jump to the first that can, taking the box over the bars passed from the tables. Until the box
			// or the best changes, that length stays where it was, behind this window.
			next := s - 1
			if check && h > 0 {
				check = false
				limit := maxTightness
				if bestT < limit {
					limit = bestT
				}
				r := h / (kSig * limit)
				if need := r * r * (1 - 1e-9); need > float64(L+1) {
					if need >= float64(t-first+1) {
						break // none left can be
					}
					next = t - int(need) + 1
					a, b := rangeMinMax(next, s-1)
					if a < lo {
						lo = a
					}
					if b > hi {
						hi = b
					}
					check = true
				}
			}
			s = next
		}
		if bestS >= 0 {
			open = &baseBox{s: bestS, confirmed: t, lo: bestLo, hi: bestHi}
			note(t, baseConfirmed, open)
		}
	}
	if open != nil {
		push(open, n-1, 0, -1)
	} else if broke != nil {
		push(broke, brokeIdx-1, brokeDir, brokeIdx)
	}
	return events, found
}

// basesWidth is the bases record's row: its kind, 0 a base or 1 an event; for a base its first, last and confirming
// bar, top, bottom, bars, height in %, tightness, status (0 open, 1 broke up, -1 down), the bar of its break (NaN while
// open) and failed breaks; for an event its bar, kind (0 confirmed, 1 a break up, 2 down, 3 a failed break) and the
// base's first bar, top and bottom then, the rest NaN.
const basesWidth = 12

// Bases is Charts' Bases on these closes, for the door: the bases, then the walk's events. None on a series more than
// 2% of whose closes aren't above 0 (heights are in %, so a series around zero has no bases). Params: min_bars (126),
// max_tightness (a share of the normal range; else tightness, in %, 50), max_height (40).
func Bases(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	closes := data.Close
	bad := 0
	for _, c := range closes {
		if !(c > 0) {
			bad++
		}
	}
	rows := []float64{}
	if float64(bad) > float64(len(closes))*basesBadShare {
		return rows, basesWidth, nil
	}
	events, found := walkBases(closes, paramFloat(params, "min_bars", 126), basesTightness(params), paramFloat(params, "max_height", 40))
	nan := math.NaN()
	for _, b := range found {
		brk := nan
		if b.breakIdx >= 0 {
			brk = float64(b.breakIdx)
		}
		rows = append(rows, 0, float64(b.start), float64(b.end), float64(b.confirmed), b.top, b.bottom, float64(b.bars),
			b.heightPct, b.tightness, float64(b.status), brk, float64(b.failedBrks))
	}
	for _, e := range events {
		rows = append(rows, 1, float64(e.idx), float64(e.kind), float64(e.startIdx), e.top, e.bottom, nan, nan, nan, nan, nan, nan)
	}
	return rows, basesWidth, nil
}

// basesTightness is the tallest box allowed as a share of the normal range: max_tightness as given (the door sends
// Charts' share itself, never a percentage turned back), else tightness ÷ 100.
func basesTightness(params map[string]interface{}) float64 {
	if _, ok := params["max_tightness"]; ok {
		return paramFloat(params, "max_tightness", 0.5)
	}
	return paramFloat(params, "tightness", 50) / 100
}

// basesRead gives each bar's reading of one kind, from the walk's events up to it.
func basesRead(data *OHLCV, params map[string]interface{}, read func(t int, open bool, startIdx int, top, bottom, brk float64) float64) ([]float64, error) {
	closes := data.Close
	events, _ := walkBases(closes, paramFloat(params, "min_bars", 126), paramFloat(params, "tightness", 50)/100,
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
