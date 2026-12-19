package price

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
)

func TestPeriodRebuild(t *testing.T) {
	store := newFakeStore()
	price := func(d string) float64 { return 10 + float64(d[9]-'0')/10 }

	// L: listed on NYSE, stored right (its forming week and month too, as put
	// writes every period): nothing to do.
	store.list("L")
	store.put("L", bars("2026-01-05", "2026-12-16", price))

	// R: retired (no metadata).
	store.put("R", bars("2025-01-06", "2025-06-30", price))
	stale := store.weeklyRest["R"]["2025-02-07"]
	stale.Open = 999
	store.weeklyRest["R"]["2025-02-07"] = stale // a stale open
	delete(store.monthly["R"], "2025-03-31")    // a month missing inside
	for _, d := range []string{"2025-04-14", "2025-04-15", "2025-04-16", "2025-04-17", "2025-04-18"} {
		delete(store.daily["R"], d) // a stored week (and April) whose days are gone
	}
	store.weekly["R"]["2024-12-27"] = 5 // before the first daily bar: left

	// M: retired, no monthly bars at all.
	store.put("M", bars("2025-01-06", "2025-06-30", price))
	delete(store.monthly, "M")

	// S: a series of its own (no metadata), trading to the day before: its
	// forming week and month aren't written, an older stale week is.
	store.put("S", bars("2026-06-01", "2026-12-16", price))
	delete(store.weekly["S"], "2026-12-18")
	delete(store.monthly["S"], "2026-12-16")
	store.weekly["S"]["2026-07-10"] = 1

	h := testCheck(store, &MockFMP{})
	if !h.versionedDone(context.Background(), periodPass) {
		t.Fatal("the rebuild should have finished")
	}
	var st historyCheckState
	if err := json.Unmarshal(store.docs[periodRebuildDoc], &st); err != nil || st.Last == nil || st.Current != nil {
		t.Fatalf("saved: %v %+v", err, st)
	}
	got := *st.Last
	got.Started, got.Finished, got.After = time.Time{}, nil, ""
	want := historyPass{Checked: 4, Version: periodRebuildVersion,
		WeeksRebuilt: 2, WeeksRemoved: 1, WeeksDiffer: 2,
		MonthsRebuilt: 2, MonthsDiffer: 1, MonthsMissing: 7}
	if got != want {
		t.Fatalf("counts %+v\nwant %+v", got, want)
	}
	if st.Last.After != "S" {
		t.Fatalf("after %q", st.Last.After)
	}

	// R: every week and month is the rule's again; the week before its dailies stays.
	rule := resampleDailyToWeekly(storedDailyRows(mustDaily(t, store, "R")))
	for _, w := range rule {
		d := w.WeekEnding.Format("2006-01-02")
		if store.weekly["R"][d] != w.Close || store.weeklyRest["R"][d].Open != w.Open || store.weeklyRest["R"][d].Volume != w.Volume {
			t.Fatalf("R week %s: %v %+v, want %+v", d, store.weekly["R"][d], store.weeklyRest["R"][d], w)
		}
	}
	if _, ok := store.weekly["R"]["2025-04-18"]; ok {
		t.Fatal("R's week without days should be gone")
	}
	if store.weekly["R"]["2024-12-27"] != 5 {
		t.Fatal("R's week before its first daily bar should stay")
	}
	if len(store.weekly["R"]) != len(rule)+1 {
		t.Fatalf("R has %d weeks, want %d", len(store.weekly["R"]), len(rule)+1)
	}
	if _, ok := store.monthly["R"]["2025-03-31"]; !ok {
		t.Fatal("R's missing March should be written")
	}
	if len(store.monthly["M"]) != 6 {
		t.Fatalf("M has %d months, want January to June", len(store.monthly["M"]))
	}
	// S: the forming week and month stay unwritten, the stale week is fixed.
	if _, ok := store.weekly["S"]["2026-12-18"]; ok {
		t.Fatal("S's forming week was written")
	}
	if _, ok := store.monthly["S"]["2026-12-16"]; ok {
		t.Fatal("S's forming month was written")
	}
	if store.weekly["S"]["2026-07-10"] == 1 {
		t.Fatal("S's stale week should be rebuilt")
	}
	// L's forming week, stored, is no extra: it is after the last finished one.
	if _, ok := store.weekly["L"]["2026-12-18"]; !ok {
		t.Fatal("L's newest stored week shouldn't go")
	}

	// Done for this version: a later call does nothing.
	store.weekly["R"]["2025-02-07"] = 1
	if !h.versionedDone(context.Background(), periodPass) || store.weekly["R"]["2025-02-07"] != 1 {
		t.Fatal("a finished version runs again")
	}
	// An older version's finished pass runs again.
	st.Last.Version = periodRebuildVersion - 1
	old, _ := json.Marshal(st)
	store.docs[periodRebuildDoc] = old
	if !h.versionedDone(context.Background(), periodPass) || store.weekly["R"]["2025-02-07"] == 1 {
		t.Fatal("a raised version should rebuild again")
	}
}

func mustDaily(t *testing.T, s *fakeStore, ticker string) []db.GetDailyPricesBatchRow {
	t.Helper()
	rows, err := s.GetDailyPricesBatch(context.Background(), db.GetDailyPricesBatchParams{Tickers: []string{ticker}, SinceDate: allHistory})
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestDiffPeriods(t *testing.T) {
	want := []rulePeriod{
		{key: "2026-12-04", stamp: "2026-12-04", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10},
		{key: "2026-12-11", stamp: "2026-12-11", open: 0, high: 2, low: 0.5, close: 1.5, volume: 0},
	}
	row := func(key, stamp string, open float64, volume int64) storedPeriod {
		return storedPeriod{key: key, stamp: stamp, open: pgtype.Float8{Float64: open, Valid: true}, high: pgtype.Float8{Float64: 2, Valid: true},
			low: pgtype.Float8{Float64: 0.5, Valid: true}, close: 1.5, volume: pgtype.Int8{Int64: volume, Valid: true}}
	}
	same := []storedPeriod{row("2026-12-04", "2026-12-04", 1, 10), row("2026-12-11", "2026-12-11", 0, 0)}
	if d := diffPeriods(want, same); d.stale() {
		t.Fatalf("same: %+v", d)
	}
	// A NULL reads as 0, as every reader reads it.
	nulls := []storedPeriod{same[0], same[1]}
	nulls[1].open, nulls[1].volume = pgtype.Float8{}, pgtype.Int8{}
	if d := diffPeriods(want, nulls); d.stale() {
		t.Fatalf("NULL for 0: %+v", d)
	}
	// Another stamp in the same week (a legacy Thursday row) differs.
	if d := diffPeriods(want, []storedPeriod{row("2026-12-04", "2026-12-03", 1, 10), same[1]}); d.differ != 1 {
		t.Fatalf("stamp: %+v", d)
	}
	// A second row of one week, a row inside the span with no period, and one after it.
	extra := append([]storedPeriod{}, same...)
	extra = append(extra, row("2026-12-04", "2026-12-01", 1, 10), row("2026-12-18", "2026-12-18", 1, 1))
	if d := diffPeriods(want[:1], append(extra, row("2026-11-27", "2026-11-27", 1, 1))); d.extra != 1 || d.missing != 0 {
		t.Fatalf("a second row only, the rest outside the span: %+v", d)
	}
	gap := []rulePeriod{want[0], {key: "2026-12-25", stamp: "2026-12-25", close: 1}}
	if d := diffPeriods(gap, extra); d.extra != 3 || d.missing != 1 {
		t.Fatalf("inside the span: %+v", d)
	}
	if d := diffPeriods(nil, extra); d.stale() {
		t.Fatalf("no finished period: %+v", d)
	}
}

func TestNoCheckWhileThePeriodRebuildIsUnfinished(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	store.put("A", bars("2026-01-05", "2026-06-30", func(string) float64 { return 20 }))
	h := testCheck(store, &MockFMP{})
	done, _ := json.Marshal(historyCheckState{Last: &historyPass{Started: h.now(), Version: dividendRefreshVersion}})
	store.docs[dividendRefreshDoc] = done
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 2 } // the start delay, then stop
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the worker stops during the rebuild
	h.Run(ctx)
	if _, ok := store.docs[historyCheckDoc]; ok {
		t.Fatal("no check while the rebuild is unfinished")
	}
	var st historyCheckState
	if err := json.Unmarshal(store.docs[periodRebuildDoc], &st); err != nil || st.Current == nil || st.Current.Version != periodRebuildVersion {
		t.Fatalf("the rebuild should be saved under way: %v %+v", err, st)
	}
}
