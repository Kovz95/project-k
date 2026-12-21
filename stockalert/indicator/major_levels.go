package indicator

import (
	"fmt"
	"math"
	"sort"
	"time"

	periodrule "stockalert/calendar/periods" // the one period rule (window_test.go has a periods of its own)
)

// Charts' Major Levels (reit-viz client/src/lib/majorLevels.ts majorSeries + majorLevelsAt), read on each bar as
// known then, number for number (indicator-gaps-plan.md step 5). Charts draws the levels as of the chart's last bar;
// these are that reading on every bar.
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

// majorFindTurns is majorLevels.ts findTurns: a zigzag whose turn is confirmed on the close k ATRs from the swing's
// extreme. A bar without an ATR restarts it (where the data begins is not a turn).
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
		a, errA := time.Parse("2006-01-02", dates[i-1])
		b, errB := time.Parse("2006-01-02", dates[i])
		if errA == nil && errB == nil {
			gaps = append(gaps, b.Sub(a).Hours()/24)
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

// majorBaseLine is bases.ts BaseTimeline: one time frame's base states, by the chart bar each is known from, and its
// closes' known-from bars and running count of closes not above 0 (the rule for a series around zero, as of a bar).
type majorBaseLine struct {
	rank            int
	from, start     []int
	top, bottom     []float64
	open            []bool
	knownAt, badSum []int
}

// majorBaseLines is bases.ts baseTimeline for the chart's bar size and the coarser ones: a week or month's close is its
// last, known once the next one's first bar exists; the period in progress at the last bar is left out.
func majorBaseLines(dates []string, closes []float64, freq string) []majorBaseLine {
	tfs := map[string][]string{"daily": {"daily", "weekly", "monthly"}, "weekly": {"weekly", "monthly"}, "monthly": {"monthly"}}[freq]
	var out []majorBaseLine
	for _, tf := range tfs {
		own, first, last := closes, []int(nil), []int(nil)
		if tf != freq {
			own = nil
			key := ""
			for i, date := range dates {
				k := date[:7]
				if tf == "weekly" {
					d, _ := time.Parse("2006-01-02", date)
					k = periodrule.WeekEndingFriday(d).Format("2006-01-02")
				}
				if k != key || len(own) == 0 {
					key = k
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
		for _, e := range walkBases(own, majorLongBase[tf], 0.5, 40) {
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

// majorOpenBases reads bases.ts openBasesAt bar by bar, m never going back.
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

// majorReadings is each bar's support %, resistance % and up ÷ down (NaN where there is none).
func majorReadings(data *OHLCV, params map[string]interface{}) (sup, res, ud []float64, err error) {
	n := data.Len()
	dates := data.DateStrings()
	if dates == nil {
		return nil, nil, nil, fmt.Errorf("major levels read the bar size from the bars' dates, which these bars don't carry")
	}
	day := make([]string, n)
	for i, d := range dates {
		if len(d) < 10 {
			return nil, nil, nil, fmt.Errorf("major levels: bar %d has no date (%q)", i, d)
		}
		day[i] = d[:10]
		if i > 0 && day[i] <= day[i-1] {
			return nil, nil, nil, fmt.Errorf("major levels read daily, weekly or monthly bars (Charts reads an hourly chart's levels on its days): bar %d is dated %s after %s", i, day[i], day[i-1])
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
				return nil, nil, nil, err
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

	sup, res, ud = NaN(n), NaN(n), NaN(n)
	recHi, recLo, awayHi, awayLo := 0, 0, 0.0, 0.0
	var pool, free []majorTurn
	var levels []float64
	for m := 0; m < n; m++ {
		// The record high and low as of m, and how far a close has come from each since (majorLevelsAt's extreme(0, …),
		// carried bar to bar).
		if m == 0 || h[m] >= h[recHi] {
			recHi, awayHi = m, 0
		}
		if m == 0 || l[m] <= l[recLo] {
			recLo, awayLo = m, 0
		}
		awayHi, awayLo = math.Max(awayHi, h[recHi]-c[m]), math.Max(awayLo, c[m]-l[recLo])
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
			p := band[mid].price
			if count%2 == 0 {
				p = (band[mid-1].price + band[mid].price) / 2
			}
			levels = append(levels, p)
			free = append(free[:from], free[from+count:]...)
		}
		// Named prices join a level they fall on, or stand alone.
		add := func(p float64) {
			for _, lv := range levels {
				if math.Max(lv, p) <= math.Min(lv, p)*tall {
					return
				}
			}
			levels = append(levels, p)
		}
		named := func(p, away float64) {
			if p > 0 && away >= majorAwayAtr*a {
				add(p)
			}
		}
		named(h[recHi], awayHi)
		named(l[recLo], awayLo)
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
		named(h[yHi], yAwayHi)
		named(l[yLo], yAwayLo)
		// Open bases' edges (bases.ts openBasesAt).
		for _, b := range open {
			add(b.top)
			add(b.bottom)
		}

		// The nearest level at or below the close, and above it.
		s, r := math.NaN(), math.NaN()
		for _, lv := range levels {
			if lv <= close && (math.IsNaN(s) || lv > s) {
				s = lv
			}
			if lv > close && (math.IsNaN(r) || lv < r) {
				r = lv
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
	}
	return sup, res, ud, nil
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
