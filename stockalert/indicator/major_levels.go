package indicator

import (
	"fmt"
	"math"
	"slices"
	"sort"
)

// Charts' Major Levels, read on each bar as known then (indicator-gaps-plan.md step 5). Since one-indicator-library step 8
// part 2 Charts draws them from here: the record function major_levels gives the levels with their turns and sources
// at chosen bars, which the door reads (reit-viz client/src/lib/engine/charts.ts majorLevelsAt).
//
// A level is a price where the stock turned at least min_turns times within a band of one typical ATR over the last
// `years` (a turn: a swing followed by a move of 5 ATRs the other way on daily bars, 3 weekly, 2 monthly, or swing_atr),
// or a named price: the highest and lowest on record and over the past year, once a close has come 2 ATRs away, and
// the edges of an open base on the chart's bars, weeks and months (Charts' Bases at its long-base lengths).
//   - major_support_pct: % from the close down to the nearest level at or below it;
//   - major_resistance_pct: % up to the nearest level above it;
//   - major_updown: the second ÷ the first.
//
// No reading where there is no level on that side (price at its lowest or highest on record), without a close above 0
// or an ATR. The bar size is read from the bars' dates as Charts reads it (the first 60 bars' median spacing); Charts
// reads an hourly chart's levels on its days, so intraday bars are refused. Every turn and extreme since the first
// bar counts, so an alert loads every stored bar.
//
// Params: min_turns (2), years (5), swing_atr (0: the bar size's usual).

var (
	majorTurnAtr  = map[string]float64{"daily": 5, "weekly": 3, "monthly": 2}
	majorYearBars = map[string]int{"daily": 252, "weekly": 52, "monthly": 12}
	majorLongBase = map[string]float64{"daily": 126, "weekly": 52, "monthly": 24} // bases.ts LONG_BASE_BARS
	majorRank     = map[string]int{"daily": 1, "weekly": 2, "monthly": 3}
)

const (
	majorAwayAtr      = 2    // an extreme is a level once a close has come this many ATRs away
	majorCloseOnlyAtr = 1.95 // average true range ÷ average close-to-close move, for closes only
	majorZoneAtr      = 1    // a band's width in ATRs (Charts' zoneAtr, not a setting)
)

type majorTurn struct {
	idx, confirmed int
	price          float64
}

// majorFindTurns finds the turns: a zigzag whose turn is confirmed on the close k ATRs from the swing's extreme. A bar without an ATR restarts it (where the data begins is not a turn).
func majorFindTurns(h, l, c, atr []float64, k float64) []majorTurn {
	var out []majorTurn
	dir, hi, lo, start := 0, 0, 0, 0
	push := func(idx, confirmed int, high bool) {
		if idx > start {
			p := l[idx]
			if high {
				p = h[idx]
			}
			out = append(out, majorTurn{idx, confirmed, p})
		}
	}
	for i := 1; i < len(c); i++ {
		a := atr[i]
		if !(a > 0) {
			hi, lo, start = i, i, i
			continue
		}
		if dir >= 0 && h[i] >= h[hi] {
			hi = i
		}
		if dir <= 0 && l[i] <= l[lo] {
			lo = i
		}
		if dir >= 0 && h[hi]-c[i] >= k*a {
			push(hi, i, true)
			dir, lo = -1, i
			for j := hi; j <= i; j++ {
				if l[j] <= l[lo] {
					lo = j
				}
			}
		} else if dir <= 0 && c[i]-l[lo] >= k*a {
			push(lo, i, false)
			dir, hi = 1, i
			for j := lo; j <= i; j++ {
				if h[j] >= h[hi] {
					hi = j
				}
			}
		}
	}
	return out
}

// majorFrequency is macdSrLevels.ts inferBarFrequency on dates: the median of the first 60 bars' spacing in days.
func majorFrequency(dates []string) string {
	var gaps []float64
	for i := 1; i < min(len(dates), 60); i++ {
		a, okA := parseDay(dates[i-1])
		b, okB := parseDay(dates[i])
		if okA && okB {
			gaps = append(gaps, float64(b-a))
		}
	}
	if len(gaps) == 0 {
		return "daily"
	}
	sort.Float64s(gaps)
	switch med := gaps[len(gaps)/2]; {
	case med <= 1.6:
		return "daily"
	case med <= 10:
		return "weekly"
	}
	return "monthly"
}

// majorBaseLine is one time frame's base states, by the chart bar each is known from, and its closes' known-from bars and running count of closes not above 0 (the rule for a series around zero, as of a bar).
type majorBaseLine struct {
	rank            int
	from, start     []int
	top, bottom     []float64
	open            []bool
	knownAt, badSum []int
}

// majorBaseLines walks the bases (walkBases) on the chart's bar size and the coarser ones: a week or month's close is its
// last, known once the next one's first bar exists; the period in progress at the last bar is left out.
func majorBaseLines(dates []string, closes []float64, freq string) []majorBaseLine {
	tfs := map[string][]string{"daily": {"daily", "weekly", "monthly"}, "weekly": {"weekly", "monthly"}, "monthly": {"monthly"}}[freq]
	var out []majorBaseLine
	for _, tf := range tfs {
		own, first, last := closes, []int(nil), []int(nil)
		if tf != freq {
			own = nil
			key, week := "", int64(0)
			for i, date := range dates {
				// A month is its "2006-01"; a week its Friday (periods.WeekEndingFriday), one key for any date that
				// doesn't read, as time.Parse's zero time was.
				k, w, newKey := date[:7], int64(0), false
				if tf == "weekly" {
					z, ok := parseDay(date)
					if w = math.MinInt64; ok {
						w = weekEndingFridayDay(z)
					}
					newKey = w != week
				} else {
					newKey = k != key
				}
				if newKey || len(own) == 0 {
					key, week = k, w
					own, first, last = append(own, closes[i]), append(first, i), append(last, i)
				} else {
					own[len(own)-1], last[len(last)-1] = closes[i], i
				}
			}
			own = own[:max(0, len(own)-1)]
		}
		ln := majorBaseLine{rank: majorRank[tf], knownAt: make([]int, len(own)), badSum: make([]int, len(own))}
		bad := 0
		for k, c := range own {
			ln.knownAt[k] = k
			if first != nil {
				ln.knownAt[k] = last[k] + 1
			}
			if !(c > 0) {
				bad++
			}
			ln.badSum[k] = bad
		}
		events, _ := walkBases(own, majorLongBase[tf], 0.5, 40)
		for _, e := range events {
			from, start := e.idx, e.startIdx
			if first != nil {
				from, start = last[e.idx]+1, first[e.startIdx]
			}
			ln.from, ln.start = append(ln.from, from), append(ln.start, start)
			ln.top, ln.bottom = append(ln.top, e.top), append(ln.bottom, e.bottom)
			ln.open = append(ln.open, e.kind == baseConfirmed || e.kind == baseFailed)
		}
		out = append(out, ln)
	}
	return out
}

type majorBase struct {
	rank, start, end int
	top, bottom      float64
}

// majorOpenBases reads the bases price is inside as of each bar, m never going back, the same stretch on two bar sizes
// counted once (Charts' mergeSameBase).
type majorOpenBases struct {
	lines     []majorBaseLine
	known, at []int
}

func newMajorOpenBases(lines []majorBaseLine) *majorOpenBases {
	b := &majorOpenBases{lines: lines, known: make([]int, len(lines)), at: make([]int, len(lines))}
	for i := range b.at {
		b.at[i] = -1
	}
	return b
}

// open is the bases price was inside as of bar m, the same stretch on two time frames counted once (mergeSameBase). A
// time frame whose closes known at m are more than 2% not above 0 has none (computeBases' rule on those closes).
func (b *majorOpenBases) open(m int) []majorBase {
	var kept []majorBase
	for j := range b.lines {
		ln := &b.lines[j]
		for b.known[j] < len(ln.knownAt) && ln.knownAt[b.known[j]] <= m {
			b.known[j]++
		}
		for b.at[j]+1 < len(ln.from) && ln.from[b.at[j]+1] <= m {
			b.at[j]++
		}
		if kk := b.known[j]; kk > 0 && float64(ln.badSum[kk-1]) > float64(kk)*basesBadShare {
			continue
		}
		s := b.at[j]
		if s < 0 || !ln.open[s] {
			continue
		}
		base := majorBase{ln.rank, ln.start[s], m, ln.top[s], ln.bottom[s]}
		twin := false
		for _, q := range kept {
			if q.rank == base.rank {
				continue
			}
			shared := min(q.end, base.end) - max(q.start, base.start) + 1
			span := max(q.end, base.end) - min(q.start, base.start) + 1
			if float64(shared)/float64(span) >= 0.75 {
				twin = true
				break
			}
		}
		if !twin {
			kept = append(kept, base)
		}
	}
	return kept
}

// majorLevel is a level at a bar: its price and, when the walk is asked for them, its turns' bars (oldest first) and its
// sources in the order they joined (majorSrc*).
type majorLevel struct {
	price   float64
	turns   []int
	sources []int8
}

// A level's sources: a band of turns, the highest and lowest on record and over the past year, and an open base's edges.
const (
	majorSrcTurns int8 = 1 + iota
	majorSrcRecordHigh
	majorSrcRecordLow
	majorSrcYearHigh
	majorSrcYearLow
	majorSrcBaseTop
	majorSrcBaseBottom
)

// majorWalk reads the levels on each bar as known then and hands each bar with a reading (a close above 0 and an ATR)
// to emit: every bar, or those `at` marks. With full, each level carries its turns and sources, a named price joins the
// nearest level it falls on, and the levels come lowest first; else only the prices count, in no order.
func majorWalk(data *OHLCV, params map[string]interface{}, at []bool, full bool, emit func(m int, close, a float64, levels []majorLevel)) error {
	n := data.Len()
	dates := data.DateStrings()
	if dates == nil {
		return fmt.Errorf("major levels read the bar size from the bars' dates, which these bars don't carry")
	}
	day := make([]string, n)
	for i, d := range dates {
		if len(d) < 10 {
			return fmt.Errorf("major levels: bar %d has no date (%q)", i, d)
		}
		day[i] = d[:10]
		if i > 0 && day[i] <= day[i-1] {
			return fmt.Errorf("major levels read daily, weekly or monthly bars (Charts reads an hourly chart's levels on its days): bar %d is dated %s after %s", i, day[i], day[i-1])
		}
	}
	minTurns := max(1, int(jsRound(paramFloat(params, "min_turns", 2))))
	years := paramFloat(params, "years", 5)
	swing := paramFloat(params, "swing_atr", 0)
	freq := majorFrequency(day)
	h, l, c := data.High, data.Low, data.Close

	// The ATR Charts reads (the door's atrSeries: a missing high or low is the close; none on 14 bars or fewer), 0
	// where there is none, times 1.95 on bars that are closes alone so far: up to the first full candle.
	plain := 0
	for plain < n && h[plain] == c[plain] && l[plain] == c[plain] {
		plain++
	}
	atr := make([]float64, n)
	if f := firstFinite(c); f < n {
		k := n - f
		hh, ll := make([]float64, k), make([]float64, k)
		for i := range hh {
			hh[i], ll[i] = h[f+i], l[f+i]
			if math.IsNaN(hh[i]) || math.IsInf(hh[i], 0) {
				hh[i] = c[f+i]
			}
			if math.IsNaN(ll[i]) || math.IsInf(ll[i], 0) {
				ll[i] = c[f+i]
			}
		}
		if k > 14 {
			v, err := ATR(&OHLCV{Open: c[f:], High: hh, Low: ll, Close: c[f:], Volume: make([]float64, k)}, map[string]interface{}{"timeperiod": 14})
			if err != nil {
				return err
			}
			for i, a := range v {
				if !math.IsNaN(a) && !math.IsInf(a, 0) {
					atr[f+i] = a
				}
			}
		}
	}
	k := swing
	if !(swing > 0) {
		k = majorTurnAtr[freq]
	}
	wide := make([]float64, n)
	for i, a := range atr {
		wide[i] = a * majorCloseOnlyAtr
	}
	// Bars before `plain` read the close-only ATR and its turns; the rest the candles'.
	earlyAtr, earlyTurns := wide, []majorTurn(nil)
	if plain > 0 {
		earlyTurns = majorFindTurns(h, l, c, wide, k)
	}
	if plain == n {
		atr = wide
	}
	turns := earlyTurns
	if plain < n {
		turns = majorFindTurns(h, l, c, atr, k)
	}
	lateAtr, lateTurns := atr, turns
	bases := newMajorOpenBases(majorBaseLines(day, c, freq))
	year := majorYearBars[freq]

	recHi, recLo, awayHi, awayLo := 0, 0, 0.0, 0.0
	var pool, free []majorTurn
	var levels []majorLevel
	for m := 0; m < n; m++ {
		// The record high and low as of m, and how far a close has come from each since, carried bar to bar.
		if m == 0 || h[m] >= h[recHi] {
			recHi, awayHi = m, 0
		}
		if m == 0 || l[m] <= l[recLo] {
			recLo, awayLo = m, 0
		}
		awayHi, awayLo = math.Max(awayHi, h[recHi]-c[m]), math.Max(awayLo, c[m]-l[recLo])
		if at != nil && !at[m] {
			continue
		}
		open := bases.open(m)
		atr, turns := lateAtr, lateTurns
		if m < plain {
			atr, turns = earlyAtr, earlyTurns
		}
		close, a := c[m], atr[m]
		if !(close > 0) || !(a > 0) {
			continue
		}
		sum, cnt := 0.0, 0
		for i := max(0, m-year+1); i <= m; i++ {
			if atr[i] > 0 && c[i] > 0 {
				sum += atr[i] / c[i]
				cnt++
			}
		}
		tall := 1 + (majorZoneAtr*sum)/float64(cnt)

		// Bands of turns, densest first; a turn belongs to one band.
		pool = pool[:0]
		for _, t := range turns {
			if t.confirmed <= m && float64(t.idx) > float64(m)-years*float64(year) && t.price > 0 {
				pool = append(pool, t)
			}
		}
		sort.SliceStable(pool, func(x, z int) bool { return pool[x].price < pool[z].price })
		levels, free = levels[:0], append(free[:0], pool...)
		for len(free) > 0 {
			from, count := 0, 0
			for i, j := 0, 0; i < len(free); i++ {
				for j < len(free) && free[j].price <= free[i].price*tall {
					j++
				}
				if j-i > count {
					count, from = j-i, i
				}
			}
			if count < minTurns {
				break
			}
			band, mid := free[from:from+count], count>>1
			lv := majorLevel{price: band[mid].price}
			if count%2 == 0 {
				lv.price = (band[mid-1].price + band[mid].price) / 2
			}
			if full {
				lv.turns = make([]int, count)
				for i, t := range band {
					lv.turns[i] = t.idx
				}
				sort.Ints(lv.turns)
				lv.sources = []int8{majorSrcTurns}
			}
			levels = append(levels, lv)
			free = append(free[:from], free[from+count:]...)
		}
		// Named prices join a level they fall on (the nearest), or stand alone with the free turns in their band.
		add := func(p float64, src int8) {
			on, onDist := -1, 0.0
			for k := range levels {
				q := levels[k].price
				if math.Max(q, p) <= math.Min(q, p)*tall {
					if !full {
						return
					}
					if d := math.Abs(q - p); on < 0 || d < onDist {
						on, onDist = k, d
					}
				}
			}
			if on >= 0 {
				if !slices.Contains(levels[on].sources, src) {
					levels[on].sources = append(levels[on].sources, src)
				}
				return
			}
			lv := majorLevel{price: p}
			if full {
				lv.sources = []int8{src}
				for _, t := range free {
					if math.Max(t.price, p) <= math.Min(t.price, p)*tall {
						lv.turns = append(lv.turns, t.idx)
					}
				}
				sort.Ints(lv.turns)
			}
			levels = append(levels, lv)
		}
		named := func(p, away float64, src int8) {
			if p > 0 && away >= majorAwayAtr*a {
				add(p, src)
			}
		}
		named(h[recHi], awayHi, majorSrcRecordHigh)
		named(l[recLo], awayLo, majorSrcRecordLow)
		yFrom := max(0, m-year+1)
		yHi, yLo := yFrom, yFrom
		for i := yFrom; i <= m; i++ {
			if h[i] >= h[yHi] {
				yHi = i
			}
			if l[i] <= l[yLo] {
				yLo = i
			}
		}
		yAwayHi, yAwayLo := 0.0, 0.0
		for i := yHi; i <= m; i++ {
			yAwayHi = math.Max(yAwayHi, h[yHi]-c[i])
		}
		for i := yLo; i <= m; i++ {
			yAwayLo = math.Max(yAwayLo, c[i]-l[yLo])
		}
		named(h[yHi], yAwayHi, majorSrcYearHigh)
		named(l[yLo], yAwayLo, majorSrcYearLow)
		// Open bases' edges.
		for _, b := range open {
			add(b.top, majorSrcBaseTop)
			add(b.bottom, majorSrcBaseBottom)
		}
		if full {
			sort.SliceStable(levels, func(x, z int) bool { return levels[x].price < levels[z].price })
		}
		emit(m, close, a, levels)
	}
	return nil
}

// majorReadings is each bar's support %, resistance % and up ÷ down (NaN where there is none).
func majorReadings(data *OHLCV, params map[string]interface{}) (sup, res, ud []float64, err error) {
	n := data.Len()
	sup, res, ud = NaN(n), NaN(n), NaN(n)
	err = majorWalk(data, params, nil, false, func(m int, close, _ float64, levels []majorLevel) {
		// The nearest level at or below the close, and above it.
		s, r := math.NaN(), math.NaN()
		for _, lv := range levels {
			if lv.price <= close && (math.IsNaN(s) || lv.price > s) {
				s = lv.price
			}
			if lv.price > close && (math.IsNaN(r) || lv.price < r) {
				r = lv.price
			}
		}
		if !math.IsNaN(s) {
			sup[m] = (math.Abs(s-close) / close) * 100
		}
		if !math.IsNaN(r) {
			res[m] = (math.Abs(r-close) / close) * 100
		}
		if sup[m] > 0 && !math.IsNaN(res[m]) {
			ud[m] = res[m] / sup[m]
		}
	})
	if err != nil {
		return nil, nil, nil, err
	}
	return sup, res, ud, nil
}

// majorLevelsWidth is the major_levels record's row: the bar; the level's place among that bar's levels, lowest first;
// its price; its sources in the order they joined, the k-th in base 8's k-th digit (1 a band of turns, 2 the highest on
// record, 3 the lowest, 4 the past year's high, 5 its low, 6 an open base's top, 7 its bottom); one of its turns' bars;
// and the bar's ATR. A level has a row a turn, oldest first, or one with NaN for the turn; a bar with a reading and no
// level has one row with NaN from the place to the turn.
const majorLevelsWidth = 6

// MajorLevelsAt is Charts' Major Levels as of chosen bars, for the door (reit-viz client/src/lib/engine/charts.ts
// majorLevelsAt): the bars whose mark (extra) isn't 0, or the last bar without marks. A bar without a close above 0 or
// an ATR has no rows. Params as major_support_pct's.
func MajorLevelsAt(data *OHLCV, params map[string]interface{}, marks []float64) ([]float64, int, error) {
	n := data.Len()
	idx, err := recordAt(n, marks)
	if err != nil {
		return nil, 0, err
	}
	at := make([]bool, n)
	for _, i := range idx {
		at[i] = true
	}
	rows := []float64{}
	nan := math.NaN()
	err = majorWalk(data, params, at, true, func(m int, _, a float64, levels []majorLevel) {
		if len(levels) == 0 {
			rows = append(rows, float64(m), nan, nan, nan, nan, a)
			return
		}
		for k, lv := range levels {
			code, unit := 0.0, 1.0
			for _, s := range lv.sources {
				code += float64(s) * unit
				unit *= 8
			}
			if len(lv.turns) == 0 {
				rows = append(rows, float64(m), float64(k), lv.price, code, nan, a)
				continue
			}
			for _, t := range lv.turns {
				rows = append(rows, float64(m), float64(k), lv.price, code, float64(t), a)
			}
		}
	})
	if err != nil {
		return nil, 0, err
	}
	return rows, majorLevelsWidth, nil
}

func firstFinite(v []float64) int {
	i := 0
	for i < len(v) && (math.IsNaN(v[i]) || math.IsInf(v[i], 0)) {
		i++
	}
	return i
}

// MajorSupportPct is Charts' Major Levels' % down to support, on each bar as known then.
func MajorSupportPct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	s, _, _, err := majorReadings(data, params)
	return s, err
}

// MajorResistancePct is Charts' Major Levels' % up to resistance, on each bar as known then.
func MajorResistancePct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, r, _, err := majorReadings(data, params)
	return r, err
}

// MajorUpDown is % up to resistance ÷ % down to support, on each bar as known then.
func MajorUpDown(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	_, _, u, err := majorReadings(data, params)
	return u, err
}
