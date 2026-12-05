package breadth

// The study behind the Breadth drill-down (reit-viz/docs/breadth-universe-plan.md
// §6): how did names that were this far from their moving average do over the
// next week, month and quarter, on their own and against their group?
//
// For every member and every bar with an average:
//   - distance = close / MA − 1, in %;
//   - its percentile among the member's own earlier distances (expanding, so
//     no reading sees the future; MinHistory earlier readings first);
//   - the forward return over h of the member's sessions, raw and minus the
//     group's equal-weight index over the same calendar window (excess).
//
// Readings are bucketed by distance decile (the percentile) and by fixed
// distance bands. A window holding a daily move beyond ±50% (a bad tick or an
// unadjusted split) is left out, and so is that day in the group index.
//
// t-statistics come from the day-by-day average excess (one value per day, so
// 300 members on one day are not 300 tests) with the day count divided by the
// horizon, because consecutive windows overlap.

import (
	"math"
	"sort"
)

// Horizons are the forward windows, in the member's own sessions: about a
// week, a month and a quarter.
var Horizons = []int{5, 21, 63}

// MinHistory is how many earlier readings a distance needs before it gets a
// percentile (about a year).
const MinHistory = 252

// badMove: a daily return beyond this is treated as a data error.
const badMove = 0.5

// BandEdges split distance (%) into the study's fixed bands: ≤ −10, −10 to −5,
// −5 to −2, −2 to 0, 0 to 2, 2 to 5, 5 to 10, ≥ 10.
var BandEdges = []float64{-10, -5, -2, 0, 2, 5, 10}

// BandLabels name the bands in order.
var BandLabels = []string{"≤ −10%", "−10 to −5%", "−5 to −2%", "−2 to 0%", "0 to 2%", "2 to 5%", "5 to 10%", "≥ 10%"}

// StudyMember is one member's bars and the average its distance is measured from.
type StudyMember struct {
	Symbol string
	Days   []int32
	Close  []float64
	MA     []float64 // aligned with Close; NaN in the warmup
}

// Cell is one bucket's forward returns over one horizon.
type Cell struct {
	Horizon    int
	N          int     // readings with a forward return
	Days       int     // distinct days among them
	MeanRaw    float64 // %
	MeanExcess float64 // % vs the group's equal-weight index
	Hit        float64 // % of readings whose excess was above 0
	T          float64 // of the excess; NaN with too few days
}

// Bucket is a decile or band: its distance range, how many readings fell in
// it, and the forward returns after them.
type Bucket struct {
	Label        string
	// Lo, Hi: the distance range (%). A decile: the middle half of its
	// readings (25th to 75th percentile); a band: its edges (±Inf open); a
	// breadth quintile: the group's lowest and highest % above in it.
	Lo, Hi       float64
	Readings     int
	Cells        []Cell // one per horizon
	MembersToday int    // members in this bucket on the last day
}

// MemberReading is a member on its last bar.
type MemberReading struct {
	DistancePct float64
	Pctile      float64 // vs the member's earlier readings; NaN without MinHistory of them
	Decile      int     // 0-9, -1 unknown
	Band        int     // 0-7, -1 unknown
	// Past: this member's own forward returns after its earlier readings in
	// today's decile, one per horizon (nil when the decile is unknown).
	Past []Cell
}

// DistPoint is a member's distance on one day, for its chart.
type DistPoint struct {
	Day         int32
	DistancePct float64
	Pctile      float64
}

// MemberStudy is one member's full tables.
type MemberStudy struct {
	Deciles []Bucket
	Bands   []Bucket
	AllDays []Cell
	History []DistPoint
}

// GroupStudy is every member pooled, plus the group's own breadth.
type GroupStudy struct {
	Deciles []Bucket
	Bands   []Bucket
	AllDays []Cell
	// By the group's % above, as a percentile of its own earlier readings
	// (quintiles), the group index's forward return over 5 / 21 / 63 of its
	// sessions.
	BreadthQuintiles   []Bucket
	BreadthAllDays     []Cell
	BreadthPctileToday float64
	BreadthQuintile    int // -1 unknown
	From               int32
	Members            map[string]MemberReading
}

// obs is one member reading.
type obs struct {
	day    int32
	di     int32 // day − the group index's first day
	dist   float64
	pctile float64
	decile int8
	band   int8
	raw    [3]float64 // NaN when the window runs past the data or holds a bad move
	exc    [3]float64
}

// groupIndex is an equal-weight index of the members' daily returns on
// calendar days lo..hi; level[d-lo] is the index after day d.
type groupIndex struct {
	lo    int32
	level []float64
}

func (g groupIndex) at(day int32) float64 {
	i := int(day - g.lo)
	if i < 0 || i >= len(g.level) {
		return math.NaN()
	}
	return g.level[i]
}

func buildGroupIndex(members []StudyMember) groupIndex {
	lo, hi := int32(math.MaxInt32), int32(math.MinInt32)
	for _, m := range members {
		if len(m.Days) > 0 {
			lo = min(lo, m.Days[0])
			hi = max(hi, m.Days[len(m.Days)-1])
		}
	}
	if lo > hi {
		return groupIndex{}
	}
	n := int(hi-lo) + 1
	sum := make([]float64, n)
	cnt := make([]int32, n)
	for _, m := range members {
		for t := 1; t < len(m.Close); t++ {
			a, b := m.Close[t-1], m.Close[t]
			if a <= 0 || b <= 0 {
				continue
			}
			r := b/a - 1
			if math.Abs(r) > badMove {
				continue
			}
			i := int(m.Days[t] - lo)
			sum[i] += r
			cnt[i]++
		}
	}
	level := make([]float64, n)
	l := 1.0
	for i := 0; i < n; i++ {
		if cnt[i] > 0 {
			l *= 1 + sum[i]/float64(cnt[i])
		}
		level[i] = l
	}
	return groupIndex{lo: lo, level: level}
}

// fenwick counts inserted ranks.
type fenwick []int32

func (f fenwick) add(i int) {
	for i++; i < len(f); i += i & -i {
		f[i]++
	}
}

func (f fenwick) sum(i int) int { // count of ranks ≤ i
	s := int32(0)
	for i++; i > 0; i -= i & -i {
		s += f[i]
	}
	return int(s)
}

// expandingPctiles: for each finite v[i], the share (%) of earlier finite
// values at or below it, once there are min of them; NaN otherwise.
func expandingPctiles(v []float64, minPrior int) []float64 {
	uniq := make([]float64, 0, len(v))
	for _, x := range v {
		if !math.IsNaN(x) {
			uniq = append(uniq, x)
		}
	}
	sort.Float64s(uniq)
	k := 0
	for _, x := range uniq {
		if k == 0 || uniq[k-1] != x {
			uniq[k] = x
			k++
		}
	}
	uniq = uniq[:k]
	f := make(fenwick, len(uniq)+1)
	out := make([]float64, len(v))
	prior := 0
	for i, x := range v {
		out[i] = math.NaN()
		if math.IsNaN(x) {
			continue
		}
		r := sort.SearchFloat64s(uniq, x)
		if prior >= minPrior {
			out[i] = 100 * float64(f.sum(r)) / float64(prior)
		}
		f.add(r)
		prior++
	}
	return out
}

func bandOf(dist float64) int8 {
	return int8(sort.SearchFloat64s(BandEdges, dist+1e-12)) // a distance on an edge goes to the band above it
}

func decileOf(p float64) int8 {
	if math.IsNaN(p) {
		return -1
	}
	return int8(min(9, int(p/10)))
}

// memberObs computes one member's readings.
func memberObs(m StudyMember, idx groupIndex) []obs {
	n := len(m.Close)
	dist := make([]float64, n)
	for t := 0; t < n; t++ {
		dist[t] = math.NaN()
		if t < len(m.MA) && m.MA[t] > 0 && !math.IsNaN(m.MA[t]) && m.Close[t] > 0 {
			dist[t] = (m.Close[t]/m.MA[t] - 1) * 100
		}
	}
	pct := expandingPctiles(dist, MinHistory)
	// bad[t]: daily moves beyond ±50% up to and including bar t.
	bad := make([]int32, n)
	for t := 1; t < n; t++ {
		bad[t] = bad[t-1]
		a, b := m.Close[t-1], m.Close[t]
		if a <= 0 || b <= 0 || math.Abs(b/a-1) > badMove {
			bad[t]++
		}
	}
	out := make([]obs, 0, n)
	for t := 0; t < n; t++ {
		if math.IsNaN(dist[t]) {
			continue
		}
		o := obs{day: m.Days[t], di: m.Days[t] - idx.lo, dist: dist[t], pctile: pct[t], decile: decileOf(pct[t]), band: bandOf(dist[t])}
		for k, h := range Horizons {
			o.raw[k], o.exc[k] = math.NaN(), math.NaN()
			if t+h >= n || bad[t+h] != bad[t] {
				continue
			}
			raw := m.Close[t+h]/m.Close[t] - 1
			g := idx.at(m.Days[t+h])/idx.at(m.Days[t]) - 1
			o.raw[k] = raw * 100
			if !math.IsNaN(g) {
				o.exc[k] = (raw - g) * 100
			}
		}
		out = append(out, o)
	}
	return out
}

// acc accumulates one bucket × horizon. A pooled table (many members a day)
// keeps each day's sum and count, for the day-clustered t; a single member's
// table (or the group's own breadth) has one reading a day, so its readings
// are its days.
type acc struct {
	n, hits             int
	sumRaw, sumX, sumSq float64
	daySum              []float64 // pooled only, indexed by day − the group index's first day
	dayCnt              []int32
}

func (a *acc) add(di int32, raw, exc float64) {
	if math.IsNaN(raw) || math.IsNaN(exc) {
		return
	}
	a.n++
	a.sumRaw += raw
	a.sumX += exc
	a.sumSq += exc * exc
	if exc > 0 {
		a.hits++
	}
	if a.daySum != nil {
		a.daySum[di] += exc
		a.dayCnt[di]++
	}
}

func (a *acc) cell(h int) Cell {
	c := Cell{Horizon: h, N: a.n, Days: a.n, MeanRaw: math.NaN(), MeanExcess: math.NaN(), Hit: math.NaN(), T: math.NaN()}
	if a.n == 0 {
		return c
	}
	c.MeanRaw = a.sumRaw / float64(a.n)
	c.MeanExcess = a.sumX / float64(a.n)
	c.Hit = 100 * float64(a.hits) / float64(a.n)
	if a.daySum == nil {
		c.T = tStat(a.sumX, a.sumSq, float64(a.n), h)
		return c
	}
	var d, sum, sq float64
	for i, k := range a.dayCnt {
		if k > 0 {
			m := a.daySum[i] / float64(k)
			d++
			sum += m
			sq += m * m
		}
	}
	c.Days = int(d)
	c.T = tStat(sum, sq, d, h)
	return c
}

// tStat of the mean of d values (given their sum and sum of squares), with d
// divided by the horizon because consecutive windows overlap. NaN under 2
// effective values or without spread.
func tStat(sum, sq, d float64, h int) float64 {
	eff := d / float64(max(1, h))
	if d < 2 || eff < 2 {
		return math.NaN()
	}
	mean := sum / d
	vr := (sq - d*mean*mean) / (d - 1)
	if vr <= 0 {
		return math.NaN()
	}
	return mean / math.Sqrt(vr/eff)
}

// tables buckets readings into deciles and bands.
type tables struct {
	dec, band [][3]acc
	all       [3]acc
	pooled    bool
	decDist   [][]float32 // each decile's distances, for its middle half
	bandN     []int
}

// newTables: nDays > 0 makes a pooled table over that many calendar days.
func newTables(nDays int) *tables {
	t := &tables{dec: make([][3]acc, 10), band: make([][3]acc, len(BandLabels)), decDist: make([][]float32, 10), bandN: make([]int, len(BandLabels)), pooled: nDays > 0}
	if t.pooled {
		dense := func(a *[3]acc) {
			for k := range a {
				a[k].daySum, a[k].dayCnt = make([]float64, nDays), make([]int32, nDays)
			}
		}
		for i := range t.dec {
			dense(&t.dec[i])
		}
		for i := range t.band {
			dense(&t.band[i])
		}
		dense(&t.all)
	}
	return t
}

func (t *tables) add(o obs) {
	t.bandN[o.band]++
	if o.decile >= 0 {
		t.decDist[o.decile] = append(t.decDist[o.decile], float32(o.dist))
	}
	for k := range Horizons {
		t.all[k].add(o.di, o.raw[k], o.exc[k])
		t.band[o.band][k].add(o.di, o.raw[k], o.exc[k])
		if o.decile >= 0 {
			t.dec[o.decile][k].add(o.di, o.raw[k], o.exc[k])
		}
	}
}

func cells(a *[3]acc) []Cell {
	out := make([]Cell, len(Horizons))
	for k, h := range Horizons {
		out[k] = a[k].cell(h)
	}
	return out
}

// deciles: each decile's range is the middle half of its readings (25th to
// 75th percentile). A decile ranks a day's distance among the name's earlier
// ones, so the distances in it drift as its history grows (and pooled, every
// name has its own): their lowest and highest overlap the next deciles'.
func (t *tables) deciles() []Bucket {
	out := make([]Bucket, 10)
	for i := range out {
		lo, hi := math.NaN(), math.NaN()
		if d := t.decDist[i]; len(d) > 0 {
			sort.Slice(d, func(a, b int) bool { return d[a] < d[b] })
			lo, hi = float64(d[len(d)/4]), float64(d[(len(d)*3)/4])
		}
		out[i] = Bucket{Label: decileLabel(i), Lo: lo, Hi: hi, Readings: len(t.decDist[i]), Cells: cells(&t.dec[i])}
	}
	return out
}

func (t *tables) bands() []Bucket {
	out := make([]Bucket, len(BandLabels))
	for i := range out {
		lo, hi := math.Inf(-1), math.Inf(1)
		if i > 0 {
			lo = BandEdges[i-1]
		}
		if i < len(BandEdges) {
			hi = BandEdges[i]
		}
		out[i] = Bucket{Label: BandLabels[i], Lo: lo, Hi: hi, Readings: t.bandN[i], Cells: cells(&t.band[i])}
	}
	return out
}

func decileLabel(i int) string {
	names := []string{"1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"}
	return names[i] + " decile"
}

// Study pools every member and reads each one's last bar. points is the
// group's breadth history (History over the same members); lastDay is the
// group's last day (a member whose last bar is StaleDays older has no reading
// today). detail names a member whose full tables to return as well ("" for
// none).
func Study(members []StudyMember, points []Point, lastDay int32, detail string) (GroupStudy, *MemberStudy) {
	idx := buildGroupIndex(members)
	pooled := newTables(len(idx.level))
	gs := GroupStudy{Members: make(map[string]MemberReading, len(members)), BreadthQuintile: -1, BreadthPctileToday: math.NaN()}
	var ms *MemberStudy
	decToday := make([]int, 10)
	bandToday := make([]int, len(BandLabels))
	for _, m := range members {
		o := memberObs(m, idx)
		if len(o) == 0 {
			continue
		}
		if gs.From == 0 || o[0].day < gs.From {
			gs.From = o[0].day
		}
		own := newTables(0)
		for _, x := range o {
			pooled.add(x)
			own.add(x)
		}
		last := o[len(o)-1]
		r := MemberReading{DistancePct: math.NaN(), Pctile: math.NaN(), Decile: -1, Band: -1}
		if len(m.Days) > 0 && last.day == m.Days[len(m.Days)-1] && lastDay-last.day < StaleDays {
			r.DistancePct, r.Pctile, r.Decile, r.Band = last.dist, last.pctile, int(last.decile), int(last.band)
			if r.Decile >= 0 {
				r.Past = cells(&own.dec[r.Decile])
				decToday[r.Decile]++
			}
			bandToday[r.Band]++
		}
		gs.Members[m.Symbol] = r
		if m.Symbol == detail {
			ms = &MemberStudy{Deciles: own.deciles(), Bands: own.bands(), AllDays: cells(&own.all)}
			for _, x := range o {
				ms.History = append(ms.History, DistPoint{Day: x.day, DistancePct: x.dist, Pctile: x.pctile})
			}
			for i := range ms.Deciles {
				if i == r.Decile {
					ms.Deciles[i].MembersToday = 1
				}
			}
			for i := range ms.Bands {
				if i == r.Band {
					ms.Bands[i].MembersToday = 1
				}
			}
		}
	}
	gs.Deciles, gs.Bands, gs.AllDays = pooled.deciles(), pooled.bands(), cells(&pooled.all)
	for i := range gs.Deciles {
		gs.Deciles[i].MembersToday = decToday[i]
	}
	for i := range gs.Bands {
		gs.Bands[i].MembersToday = bandToday[i]
	}
	gs.BreadthQuintiles, gs.BreadthAllDays, gs.BreadthPctileToday, gs.BreadthQuintile = breadthStudy(points, idx)
	return gs, ms
}

// breadthStudy: the group's % above as a percentile of its own earlier
// readings, in quintiles, and the group index's forward return after each.
func breadthStudy(points []Point, idx groupIndex) ([]Bucket, []Cell, float64, int) {
	pts := make([]Point, 0, len(points))
	for _, p := range points {
		if p.WithData > 0 {
			pts = append(pts, p)
		}
	}
	v := make([]float64, len(pts))
	for i, p := range pts {
		v[i] = Pct(p.Above, p.WithData)
	}
	pct := expandingPctiles(v, MinHistory)
	q := make([][3]acc, 5)
	var all [3]acc
	lo := []float64{math.Inf(1), math.Inf(1), math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := []float64{math.Inf(-1), math.Inf(-1), math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	n := make([]int, 5)
	for i, p := range pts {
		if math.IsNaN(pct[i]) {
			continue
		}
		b := min(4, int(pct[i]/20))
		n[b]++
		lo[b], hi[b] = math.Min(lo[b], v[i]), math.Max(hi[b], v[i])
		for k, h := range Horizons {
			if i+h >= len(pts) {
				continue
			}
			g := (idx.at(pts[i+h].Day)/idx.at(p.Day) - 1) * 100
			// The group against itself: raw and "excess" are the same number.
			q[b][k].add(0, g, g)
			all[k].add(0, g, g)
		}
	}
	labels := []string{"0–20th pctile", "20–40th", "40–60th", "60–80th", "80–100th"}
	out := make([]Bucket, 5)
	for b := range out {
		l, h := lo[b], hi[b]
		if n[b] == 0 {
			l, h = math.NaN(), math.NaN()
		}
		out[b] = Bucket{Label: labels[b], Lo: l, Hi: h, Readings: n[b], Cells: cells(&q[b])}
	}
	today, quint := math.NaN(), -1
	if len(pct) > 0 && !math.IsNaN(pct[len(pct)-1]) {
		today = pct[len(pct)-1]
		quint = min(4, int(today/20))
		out[quint].MembersToday = 1
	}
	return out, cells(&all), today, quint
}
