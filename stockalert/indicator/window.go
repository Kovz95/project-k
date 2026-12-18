package indicator

import "math"

// Faster ways to read rolling windows, giving the same numbers bit for bit as reading each window afresh. Charts draws
// with the engine built as WebAssembly (reit-viz/docs/one-indicator-library-plan.md step 3), and there a loop over every
// bar of every window costs several times what it costs natively. Each function that uses these helpers is held to its
// old self by window_test.go:
//   - a sorted window is the same values in the same order as sorting each window;
//   - a sliding high or low is the same value as scanning for it;
//   - a sum is still added up bar by bar in the old order, only without copying the window first.

// nanCounts: c[i] is how many of x[0..i−1] are NaN, so the window x[a..b] holds one when c[b+1] > c[a].
func nanCounts(x []float64) []int {
	c := make([]int, len(x)+1)
	for i, v := range x {
		c[i+1] = c[i]
		if math.IsNaN(v) {
			c[i+1]++
		}
	}
	return c
}

// hasNaN: the window x[a..b] of nanCounts' c holds a NaN.
func hasNaN(c []int, a, b int) bool { return c[b+1] > c[a] }

// slidingMax: out[i] is the largest value of x[i−w+1 .. i] (of x[0 .. i] while i < w−1), NaN left out, −Inf when the
// window has none: what a scan `if v > hi { hi = v }` from −Inf finds. A monotonic queue, so each bar is read twice at
// most however long the window.
func slidingMax(x []float64, w int) []float64 { return slidingExtreme(x, w, true) }

// slidingMin: as slidingMax, the smallest, +Inf when the window has none.
func slidingMin(x []float64, w int) []float64 { return slidingExtreme(x, w, false) }

func slidingExtreme(x []float64, w int, isMax bool) []float64 {
	out := make([]float64, len(x))
	empty := math.Inf(1)
	if isMax {
		empty = math.Inf(-1)
	}
	if w <= 0 {
		for i := range out {
			out[i] = empty
		}
		return out
	}
	// q holds the indexes of the bars that can still be the window's extreme, oldest first, their values falling (max)
	// or rising (min); q[head:] is the queue.
	q := make([]int, 0, len(x))
	head := 0
	for i, v := range x {
		if head < len(q) && q[head] <= i-w {
			head++
		}
		if !math.IsNaN(v) {
			for len(q) > head {
				last := x[q[len(q)-1]]
				if isMax && last > v || !isMax && last < v {
					break
				}
				q = q[:len(q)-1]
			}
			q = append(q, i)
		}
		if head < len(q) {
			out[i] = x[q[head]]
		} else {
			out[i] = empty
		}
	}
	return out
}

// sortedWindow keeps a sliding window's values in ascending order, NaN left out (counted in nans), so each window's
// percentiles are read without copying and sorting it again. It holds the same values in the same order as
// sort.Float64s puts the window in, so a percentile read from it is the same number.
type sortedWindow struct {
	s    []float64
	nans int
}

// lower: the first index whose value isn't below v.
func (w *sortedWindow) lower(v float64) int {
	lo, hi := 0, len(w.s)
	for lo < hi {
		m := int(uint(lo+hi) >> 1)
		if w.s[m] < v {
			lo = m + 1
		} else {
			hi = m
		}
	}
	return lo
}

// upper: the first index whose value is above v, so how many are at or below it.
func (w *sortedWindow) upper(v float64) int {
	lo, hi := 0, len(w.s)
	for lo < hi {
		m := int(uint(lo+hi) >> 1)
		if w.s[m] <= v {
			lo = m + 1
		} else {
			hi = m
		}
	}
	return lo
}

func (w *sortedWindow) add(v float64) {
	if math.IsNaN(v) {
		w.nans++
		return
	}
	i := w.lower(v)
	w.s = append(w.s, 0)
	copy(w.s[i+1:], w.s[i:])
	w.s[i] = v
}

// remove takes out a value the window holds.
func (w *sortedWindow) remove(v float64) {
	if math.IsNaN(v) {
		w.nans--
		return
	}
	i := w.lower(v)
	copy(w.s[i:], w.s[i+1:])
	w.s = w.s[:len(w.s)-1]
}

// slide moves the window on to x[i−n+1 .. i]: x[i] comes in, x[i−n] goes out.
func (w *sortedWindow) slide(x []float64, i, n int) {
	w.add(x[i])
	if i >= n {
		w.remove(x[i-n])
	}
}

// absChanges: |x[j] − x[j−1]| for each bar, NaN at bar 0 and where either is NaN.
func absChanges(x []float64) []float64 {
	d := make([]float64, len(x))
	for j := range d {
		d[j] = math.NaN()
		if j > 0 {
			d[j] = math.Abs(x[j] - x[j-1])
		}
	}
	return d
}

// pathAt: the sum of the absolute bar-to-bar changes over the period ending at i, added up from the oldest as pathOf
// did, NaN when one is NaN; absd from absChanges.
func pathAt(absd []float64, i, period int) float64 {
	path := 0.0
	for _, d := range absd[i-period+1 : i+1] {
		path += d
	}
	return path
}

// sumInOrder: Σ xs added up from the first, as a plain loop from 0 adds it: the same additions in the same order, eight
// to a pass, since WebAssembly pays for each pass of a loop and for each bounds check.
func sumInOrder(xs []float64) float64 {
	s := 0.0
	i := 0
	for ; i+8 <= len(xs); i += 8 {
		x := xs[i : i+8 : i+8] // eight at fixed places: no bounds check on each
		s += x[0]
		s += x[1]
		s += x[2]
		s += x[3]
		s += x[4]
		s += x[5]
		s += x[6]
		s += x[7]
	}
	for _, v := range xs[i:] {
		s += v
	}
	return s
}

// dotInOrder: Σ w[k]·x[k] added up from the first, as a plain loop from 0 adds it, four to a pass; x is as long as w.
func dotInOrder(w, x []float64) float64 {
	x = x[:len(w)]
	s := 0.0
	for len(w) >= 4 {
		s += w[0] * x[0]
		s += w[1] * x[1]
		s += w[2] * x[2]
		s += w[3] * x[3]
		w, x = w[4:], x[4:]
	}
	for k, v := range w {
		s += v * x[k]
	}
	return s
}

// sum2InOrder: Σ a and Σ b, each added up in order as sumInOrder does; b is as long as a.
func sum2InOrder(a, b []float64) (sa, sb float64) {
	b = b[:len(a)]
	for len(a) >= 4 {
		sa += a[0]
		sb += b[0]
		sa += a[1]
		sb += b[1]
		sa += a[2]
		sb += b[2]
		sa += a[3]
		sb += b[3]
		a, b = a[4:], b[4:]
	}
	for k, v := range a {
		sa += v
		sb += b[k]
	}
	return sa, sb
}

// centeredSums: with dx = x − mx and dy = y − my for each pair, Σ dx·dy, Σ dx² and Σ dy², each added up in order as a
// plain loop adds them; ys is as long as xs.
func centeredSums(xs []float64, mx float64, ys []float64, my float64) (cov, varX, varY float64) {
	ys = ys[:len(xs)]
	for len(xs) >= 4 {
		x, y := xs[:4:4], ys[:4:4]
		dx, dy := x[0]-mx, y[0]-my
		cov += dx * dy
		varX += dx * dx
		varY += dy * dy
		dx, dy = x[1]-mx, y[1]-my
		cov += dx * dy
		varX += dx * dx
		varY += dy * dy
		dx, dy = x[2]-mx, y[2]-my
		cov += dx * dy
		varX += dx * dx
		varY += dy * dy
		dx, dy = x[3]-mx, y[3]-my
		cov += dx * dy
		varX += dx * dx
		varY += dy * dy
		xs, ys = xs[4:], ys[4:]
	}
	for k, x := range xs {
		dx, dy := x-mx, ys[k]-my
		cov += dx * dy
		varX += dx * dx
		varY += dy * dy
	}
	return cov, varX, varY
}

// weightedCentered: with dy = y − my for each y, Σ w·dy and Σ dy², each added up in order; w is as long as ys.
func weightedCentered(w, ys []float64, my float64) (cov, ssy float64) {
	w = w[:len(ys)]
	for len(ys) >= 4 {
		a, y := w[:4:4], ys[:4:4]
		dy := y[0] - my
		cov += a[0] * dy
		ssy += dy * dy
		dy = y[1] - my
		cov += a[1] * dy
		ssy += dy * dy
		dy = y[2] - my
		cov += a[2] * dy
		ssy += dy * dy
		dy = y[3] - my
		cov += a[3] * dy
		ssy += dy * dy
		w, ys = w[4:], ys[4:]
	}
	for k, y := range ys {
		dy := y - my
		cov += w[k] * dy
		ssy += dy * dy
	}
	return cov, ssy
}
