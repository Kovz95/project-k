package price

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"stockalert/calendar"
)

// olderFMP answers a whole-history download with every bar it holds, whatever
// `from` asked for, as if FMP ignored it, and records the `from` it was given.
// refuse names a ticker FMP refuses (fail: an ordinary error instead).
type olderFMP struct {
	MockFMP
	froms   []string
	asked   []string
	refuse  string
	fail    string
	refused bool // refuse is refused while true
}

func (f *olderFMP) FetchDailyRange(_ context.Context, ticker, from, to string) ([]DailyRow, error) {
	f.froms = append(f.froms, from)
	f.asked = append(f.asked, ticker)
	if ticker == f.refuse && f.refused {
		return nil, fmt.Errorf("%w: 429 after 3 tries", ErrFMPRefused)
	}
	if ticker == f.fail {
		return nil, errors.New("FMP API 502 Bad Gateway")
	}
	return f.Daily[ticker], nil
}

func TestStorableDailyRowsDropBarsBeforeTheHistoryStart(t *testing.T) {
	rows := bars("2002-12-23", "2003-01-10", func(string) float64 { return 10 })
	got := storableDailyRows(calendar.ExchangeNYSE, newestFirst(rows), time.Date(2026, 12, 16, 23, 0, 0, 0, time.UTC))
	for _, r := range got {
		if r.Date < calendar.HistoryStartDay {
			t.Fatalf("kept %s, before %s", r.Date, calendar.HistoryStartDay)
		}
	}
	if len(got) != len(bars("2003-01-01", "2003-01-10", func(string) float64 { return 10 })) {
		t.Fatalf("kept %d rows, want every weekday from 2003-01-01", len(got))
	}
}

func TestTheBackfillKeepsNothingBefore2003(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	store.put("A", bars("2021-03-01", "2026-12-16", func(string) float64 { return 20 }))
	fmp := &olderFMP{MockFMP: MockFMP{
		Daily: map[string][]DailyRow{"A": newestFirst(bars("1999-01-04", "2026-12-16", func(string) float64 { return 20 }))},
		Dividends: map[string][]DividendRow{"A": {
			{Date: "2001-06-01", AdjDividend: 0.3, Dividend: 0.3},
			{Date: "2005-06-01", AdjDividend: 0.3, Dividend: 0.3},
		}},
	}}
	h := testCheck(store, fmp).WithBackfill(true)
	st := &historyCheckState{}
	h.runPass(context.Background(), st, backfillPass)
	if st.Last == nil || st.Last.Deepened != 1 || st.Last.Failed != 0 {
		t.Fatalf("backfill counts %+v", st.Last)
	}
	if len(fmp.froms) != 1 || fmp.froms[0] != calendar.HistoryStartDay {
		t.Fatalf("asked FMP from %v, want %s", fmp.froms, calendar.HistoryStartDay)
	}
	first := "9999"
	for d := range store.daily["A"] {
		if d < first {
			first = d
		}
	}
	if first != calendar.HistoryStartDay { // the mock's bars are every weekday
		t.Fatalf("first stored day %s, want %s", first, calendar.HistoryStartDay)
	}
	for d := range store.weekly["A"] {
		if d < calendar.HistoryStartDay {
			t.Fatalf("weekly bar %s before the history start", d)
		}
	}
	for d := range store.monthly["A"] {
		if d < calendar.HistoryStartDay {
			t.Fatalf("monthly bar %s before the history start", d)
		}
	}
	if _, ok := store.dividends["A"]["2001-06-01"]; ok || len(store.dividends["A"]) != 1 {
		t.Fatalf("dividends %v, want only 2005's", store.dividends["A"])
	}
}

func TestAPassStopsAtFMPsRefusalAndLeavesFMPAloneForADay(t *testing.T) {
	store := newFakeStore()
	fmp := &olderFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{}}, refuse: "B", refused: true}
	for _, tk := range []string{"A", "B", "C"} {
		store.list(tk)
		store.put(tk, bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 }))
		fmp.Daily[tk] = newestFirst(bars("2015-01-05", "2021-12-31", func(string) float64 { return 20 }))
	}
	h := testCheck(store, fmp).WithBackfill(true)
	now := h.now()
	st := &historyCheckState{}
	h.runPass(context.Background(), st, backfillPass)

	p := st.Current
	if p == nil || st.Last != nil {
		t.Fatalf("the pass should stop under way: %+v", st)
	}
	if p.After != "A" || p.Checked != 1 || p.Deepened != 1 || p.Failed != 0 {
		t.Fatalf("pass %+v: want it after A, with B left uncounted to do again", *p)
	}
	if want := now.Add(fmpRefusedPause); !h.pausedUntil.Equal(want) {
		t.Fatalf("paused until %v, want %v", h.pausedUntil, want)
	}
	if got := fmt.Sprint(fmp.asked); got != "[A B]" {
		t.Fatalf("asked FMP for %s: C must wait", got)
	}
	var saved historyCheckState
	if err := json.Unmarshal(store.docs[backfillDoc], &saved); err != nil || saved.Current == nil || saved.Current.After != "A" {
		t.Fatalf("saved %v %+v: the pass should resume after A", err, saved.Current)
	}

	// While paused, the loop asks FMP for nothing: no backfill, no calendar.
	asked := len(fmp.asked)
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 3 }
	h.Run(context.Background())
	if len(fmp.asked) != asked {
		t.Fatal("no FMP request while paused")
	}
	if _, ok := store.docs[dividendCalendarDoc]; ok {
		t.Fatal("no dividend calendar while paused")
	}

	// A day later, with FMP answering again, it resumes at B.
	fmp.refused = false
	h.now = func() time.Time { return now.Add(fmpRefusedPause + time.Minute) }
	h.runPass(context.Background(), &saved, backfillPass)
	if saved.Last == nil || saved.Last.Checked != 3 || saved.Last.Deepened != 3 || saved.Last.Failed != 0 {
		t.Fatalf("resumed pass %+v", saved.Last)
	}
	if got := fmt.Sprint(fmp.asked[asked:]); got != "[B C]" {
		t.Fatalf("resumed with %s, want B then C", got)
	}
}

func TestAnOrdinaryFailureDoesntPause(t *testing.T) {
	store := newFakeStore()
	fmp := &olderFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{}}, fail: "B"}
	for _, tk := range []string{"A", "B", "C"} {
		store.list(tk)
		store.put(tk, bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 }))
		fmp.Daily[tk] = newestFirst(bars("2015-01-05", "2021-12-31", func(string) float64 { return 20 }))
	}
	h := testCheck(store, fmp).WithBackfill(true)
	st := &historyCheckState{}
	h.runPass(context.Background(), st, backfillPass)
	if st.Last == nil || st.Last.Checked != 3 || st.Last.Deepened != 2 || st.Last.Failed != 1 {
		t.Fatalf("pass %+v: one failed ticker, the rest done", st.Last)
	}
	if !h.pausedUntil.IsZero() {
		t.Fatal("an ordinary failure doesn't pause the loop")
	}
}

func TestFMPClientTellsARefusalApart(t *testing.T) {
	cases := []struct {
		name    string
		handler http.HandlerFunc
		refused bool
		ok      bool
	}{
		{"429 every time", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Retry-After", "0.001")
			w.WriteHeader(http.StatusTooManyRequests)
		}, true, false},
		{"401", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"Error Message":"Invalid API KEY."}`))
		}, true, false},
		{"200 with an error message", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"Error Message":"Limit Reach . Please upgrade your plan"}`))
		}, true, false},
		{"502", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusBadGateway)
		}, false, false},
		{"bars", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"symbol":"A","historical":[{"date":"2003-01-02","open":1,"high":1,"low":1,"close":1,"volume":5}]}`))
		}, false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := httptest.NewServer(c.handler)
			defer srv.Close()
			old := fmpBaseURL
			fmpBaseURL = srv.URL
			defer func() { fmpBaseURL = old }()
			rows, err := NewFMPClientEvery("k", time.Millisecond).FetchDailyRange(context.Background(), "A", historyFrom, "")
			if got := errors.Is(err, ErrFMPRefused); got != c.refused {
				t.Fatalf("refused = %v (%v), want %v", got, err, c.refused)
			}
			if c.ok && (err != nil || len(rows) != 1) {
				t.Fatalf("rows %v, err %v", rows, err)
			}
			if !c.ok && err == nil {
				t.Fatal("want an error")
			}
		})
	}
	// Dividends read the same answers.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"Error Message":"Limit Reach"}`))
	}))
	defer srv.Close()
	old := fmpBaseURL
	fmpBaseURL = srv.URL
	defer func() { fmpBaseURL = old }()
	if _, err := NewFMPClientEvery("k", time.Millisecond).FetchDividends(context.Background(), "A"); !errors.Is(err, ErrFMPRefused) {
		t.Fatalf("dividends: %v, want a refusal", err)
	}
}
