package main

import (
	"fmt"
	"math"
	"math/rand"
	"testing"
	"time"
)

// dailyRun: closes on consecutive weekdays from 2026-01-05, each opening at the
// close before plus gap.
func dailyRun(closes []float64, gap float64) *priceRun {
	var at []int64
	var day []int32
	open := make([]float64, len(closes))
	for i, d := range weekdays("2026-01-05", len(closes)) {
		t, _ := time.Parse("2006-01-02", d)
		day = append(day, civilDay(t))
		at = append(at, int64(civilDay(t)))
		open[i] = closes[i]
		if i > 0 {
			open[i] = closes[i-1] + gap
		}
	}
	return newPriceRun(at, day, open, append([]float64(nil), closes...))
}

func rising(n int, from, step float64) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = from + step*float64(i)
	}
	return out
}

func close32(a float32, b float64) bool { return math.Abs(float64(a)-b) < 1e-6 }

func horizonIndex(h int) int {
	for i, x := range signalHorizons {
		if x == h {
			return i
		}
	}
	panic(h)
}

// A group of eight: "A" rises by 1 a day from 100, the rest stay at 50.
func dailyGroup(n int) *signalScorer {
	runs := map[string]*priceRun{"A": dailyRun(rising(n, 100, 1), 0.5)}
	group := map[string]string{"A": "us"}
	for i := 0; i < 7; i++ {
		t := fmt.Sprintf("B%d", i)
		runs[t], group[t] = dailyRun(rising(n, 50, 0), 0), "us"
	}
	return newSignalScorer(false, runs, group)
}

func TestDailyFireIsBoughtAtTheNextOpen(t *testing.T) {
	s := dailyGroup(30)
	run := s.runs["A"]
	// Fires on bar 4 (close 104). In at bar 5's open, 104.5; a day later is bar 5's close, 105.
	f := s.score("A", "", run.day[4], time.Time{})
	if f.entryDay != run.day[5] {
		t.Fatalf("entered on %s", dayString(f.entryDay))
	}
	if got, want := f.returns[horizonIndex(1)], 105/104.5-1; !close32(got, want) {
		t.Errorf("1 day: %v, want %v", got, want)
	}
	if got, want := f.returns[horizonIndex(5)], 109/104.5-1; !close32(got, want) {
		t.Errorf("5 days: %v, want %v", got, want)
	}
	if got, want := f.excess[horizonIndex(5)], 109/104.5-1; !close32(got, want) {
		t.Errorf("the others didn't move, yet it beat them by %v, want %v (is the stock in its own group?)", got, want)
	}
	if got, want := f.since, 129/104.5-1; !close32(got, want) {
		t.Errorf("since: %v, want %v", got, want)
	}
	// 60 days on is past the end.
	if !math.IsNaN(float64(f.returns[horizonIndex(60)])) {
		t.Error("a return for a day that hasn't come")
	}
}

func TestAWeekendFireWaitsForMonday(t *testing.T) {
	s := dailyGroup(30)
	run := s.runs["A"]
	f := s.score("A", "", run.day[4]+1, time.Time{}) // bar 4 is a Friday
	if f.entryDay != run.day[5] {
		t.Errorf("entered on %s, want %s", dayString(f.entryDay), dayString(run.day[5]))
	}
}

func TestAFireOnTheNewestBarHasNoEntryYet(t *testing.T) {
	s := dailyGroup(30)
	f := s.score("A", "", s.runs["A"].day[29], time.Time{})
	if f.entryDay != 0 || !math.IsNaN(float64(f.since)) {
		t.Errorf("got %+v", f)
	}
}

func TestLaterPricesNeverReachAnEarlierReturn(t *testing.T) {
	a, b := dailyGroup(30), dailyGroup(30)
	for _, r := range b.runs {
		for i := 15; i < len(r.close); i++ {
			r.close[i] *= 3
			r.open[i] *= 3
		}
	}
	day := a.runs["A"].day[4]
	fa, fb := a.score("A", "", day, time.Time{}), b.score("A", "", day, time.Time{})
	for _, h := range []int{1, 2, 3, 5, 10} { // all end by bar 14
		k := horizonIndex(h)
		if fa.returns[k] != fb.returns[k] || fa.excess[k] != fb.excess[k] {
			t.Errorf("%d days changed when only later prices did", h)
		}
	}
	if fa.returns[horizonIndex(20)] == fb.returns[horizonIndex(20)] {
		t.Error("20 days reaches the changed prices and should have moved")
	}
}

func TestGroupNeedsEnoughOthersAndCapsAPayout(t *testing.T) {
	s := dailyGroup(30)
	day := s.runs["A"].day[4]
	// One of the seven pays itself out: 50 -> 5. It counts as -50%, not -90%.
	r := s.runs["B0"]
	for i := 5; i < len(r.close); i++ {
		r.close[i] = 5
	}
	f := s.score("A", "", day, time.Time{})
	if got, want := f.excess[horizonIndex(5)], 109/104.5-1+0.5/7; !close32(got, want) {
		t.Errorf("beat the group by %v, want %v", got, want)
	}
	for i := 0; i < 3; i++ {
		delete(s.runs, fmt.Sprintf("B%d", i))
	}
	s = newSignalScorer(false, s.runs, s.groupOf)
	if f := s.score("A", "", day, time.Time{}); !math.IsNaN(float64(f.excess[0])) {
		t.Errorf("four others made a group: %v", f.excess[0])
	}
}

func TestAStockThatStoppedTradingLeavesTheGroup(t *testing.T) {
	s := dailyGroup(40)
	r := s.runs["B0"]
	r.at, r.day, r.open, r.close, r.ends = r.at[:8], r.day[:8], r.open[:8], r.close[:8], r.ends[:8]
	if c := r.closeOn(r.day[7] + signalStaleDays); c != 50 {
		t.Errorf("a week on: %v", c)
	}
	if c := r.closeOn(r.day[7] + signalStaleDays + 1); !math.IsNaN(c) {
		t.Errorf("longer than that: %v", c)
	}
}

func TestHourlyFireIsBoughtAtTheNextCandle(t *testing.T) {
	// Seven candles a day from 14:30 UTC, price up 1 each candle.
	var at []int64
	var day []int32
	var open, cl []float64
	px := 100.0
	for _, d := range weekdays("2026-01-05", 10) {
		t0, _ := time.Parse("2006-01-02 15:04", d+" 14:30")
		for h := 0; h < 7; h++ {
			at, day = append(at, t0.Add(time.Duration(h)*time.Hour).Unix()), append(day, civilDay(t0))
			open, cl = append(open, px), append(cl, px+1)
			px++
		}
	}
	runs := map[string]*priceRun{"A": newPriceRun(at, day, open, cl)}
	s := newSignalScorer(true, runs, map[string]string{})
	// The 14:30 candle closes at 15:30, the alert arrives at 15:40: the 15:30
	// candle is already open, so the first one to buy is 16:30's.
	f := s.score("A", "", 0, time.Unix(at[0], 0).Add(70*time.Minute))
	run := runs["A"]
	if want := run.close[run.ends[1]]/open[2] - 1; !close32(f.returns[horizonIndex(1)], want) {
		t.Errorf("1 day: %v, want %v (the next session's close from candle 3's open)", f.returns[0], want)
	}
	// Fired after the day's last candle: in at the next morning's open.
	f = s.score("A", "", 0, time.Unix(at[6], 0).Add(40*time.Minute))
	if f.entryDay != day[7] || !close32(f.returns[0], run.close[run.ends[2]]/open[7]-1) {
		t.Errorf("after the close: %+v", f)
	}
}

func TestPairIsComparedWithItsOwnOrdinaryDays(t *testing.T) {
	runs := map[string]*priceRun{"A": dailyRun(rising(80, 100, 1), 0), "B": dailyRun(rising(80, 100, 0), 0)}
	s := newSignalScorer(false, runs, map[string]string{"A": "us", "B": "us"})
	f := s.score("A", "B", runs["A"].day[4], time.Time{})
	k := horizonIndex(5)
	if want := 109.0/104 - 1; !close32(f.returns[k], want) {
		t.Errorf("A/B over 5 days: %v, want %v", f.returns[k], want)
	}
	if typical := f.returns[k] - f.excess[k]; !(typical > 0.02 && typical < 0.05) {
		t.Errorf("an ordinary 5 days of this pair: %v", typical)
	}
	if !math.IsNaN(float64(f.excessSince)) {
		t.Error("a pair has no group to set 'since' against")
	}
	// B over A is the mirror image.
	g := s.score("B", "A", runs["A"].day[4], time.Time{})
	if got, want := float64(g.returns[k]), 1/(1+float64(f.returns[k]))-1; math.Abs(got-want) > 1e-6 {
		t.Errorf("B/A %v, want %v", got, want)
	}
}

// Half a group drifts up against the other half for good. Any day at all "beats
// the group" for those names; what is left after their usual lead is nothing.
func TestAStockThatAlwaysLeadsHasNoEdge(t *testing.T) {
	r := rand.New(rand.NewSource(5))
	runs, group := map[string]*priceRun{}, map[string]string{}
	for i := 0; i < 20; i++ {
		closes, px, drift := make([]float64, 500), 100.0, 0.0
		if i < 10 {
			drift = 0.002
		}
		for k := range closes {
			px *= math.Exp(drift + r.NormFloat64()*0.01 - 0.00005)
			closes[k] = px
		}
		t := fmt.Sprintf("S%02d", i)
		runs[t], group[t] = dailyRun(closes, 0), "us"
	}
	s := newSignalScorer(false, runs, group)
	k := horizonIndex(20)
	plain, net, n := 0.0, 0.0, 0
	for i := 0; i < 10; i++ {
		ticker := fmt.Sprintf("S%02d", i)
		usual := s.usual(ticker)
		for d := 0; d < 470; d += 7 { // a "signal" that knows nothing
			e := s.score(ticker, "", runs[ticker].day[d], time.Time{}).excess[k]
			plain, net, n = plain+float64(e), net+float64(e-usual[k]), n+1
		}
	}
	plain, net = plain/float64(n), net/float64(n)
	if plain < 0.004 {
		t.Errorf("these names should beat their group on any day, got %v: this test shows nothing", plain)
	}
	if math.Abs(net) > 0.0015 {
		t.Errorf("a signal that knows nothing is left with %v", net)
	}
}

func TestUsualIsEveryDaysScoreAveraged(t *testing.T) {
	s := dailyGroup(160)
	run, usual := s.runs["A"], s.usual("A")
	for _, h := range []int{1, 20} {
		k, sum, n := horizonIndex(h), 0.0, 0
		for i := range run.day {
			// Firing the day before bar i buys at bar i's open.
			if e := float64(s.score("A", "", run.day[i]-1, time.Time{}).excess[k]); !math.IsNaN(e) {
				sum, n = sum+e, n+1
			}
		}
		if want := sum / float64(n); math.Abs(float64(usual[k])-want) > 1e-6 {
			t.Errorf("%d days: %v, want %v", h, usual[k], want)
		}
	}
	// 60 days on leaves 101 days to average, which is too few.
	if k := horizonIndex(60); !math.IsNaN(float64(usual[k])) {
		t.Errorf("60 days: %v from 101 sessions", usual[k])
	}
	for _, none := range []string{"A", "nobody"} {
		lone := newSignalScorer(false, map[string]*priceRun{"A": run}, map[string]string{})
		if u := lone.usual(none); len(u) != len(signalHorizons) || !math.IsNaN(float64(u[0])) {
			t.Errorf("%s has no group, yet a usual lead of %v", none, u)
		}
	}
}

// Seven candles are one session: they mustn't make a short history look long.
func TestUsualCountsSessionsNotCandles(t *testing.T) {
	build := func(sessions int) *signalScorer {
		runs, group := map[string]*priceRun{}, map[string]string{}
		for i := 0; i < 7; i++ {
			var at []int64
			var day []int32
			var open, cl []float64
			for _, d := range weekdays("2025-01-06", sessions) {
				t0, _ := time.Parse("2006-01-02 15:04", d+" 14:30")
				for h := 0; h < 7; h++ {
					at, day = append(at, t0.Add(time.Duration(h)*time.Hour).Unix()), append(day, civilDay(t0))
					open, cl = append(open, 50), append(cl, 50)
				}
			}
			t := fmt.Sprintf("S%d", i)
			runs[t], group[t] = newPriceRun(at, day, open, cl), "us"
		}
		return newSignalScorer(true, runs, group)
	}
	if u := build(100).usual("S0"); !math.IsNaN(float64(u[0])) {
		t.Errorf("100 sessions gave %v", u[0])
	}
	if u := build(130).usual("S0"); u[0] != 0 {
		t.Errorf("130 flat sessions gave %v", u[0])
	}
}

// The size of prod's active signals: one group of 190, 1,430 days, 58 names asked about.
func BenchmarkUsual(b *testing.B) {
	r := rand.New(rand.NewSource(1))
	runs, group := map[string]*priceRun{}, map[string]string{}
	for i := 0; i < 190; i++ {
		closes, px := make([]float64, 1430), 100.0
		for k := range closes {
			px *= math.Exp(r.NormFloat64() * 0.01)
			closes[k] = px
		}
		t := fmt.Sprintf("S%d", i)
		runs[t], group[t] = dailyRun(closes, 0), "us"
	}
	for b.Loop() {
		s := newSignalScorer(false, runs, group)
		for i := 0; i < 58; i++ {
			s.usual(fmt.Sprintf("S%d", i))
		}
	}
}

func TestAMissingOpenReadsAsTheCloseBefore(t *testing.T) {
	r := newPriceRun([]int64{1, 2, 3}, []int32{1, 2, 3}, []float64{0, 0, 12}, []float64{10, 11, 13})
	if r.open[0] != 10 || r.open[1] != 10 || r.open[2] != 12 {
		t.Errorf("opens %v", r.open)
	}
}

// A signal that fires at random has to come out level with its group, however
// wild some of the stocks are. Capping only the group's moves failed this.
func TestRandomDaysComeOutAtZero(t *testing.T) {
	r := rand.New(rand.NewSource(3))
	runs, group := map[string]*priceRun{}, map[string]string{}
	for i := 0; i < 30; i++ {
		closes, px := make([]float64, 400), 100.0
		vol := 0.01 + 0.004*float64(i%10)
		for k := range closes {
			px *= math.Exp(r.NormFloat64()*vol - vol*vol/2)
			closes[k] = px
		}
		t := fmt.Sprintf("S%d", i)
		runs[t], group[t] = dailyRun(closes, 0), "us"
	}
	s := newSignalScorer(false, runs, group)
	k := horizonIndex(60)
	sum, n := 0.0, 0
	for t, run := range runs {
		for i := 0; i < 330; i++ {
			if e := float64(s.score(t, "", run.day[i], time.Time{}).excess[k]); !math.IsNaN(e) {
				sum, n = sum+e, n+1
			}
		}
	}
	if avg := sum / float64(n); math.Abs(avg) > 1e-6 {
		t.Errorf("every stock on every day beat its group by %v", avg)
	}
}
