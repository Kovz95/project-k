package main

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"stockalert/calendar"
	pricev1 "stockalert/gen/go/price/v1"
)

type memKeep struct {
	bars, listedSet map[string]bool
	rows            map[string]*keptRow
	added           map[string]time.Time
	asked           map[string]time.Time
}

func newMemKeep() *memKeep {
	return &memKeep{bars: map[string]bool{}, listedSet: map[string]bool{}, rows: map[string]*keptRow{},
		added: map[string]time.Time{}, asked: map[string]time.Time{}}
}

func (m *memKeep) withBars(_ context.Context, syms []string) (map[string]bool, error) {
	out := map[string]bool{}
	for _, s := range syms {
		if m.bars[s] {
			out[s] = true
		}
	}
	return out, nil
}

func (m *memKeep) listed(_ context.Context, syms []string) (map[string]bool, error) {
	out := map[string]bool{}
	for _, s := range syms {
		if m.listedSet[s] {
			out[s] = true
		}
	}
	return out, nil
}

func (m *memKeep) kept(_ context.Context, syms []string) (map[string]keptRow, error) {
	out := map[string]keptRow{}
	for _, s := range syms {
		if r, ok := m.rows[s]; ok {
			out[s] = *r
		}
	}
	return out, nil
}

func (m *memKeep) addedSince(_ context.Context, since time.Time) (int, error) {
	n := 0
	for _, at := range m.added {
		if !at.Before(since) {
			n++
		}
	}
	return n, nil
}

func (m *memKeep) record(_ context.Context, sym, ex, _ string, now time.Time) (bool, error) {
	_, had := m.rows[sym]
	m.rows[sym] = &keptRow{exchange: ex, status: "pending"}
	m.asked[sym] = now
	if !had {
		m.added[sym] = now
	}
	return !had, nil
}

func (m *memKeep) touch(_ context.Context, syms []string, now time.Time) error {
	for _, s := range syms {
		m.asked[s] = now
	}
	return nil
}

type fakeQuotes struct {
	known map[string]string
	asks  int
	err   error
}

func (f *fakeQuotes) QuoteExchanges(_ context.Context, syms []string) (map[string]string, error) {
	f.asks++
	if f.err != nil {
		return nil, f.err
	}
	out := map[string]string{}
	for _, s := range syms {
		if ex, ok := f.known[s]; ok {
			out[s] = ex
		}
	}
	return out, nil
}

func keepReq(wait int32, asks ...[]string) *pricev1.KeepDailyBarsRequest {
	req := &pricev1.KeepDailyBarsRequest{WaitSeconds: wait}
	for _, a := range asks {
		req.Asks = append(req.Asks, &pricev1.KeepAsk{Name: a[0], Spellings: a[1:]})
	}
	return req
}

func answersOf(resp *pricev1.KeepDailyBarsResponse) string {
	var parts []string
	for _, a := range resp.GetAnswers() {
		parts = append(parts, a.GetName()+"="+a.GetStatus()+":"+a.GetSymbol()+":"+a.GetExchange())
	}
	return strings.Join(parts, " ")
}

// Held names, listings FMP has no bars for, names FMP doesn't know and names
// it does, the last recorded on their calendar and kept once the worker fills
// them while the call waits.
func TestKeepAnswers(t *testing.T) {
	db := newMemKeep()
	db.bars["VOD.L"] = true
	db.listedSet["HEDEF.IS"] = true
	q := &fakeQuotes{known: map[string]string{"SPYG": "AMEX", "^FTSE": "INDEX", "GCUSD": "COMMODITY"}}
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	k := newKeeper(db, q)
	k.now = func() time.Time { return now }
	polls := 0
	k.sleep = func(context.Context, time.Duration) bool {
		polls++
		now = now.Add(keepPoll)
		if polls == 2 { // the worker fills two, and finds no bars for the third
			db.rows["SPYG"].status = "kept"
			db.rows["^FTSE"].status = "kept"
			db.rows["GCUSD"].status, db.rows["GCUSD"].missAt = "none", now
		}
		return true
	}
	resp, err := k.answer(context.Background(), keepReq(30,
		[]string{"VOD-GB", "vod.l"}, []string{"HEDEF-TR", "HEDEF.IS"}, []string{"NOPE", "NOPE", "NOPE.X"},
		[]string{"SPYG", "SPYG"}, []string{"^FTSE", "^FTSE"}, []string{"GC=F", "GCUSD"}, []string{"empty"}))
	if err != nil {
		t.Fatal(err)
	}
	want := "VOD-GB=held:VOD.L: HEDEF-TR=none:HEDEF.IS: NOPE=none:: SPYG=kept:SPYG:NYSE ^FTSE=kept:^FTSE:LONDON GC=F=none:GCUSD:FUTURES empty=none::"
	if got := answersOf(resp); got != want {
		t.Fatalf("answers\n%s\nwant\n%s", got, want)
	}
	if q.asks != 1 {
		t.Fatalf("FMP's quote asked %d times, want 1", q.asks)
	}

	// Asked again: the kept names are held, the none and unknown ones settled
	// without FMP (a week for a name without bars, a day for an unknown one).
	db.bars["SPYG"], db.bars["^FTSE"] = true, true
	resp, _ = k.answer(context.Background(), keepReq(0, []string{"SPYG", "SPYG"}, []string{"NOPE", "NOPE", "NOPE.X"}, []string{"GC=F", "GCUSD"}))
	if got := answersOf(resp); got != "SPYG=held:SPYG:NYSE NOPE=none:: GC=F=none:GCUSD:" {
		t.Fatalf("second ask: %s", got)
	}
	if q.asks != 1 {
		t.Fatalf("FMP asked again for settled names (%d)", q.asks)
	}
	// A week on, the name without bars is asked about again.
	now = now.Add(keepMissRetry)
	resp, _ = k.answer(context.Background(), keepReq(0, []string{"GC=F", "GCUSD"}))
	if got := answersOf(resp); got != "GC=F=pending:GCUSD:"+calendar.ExchangeFutures {
		t.Fatalf("a week on: %s", got)
	}
}

// FMP not answering, and the day's new names used up, leave a name unasked.
func TestKeepUnasked(t *testing.T) {
	db := newMemKeep()
	q := &fakeQuotes{err: errors.New("FMP API 429")}
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	k := newKeeper(db, q)
	k.now = func() time.Time { return now }
	resp, _ := k.answer(context.Background(), keepReq(0, []string{"SPYG", "SPYG"}))
	if a := resp.GetAnswers()[0]; a.GetStatus() != "unasked" || !strings.Contains(a.GetReason(), "429") {
		t.Fatalf("FMP down: %s %s", a.GetStatus(), a.GetReason())
	}
	q.err, q.known = nil, map[string]string{"SPYG": "AMEX", "QQQM": "NASDAQ"}
	for i := 0; i < keepNewPerDay; i++ {
		db.added[string(rune('a'+i%26))+strings.Repeat("x", i)] = now.Add(-time.Hour)
	}
	resp, _ = k.answer(context.Background(), keepReq(0, []string{"SPYG", "SPYG"}))
	if a := resp.GetAnswers()[0]; a.GetStatus() != "unasked" || len(db.rows) != 0 {
		t.Fatalf("over the day's cap: %s, rows %d", a.GetStatus(), len(db.rows))
	}
	now = now.Add(24 * time.Hour)
	resp, _ = k.answer(context.Background(), keepReq(0, []string{"SPYG", "SPYG"}))
	if a := resp.GetAnswers()[0]; a.GetStatus() != "pending" {
		t.Fatalf("the next day: %s", a.GetStatus())
	}
}

// A name already pending before the call isn't waited for (the worker is behind
// or down: a reader asking again shouldn't wait again).
func TestKeepWaitsOnlyForWhatItRecorded(t *testing.T) {
	db := newMemKeep()
	db.rows["SPYG"] = &keptRow{exchange: calendar.ExchangeNYSE, status: "pending"}
	k := newKeeper(db, &fakeQuotes{known: map[string]string{"QQQM": "NASDAQ"}})
	slept := 0
	k.sleep = func(context.Context, time.Duration) bool { slept++; return true }
	resp, _ := k.answer(context.Background(), keepReq(30, []string{"SPYG", "SPYG"}))
	if got := answersOf(resp); got != "SPYG=pending:SPYG:NYSE" || slept != 0 {
		t.Fatalf("%s, slept %d", got, slept)
	}
	// A new name is waited for, until the wait runs out.
	now := time.Now()
	k.now = func() time.Time { return now }
	k.sleep = func(context.Context, time.Duration) bool { slept++; now = now.Add(keepPoll); return true }
	resp, _ = k.answer(context.Background(), keepReq(3, []string{"QQQM", "QQQM"}))
	if got := answersOf(resp); got != "QQQM=pending:QQQM:NYSE" || slept != 3 {
		t.Fatalf("%s, slept %d", got, slept)
	}
}

// A kept name whose bars are gone (deleted since) is recorded pending again.
func TestKeepKeptWithoutBarsIsFilledAgain(t *testing.T) {
	db := newMemKeep()
	db.rows["SPYG"] = &keptRow{exchange: calendar.ExchangeNYSE, status: "kept"}
	q := &fakeQuotes{known: map[string]string{"SPYG": "AMEX"}}
	k := newKeeper(db, q)
	resp, _ := k.answer(context.Background(), keepReq(0, []string{"SPYG", "SPYG"}))
	if got := answersOf(resp); got != "SPYG=pending:SPYG:NYSE" || db.rows["SPYG"].status != "pending" {
		t.Fatalf("%s (%s)", got, db.rows["SPYG"].status)
	}
}

func TestKeepRefusesTooManyAsks(t *testing.T) {
	k := newKeeper(newMemKeep(), &fakeQuotes{})
	req := &pricev1.KeepDailyBarsRequest{}
	for i := 0; i <= keepMaxAsks; i++ {
		req.Asks = append(req.Asks, &pricev1.KeepAsk{Name: "x", Spellings: []string{"X"}})
	}
	if _, err := k.answer(context.Background(), req); err == nil {
		t.Fatal("no error for too many asks")
	}
}
