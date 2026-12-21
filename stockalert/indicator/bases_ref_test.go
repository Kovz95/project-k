package indicator

import "math"

// walkBasesRef is the walk as it was written first, closure by closure (Charts' TypeScript's shape): walkBases is held
// to it bit for bit.
func walkBasesRef(closes []float64, minBarsIn, maxTightness, maxHeightPct float64) ([]baseEvent, []baseFound) {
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
	var found []baseFound
	note := func(idx, kind int, b *baseBox) {
		events = append(events, baseEvent{idx: idx, kind: kind, startIdx: b.s, top: math.Exp(b.hi), bottom: math.Exp(b.lo)})
	}
	push := func(b *baseBox, endIdx, status, breakIdx int) {
		bars := endIdx - b.s + 1
		found = append(found, baseFound{
			start: b.s, end: endIdx, confirmed: b.confirmed, top: math.Exp(b.hi), bottom: math.Exp(b.lo), bars: bars,
			heightPct: (math.Exp(b.hi-b.lo) - 1) * 100,
			tightness: (b.hi - b.lo) / (basesRangeK * sigmaAt(endIdx) * math.Sqrt(float64(bars))),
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
				bestT, best = g, &baseBox{s: s, confirmed: t, lo: lo, hi: hi}
			}
		}
		if best != nil {
			open = best
			note(t, baseConfirmed, best)
		}
	}
	if open != nil {
		push(open, n-1, 0, -1)
	} else if broke != nil {
		push(broke, brokeIdx-1, brokeDir, brokeIdx)
	}
	return events, found
}
