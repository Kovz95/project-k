package price

import (
	"context"
	"sort"
	"testing"
	"time"

	db "stockalert/database/generated"
)

// sinceRecorder notes where the daily batch read began.
type sinceRecorder struct {
	*fakeStore
	since string
}

func (s *sinceRecorder) GetDailyPricesBatch(ctx context.Context, arg db.GetDailyPricesBatchParams) ([]db.GetDailyPricesBatchRow, error) {
	s.since = day(arg.SinceDate)
	return s.fakeStore.GetDailyPricesBatch(ctx, arg)
}

// TestRevisedPeriods: the daily job's tails reach back over finished weeks and months; a day FMP revised since its
// period was built has that period built again, and nothing else is written.
func TestRevisedPeriods(t *testing.T) {
	store := newFakeStore()
	price := func(d string) float64 { return 10 + float64(d[9]-'0')/10 }
	for _, tk := range []string{"A", "B", "C", "D", "E"} {
		store.put(tk, bars("2026-09-01", "2026-12-18", price))
	}
	// Monday 2026-12-21 at 18:00 UTC, before New York's close: last week and November are finished, December isn't.
	now := time.Date(2026, 12, 21, 18, 0, 0, 0, time.UTC)
	revise := func(tk, d string, f func(r *DailyRow)) {
		r := store.daily[tk][d]
		f(&r)
		store.daily[tk][d] = r // as the daily job's upsert stores it
	}
	tail := func(tk string) dailyFetch {
		var rows []DailyRow
		for d, r := range store.daily[tk] {
			if d >= "2026-11-30" { // a tail of 15 bars: Monday 2026-11-30 to Friday 2026-12-18
				rows = append(rows, r)
			}
		}
		// Newest first, as FMP's historical-price-full sends them (and refreshDaily keeps them): the tail's first
		// period is found from its earliest day, not from rows[0].
		sort.Slice(rows, func(i, j int) bool { return rows[i].Date > rows[j].Date })
		return dailyFetch{ticker: tk, rows: rows}
	}

	// A: Friday's close and volume revised: its week again.
	revise("A", "2026-12-18", func(r *DailyRow) { r.Close *= 1.001; r.Volume += 500 })
	// A week before the tail's first period that is stale is left: it isn't this job's.
	staleOld := store.weeklyRest["A"]["2026-10-30"]
	staleOld.Volume = 1
	store.weeklyRest["A"]["2026-10-30"] = staleOld
	// B: the last day of November revised: its week (Monday 2026-11-30 to Friday 2026-12-04, begun in the month
	// before the tail's newest day) and November again.
	revise("B", "2026-11-30", func(r *DailyRow) { r.Volume = 7777 })
	// C: its whole history was downloaded (rewriteHistory rebuilt it): left, though its week is stale.
	revise("C", "2026-12-18", func(r *DailyRow) { r.Volume = 1 })
	// D: nothing revised: nothing written.
	// E: a finished week the tail reaches isn't stored: written.
	delete(store.weekly["E"], "2026-12-11")
	delete(store.weeklyRest["E"], "2026-12-11")

	// F stopped trading in 2025: its tail is its last 15 bars. The batch still reads from the previous month's first
	// only, and F has nothing after it.
	store.put("F", bars("2025-03-03", "2025-06-30", price))
	var fTail []DailyRow
	for d, r := range store.daily["F"] {
		if d >= "2025-06-10" {
			fTail = append(fTail, r)
		}
	}
	sort.Slice(fTail, func(i, j int) bool { return fTail[i].Date < fTail[j].Date })

	fetched := []dailyFetch{tail("A"), tail("B"), tail("C"), tail("D"), tail("E"), {ticker: "F", rows: fTail, stopped: true}}
	fetched[2].full, fetched[2].whole = true, true
	rec := &sinceRecorder{fakeStore: store}
	weeks, months, err := revisedPeriods(context.Background(), rec, "NYSE", fetched, now)
	if rec.since != "2026-11-01" {
		t.Errorf("the days were read from %s, want 2026-11-01 (the previous month's first)", rec.since)
	}
	if err != nil {
		t.Fatal(err)
	}
	if weeks != 3 || months != 1 {
		t.Fatalf("wrote %d weeks and %d months, want 3 and 1", weeks, months)
	}

	weekIs := func(tk, d string) (float64, int64) { return store.weekly[tk][d], store.weeklyRest[tk][d].Volume }
	if c, v := weekIs("A", "2026-12-18"); c != store.daily["A"]["2026-12-18"].Close || v != 5500 {
		t.Errorf("A's week: close %v volume %d, want the revised day's close and 5500", c, v)
	}
	if _, v := weekIs("A", "2026-10-30"); v != 1 {
		t.Errorf("A's older stale week was rewritten (volume %d): it is before the tail's first period", v)
	}
	if _, v := weekIs("B", "2026-12-04"); v != 7777+4000 {
		t.Errorf("B's week: volume %d, want %d", v, 7777+4000)
	}
	if v := store.monthlyRest["B"]["2026-11-30"].Volume; v != 7777+20*1000 {
		t.Errorf("B's November: volume %d, want %d", v, 7777+20*1000)
	}
	if _, v := weekIs("C", "2026-12-18"); v != 5000 {
		t.Errorf("C's week was written (volume %d): a whole history's periods are rewriteHistory's", v)
	}
	if _, ok := store.weekly["E"]["2026-12-11"]; !ok {
		t.Error("E's missing week wasn't written")
	}
	// December hasn't finished: its stored bar (put wrote one) is left as it was.
	if v := store.monthlyRest["A"]["2026-12-18"].Volume; v != 14*1000 {
		t.Errorf("A's December was written (volume %d): it hasn't finished", v)
	}

	// Run again: everything is the rule's now, so nothing is written.
	if weeks, months, err := revisedPeriods(context.Background(), store, "NYSE", fetched, now); err != nil || weeks+months != 0 {
		t.Fatalf("second run wrote %d weeks and %d months (%v), want none", weeks, months, err)
	}
}
