package price

import (
	"context"
	"io"
	"log/slog"
	"sort"
	"strings"
	"testing"
	"time"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

type keptFakeRow struct {
	ex, status string
	asked      time.Time
}

type keptFakeStore struct {
	rows map[string]*keptFakeRow
	doc  []byte
}

func (s *keptFakeStore) names(status string, since time.Time) []KeptName {
	var out []KeptName
	for sym, r := range s.rows {
		if r.status == status && !r.asked.Before(since) {
			out = append(out, KeptName{Symbol: sym, Exchange: r.ex})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Symbol < out[j].Symbol })
	return out
}

func (s *keptFakeStore) PendingKept(_ context.Context, limit int) ([]KeptName, error) {
	out := s.names("pending", time.Time{})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *keptFakeStore) ActiveKept(_ context.Context, since time.Time) ([]KeptName, error) {
	return s.names("kept", since), nil
}

func (s *keptFakeStore) MarkKept(_ context.Context, sym string, _ time.Time) error {
	s.rows[sym].status = "kept"
	return nil
}

func (s *keptFakeStore) MarkKeptMiss(_ context.Context, sym string, _ time.Time) error {
	if s.rows[sym].status == "pending" {
		s.rows[sym].status = "none"
	}
	return nil
}

func (s *keptFakeStore) SeedFutures(context.Context, time.Time) (int64, error) { return 0, nil }

func (s *keptFakeStore) UpsertAppDocument(_ context.Context, arg db.UpsertAppDocumentParams) error {
	s.doc = arg.Payload
	return nil
}

func keptLoop(store *keptFakeStore, upd *refFakeUpdater, now *time.Time) *KeptSeries {
	k := NewKeptSeries(store, store, upd, slog.New(slog.NewTextHandler(io.Discard, nil)))
	k.now = func() time.Time { return *now }
	return k
}

// A pending name is filled through the jobs' refresh ("daily": its whole
// history, weeks, months and dividends for a ticker with nothing stored), then
// refreshed once per session of its calendar; one FMP has no bars for is none.
// The document holds counts, never a name.
func TestKeptFillsThenRefreshesEachSession(t *testing.T) {
	now := nyTime(t, "2026-12-19 12:00") // Saturday: Friday's NYSE bar is final
	asked := now.Add(-time.Hour)
	store := &keptFakeStore{rows: map[string]*keptFakeRow{
		"SPYG":       {ex: calendar.ExchangeNYSE, status: "pending", asked: asked},
		"NOBARS":     {ex: calendar.ExchangeNYSE, status: "pending", asked: asked},
		"^SOMEINDEX": {ex: calendar.ExchangeAnyDay, status: "pending", asked: asked},
		"OLD":        {ex: calendar.ExchangeNYSE, status: "kept", asked: now.Add(-200 * 24 * time.Hour)},
	}}
	upd := &refFakeUpdater{newest: map[string]string{"OLD": "2026-06-01"}, bar: "2026-12-18", late: map[string]bool{"NOBARS": true}}
	k := keptLoop(store, upd, &now)

	k.step(context.Background())
	want := []string{
		"ANYDAY daily ^SOMEINDEX",
		"NYSE daily NOBARS,SPYG",
		// The refresh: ANYDAY's last final session is the 18th (its day ended at
		// UTC-12 on the 19th at 12:00 UTC + 40 min), so it is asked again; NYSE's
		// is the 18th too. OLD wasn't asked for in 180 days: not refreshed.
		"ANYDAY weekly ^SOMEINDEX", "ANYDAY monthly ^SOMEINDEX",
		"NYSE weekly SPYG", "NYSE monthly SPYG",
	}
	if strings.Join(upd.asked, "|") != strings.Join(want, "|") {
		t.Fatalf("asked\n%v\nwant\n%v", upd.asked, want)
	}
	for sym, st := range map[string]string{"SPYG": "kept", "^SOMEINDEX": "kept", "NOBARS": "none", "OLD": "kept"} {
		if got := store.rows[sym].status; got != st {
			t.Errorf("%s is %s, want %s", sym, got, st)
		}
	}
	for _, sym := range []string{"SPYG", "NOBARS", "SOMEINDEX", "OLD"} {
		if strings.Contains(string(store.doc), sym) {
			t.Fatalf("the document names %s: %s", sym, store.doc)
		}
	}
	if !strings.Contains(string(store.doc), `"filled":2`) || !strings.Contains(string(store.doc), `"missed":1`) {
		t.Fatalf("document counts: %s", store.doc)
	}

	// Five seconds on: nothing pending, the refresh not due.
	upd.asked = nil
	now = now.Add(5 * time.Second)
	k.step(context.Background())
	if len(upd.asked) != 0 {
		t.Fatalf("asked again: %v", upd.asked)
	}
	// Fifteen minutes on: the refresh is due, and both groups are done.
	now = now.Add(referenceEvery)
	k.step(context.Background())
	if len(upd.asked) != 0 {
		t.Fatalf("a done group was asked again: %v", upd.asked)
	}
}

// A fill that fails leaves the name pending and FMP alone for referencePause; a
// lone name that fails keptFillTries times is none. A batch failing whole is
// FMP's doing: its names stay pending however often.
func TestKeptFillFailures(t *testing.T) {
	now := nyTime(t, "2026-12-19 12:00")
	store := &keptFakeStore{rows: map[string]*keptFakeRow{
		"BAD": {ex: calendar.ExchangeNYSE, status: "pending", asked: now},
	}}
	upd := &refFakeUpdater{newest: map[string]string{}, bar: "2026-12-18", fail: true}
	k := keptLoop(store, upd, &now)
	for i := 1; i <= keptFillTries; i++ {
		k.fill(context.Background())
		want := "pending"
		if i == keptFillTries {
			want = "none"
		}
		if got := store.rows["BAD"].status; got != want {
			t.Fatalf("try %d: %s, want %s", i, got, want)
		}
		before := len(upd.asked)
		k.fill(context.Background()) // paused
		if len(upd.asked) != before {
			t.Fatalf("try %d: asked FMP while paused", i)
		}
		now = now.Add(referencePause)
	}

	store.rows = map[string]*keptFakeRow{
		"A": {ex: calendar.ExchangeNYSE, status: "pending", asked: now},
		"B": {ex: calendar.ExchangeNYSE, status: "pending", asked: now},
	}
	for i := 0; i < keptFillTries+1; i++ {
		k.fill(context.Background())
		now = now.Add(referencePause)
	}
	if store.rows["A"].status != "pending" || store.rows["B"].status != "pending" {
		t.Fatalf("a batch FMP refused was given up: %s %s", store.rows["A"].status, store.rows["B"].status)
	}
}
