package main

// How a signal is scored (reit-viz/docs/signal-performance-and-direction-ranks-plan.md §4):
// in at the first price that could have been traded after it, out at the close N
// trading days on, beside the average of the other stocks of its country and
// sector over the same days, and beside what the stock does against them on an
// ordinary day. This file is the arithmetic, on plain price arrays;
// signal_report.go finds the fires and loads the prices.

import (
	"math"
	"sort"
	"time"
)

// signalHorizons are the trading days a signal is measured over. The page's
// columns are 1, 5, 10, 20 and 60; the rest draw its path.
var signalHorizons = []int{1, 2, 3, 5, 10, 15, 20, 30, 40, 60}

const (
	// signalGroupMin: fewer other stocks than this is no group to compare with.
	signalGroupMin = 5
	// signalMoveCap: the most one stock's move may count for when it is compared
	// with its group. Splits and liquidation payouts sit in the stored prices as
	// 60% drops and 90% falls. It has to hold for both sides: with only the group's
	// capped, random days beat their group by 0.4% over 60 days.
	signalMoveCap = 0.5
	// signalStaleDays: a group member whose last price is older than this on the
	// exit day is left out.
	signalStaleDays = 7
	// signalUsualMin: a stock's usual lead needs this many sessions behind it.
	// Fewer say more about those weeks than about the stock.
	signalUsualMin = 120
)

// priceRun is one stock's bars, daily or hourly, oldest first.
type priceRun struct {
	at    []int64 // daily: the civil day; hourly: when the candle opens, in Unix seconds
	day   []int32 // the session's civil day
	open  []float64
	close []float64
	ends  []int // the last bar of each session
}

// newPriceRun sorts out sessions. A missing open reads as the bar before's close.
func newPriceRun(at []int64, day []int32, open, close []float64) *priceRun {
	r := &priceRun{at: at, day: day, open: open, close: close}
	for i := range at {
		if !(r.open[i] > 0) {
			r.open[i] = r.close[i]
			if i > 0 {
				r.open[i] = r.close[i-1]
			}
		}
		if i == len(at)-1 || day[i+1] != day[i] {
			r.ends = append(r.ends, i)
		}
	}
	return r
}

// after is the first bar opening at or after at (len(r.at) when there is none).
func (r *priceRun) after(at int64) int {
	return sort.Search(len(r.at), func(i int) bool { return r.at[i] >= at })
}

// session is which session bar i is in.
func (r *priceRun) session(i int) int {
	return sort.Search(len(r.ends), func(k int) bool { return r.ends[k] >= i })
}

// closeOn is the close of the last session on or before day, NaN when that is
// more than signalStaleDays earlier.
func (r *priceRun) closeOn(day int32) float64 {
	k := sort.Search(len(r.ends), func(k int) bool { return r.day[r.ends[k]] > day }) - 1
	if k < 0 || day-r.day[r.ends[k]] > signalStaleDays {
		return math.NaN()
	}
	return r.close[r.ends[k]]
}

// ratioRun is a÷b over the bars both have.
func ratioRun(a, b *priceRun) *priceRun {
	if a == nil || b == nil {
		return nil
	}
	var at []int64
	var day []int32
	var open, cl []float64
	for i, j := 0, 0; i < len(a.at) && j < len(b.at); {
		switch {
		case a.at[i] < b.at[j]:
			i++
		case a.at[i] > b.at[j]:
			j++
		default:
			if a.close[i] > 0 && b.close[j] > 0 && b.open[j] > 0 {
				at, day = append(at, a.at[i]), append(day, a.day[i])
				open, cl = append(open, a.open[i]/b.open[j]), append(cl, a.close[i]/b.close[j])
			}
			i++
			j++
		}
	}
	return newPriceRun(at, day, open, cl)
}

// scoredFire is what a price did after one fire. Returns are fractions, NaN
// where the day hasn't come or there is nothing to compare with.
type scoredFire struct {
	entryDay int32 // 0 until there is a price to enter at
	// excess is the return beyond the rest of its group, or a pair's beyond its
	// own ordinary days.
	returns, excess    []float32
	since, excessSince float32
}

// groupWindow names one stretch of one group.
type groupWindow struct {
	group string
	entry int64
	exit  int32
}

type groupMove struct {
	sum float64
	n   int
}

// signalScorer scores fires of one bar size. Not safe for concurrent use.
type signalScorer struct {
	hourly  bool
	runs    map[string]*priceRun // by ticker
	groups  map[string][]string  // group -> its tickers
	groupOf map[string]string    // ticker -> group, "" for none
	moves   map[groupWindow]groupMove
	pairs   map[[2]string]*pairRecord
}

type pairRecord struct {
	run *priceRun
	// typical: the average return over each horizon from any bar.
	typical []float64
}

func newSignalScorer(hourly bool, runs map[string]*priceRun, groupOf map[string]string) *signalScorer {
	s := &signalScorer{hourly: hourly, runs: runs, groupOf: groupOf, groups: map[string][]string{},
		moves: map[groupWindow]groupMove{}, pairs: map[[2]string]*pairRecord{}}
	for t := range runs {
		if g := groupOf[t]; g != "" {
			s.groups[g] = append(s.groups[g], t)
		}
	}
	for _, names := range s.groups {
		sort.Strings(names)
	}
	return s
}

// entryAt is the first moment a fire could have been traded: the session after
// the one it fired in, or for hourly bars the next candle to open.
func (s *signalScorer) entryAt(firedDay int32, firedAt time.Time) int64 {
	if s.hourly {
		return firedAt.Unix()
	}
	return int64(firedDay) + 1
}

// exitSession is the session a return over h trading days ends in. A day's open
// to its own close is the first of them; a candle's N days run to the Nth close
// after its own session's.
func (s *signalScorer) exitSession(entry, h int) int {
	if s.hourly {
		return entry + h
	}
	return entry + h - 1
}

func blankFire() scoredFire {
	nan := float32(math.NaN())
	f := scoredFire{since: nan, excessSince: nan}
	for range signalHorizons {
		f.returns, f.excess = append(f.returns, nan), append(f.excess, nan)
	}
	return f
}

// score reads what followed one fire. ticker2 is a pair's second leg.
func (s *signalScorer) score(ticker, ticker2 string, firedDay int32, firedAt time.Time) scoredFire {
	out := blankFire()
	run := s.runs[ticker]
	var pair *pairRecord
	if ticker2 != "" {
		pair = s.pair(ticker, ticker2)
		run = pair.run
	}
	if run == nil || len(run.at) == 0 {
		return out
	}
	i := run.after(s.entryAt(firedDay, firedAt))
	if i >= len(run.at) || !(run.open[i] > 0) {
		return out
	}
	out.entryDay = run.day[i]
	entry := run.session(i)
	move := func(session int) (own, excess float64) {
		own = run.close[run.ends[session]]/run.open[i] - 1
		if pair != nil {
			return own, math.NaN()
		}
		return own, capMove(own) - s.groupMove(ticker, run.at[i], run.day[run.ends[session]], own)
	}
	for k, h := range signalHorizons {
		x := s.exitSession(entry, h)
		if x >= len(run.ends) {
			break
		}
		own, excess := move(x)
		if pair != nil {
			excess = own - pair.typical[k]
		}
		out.returns[k], out.excess[k] = float32(own), float32(excess)
	}
	own, excess := move(len(run.ends) - 1)
	out.since, out.excessSince = float32(own), float32(excess)
	return out
}

// groupMove is the average move of the rest of ticker's group from the open at
// entry to the close of exit; NaN without enough of them.
func (s *signalScorer) groupMove(ticker string, entry int64, exit int32, own float64) float64 {
	group := s.groupOf[ticker]
	if group == "" {
		return math.NaN()
	}
	key := groupWindow{group, entry, exit}
	m, ok := s.moves[key]
	if !ok {
		for _, t := range s.groups[group] {
			r := s.runs[t]
			i := r.after(entry)
			if i >= len(r.at) || r.at[i] != entry || !(r.open[i] > 0) {
				continue
			}
			if c := r.closeOn(exit); c > 0 {
				m.sum += capMove(c/r.open[i] - 1)
				m.n++
			}
		}
		s.moves[key] = m
	}
	others := m.n - 1 // the stock itself is in there
	if others < signalGroupMin {
		return math.NaN()
	}
	return (m.sum - capMove(own)) / float64(others)
}

func capMove(x float64) float64 { return math.Max(-signalMoveCap, math.Min(signalMoveCap, x)) }

// usual is how far a stock beats the rest of its group when nothing has fired:
// score's excess, averaged over every bar it could have been bought on. The names
// people set alerts on aren't a fair sample of their group. On 58 of 187 US real
// estate names any day at all "beat the group" by 0.4% over 20 days, which made
// oversold signals look good and overbought ones look wrong.
func (s *signalScorer) usual(ticker string) []float32 {
	out := blankFire().excess
	run := s.runs[ticker]
	if run == nil || s.groupOf[ticker] == "" {
		return out
	}
	for k, h := range signalHorizons {
		sum, n, sessions, last, entry := 0.0, 0, 0, -1, 0
		for i := range run.at {
			for run.ends[entry] < i {
				entry++
			}
			x := s.exitSession(entry, h)
			if x >= len(run.ends) {
				break
			}
			if !(run.open[i] > 0) {
				continue
			}
			end := run.ends[x]
			own := run.close[end]/run.open[i] - 1
			beyond := capMove(own) - s.groupMove(ticker, run.at[i], run.day[end], own)
			if math.IsNaN(beyond) {
				continue
			}
			sum, n = sum+beyond, n+1
			if entry != last {
				sessions, last = sessions+1, entry
			}
		}
		if sessions >= signalUsualMin {
			out[k] = float32(sum / float64(n))
		}
	}
	return out
}

// pair is a ratio's bars and what it does on an ordinary day.
func (s *signalScorer) pair(a, b string) *pairRecord {
	key := [2]string{a, b}
	if p := s.pairs[key]; p != nil {
		return p
	}
	p := &pairRecord{run: ratioRun(s.runs[a], s.runs[b])}
	for _, h := range signalHorizons {
		sum, n := 0.0, 0
		if p.run != nil {
			for i := range p.run.at {
				if x := s.exitSession(p.run.session(i), h); x < len(p.run.ends) && p.run.open[i] > 0 {
					sum += p.run.close[p.run.ends[x]]/p.run.open[i] - 1
					n++
				}
			}
		}
		if n == 0 {
			p.typical = append(p.typical, math.NaN())
		} else {
			p.typical = append(p.typical, sum/float64(n))
		}
	}
	s.pairs[key] = p
	return p
}
