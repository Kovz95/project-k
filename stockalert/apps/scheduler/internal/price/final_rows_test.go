package price

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func TestFinalDailyRows(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	rows := []DailyRow{{Date: "2026-12-03"}, {Date: "2026-12-02"}, {Date: "garbage"}}
	dates := func(rs []DailyRow) (out []string) {
		for _, r := range rs {
			out = append(out, r.Date)
		}
		return out
	}
	cases := []struct {
		now  time.Time
		want []string
	}{
		// Mid-session and before close + 40: today's bar is an intraday snapshot.
		{time.Date(2026, 12, 3, 11, 0, 0, 0, ny), []string{"2026-12-02", "garbage"}},
		{time.Date(2026, 12, 3, 16, 39, 0, 0, ny), []string{"2026-12-02", "garbage"}},
		// The daily run at close + 40 keeps it.
		{time.Date(2026, 12, 3, 16, 40, 0, 0, ny), []string{"2026-12-03", "2026-12-02", "garbage"}},
	}
	for _, c := range cases {
		got := dates(storableDailyRows(calendar.ExchangeNYSE, rows, c.now))
		if len(got) != len(c.want) {
			t.Errorf("at %s: got %v, want %v", c.now.Format("15:04"), got, c.want)
			continue
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("at %s: got %v, want %v", c.now.Format("15:04"), got, c.want)
				break
			}
		}
	}
	// Half-day 2026-11-27: not final at the early close + 40.
	half := []DailyRow{{Date: "2026-11-27"}}
	if got := storableDailyRows(calendar.ExchangeNYSE, half, time.Date(2026, 11, 27, 13, 40, 0, 0, ny)); len(got) != 0 {
		t.Errorf("half-day 13:40: kept %v, want it dropped until 16:40", dates(got))
	}
}

func TestStorableDailyRowsDropsWeekendDuplicates(t *testing.T) {
	// FMP's ASX history: Sunday 2026-11-01 copies Monday 2026-11-02.
	rows := []DailyRow{
		{Date: "2026-11-03", Close: 56.1},
		{Date: "2026-11-02", Open: 56.5, Close: 56.74, Volume: 9},
		{Date: "2026-11-01", Open: 56.5, Close: 56.74, Volume: 9},
		{Date: "2026-10-30", Close: 55.9},
	}
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	got := storableDailyRows(calendar.ExchangeASX, rows, now)
	if len(got) != 3 {
		t.Fatalf("kept %d rows, want 3 (Sunday dropped): %+v", len(got), got)
	}
	for _, r := range got {
		if r.Date == "2026-11-01" {
			t.Errorf("kept the Sunday duplicate: %+v", got)
		}
	}
	if dups := weekendDuplicateDates(calendar.ExchangeASX, rows); len(dups) != 1 || dups[0].Format("2006-01-02") != "2026-11-01" {
		t.Errorf("weekendDuplicateDates = %v, want [2026-11-01]", dups)
	}
	// A suspended ASX listing's Sunday copy of its frozen price, with no Monday
	// bar beside it (2026-12-13): no session either.
	lone := []DailyRow{{Date: "2026-12-13", Close: 0.12}, {Date: "2026-12-11", Close: 0.12}}
	if got := storableDailyRows(calendar.ExchangeASX, lone, now.AddDate(0, 0, 20)); len(got) != 1 || got[0].Date != "2026-12-11" {
		t.Errorf("ASX kept %+v, want the lone Sunday dropped", got)
	}
	// NSE India's Sunday 2026-02-01 Budget session is real.
	nse := []DailyRow{{Date: "2026-02-02"}, {Date: "2026-02-01"}, {Date: "2026-01-30"}}
	if got := storableDailyRows(calendar.ExchangeNSEIndia, nse, now); len(got) != 3 {
		t.Errorf("NSE INDIA: kept %d rows, want all 3", len(got))
	}
}

func TestStorableDailyRowsDropsClosedDayBars(t *testing.T) {
	// FMP's ASX history holds a bar for Anzac Day 2025, when the exchange was closed.
	rows := []DailyRow{{Date: "2025-04-28", Close: 10.2}, {Date: "2025-04-25", Close: 10.1}, {Date: "2025-04-24", Close: 10.1}}
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	got := storableDailyRows(calendar.ExchangeASX, rows, now)
	if len(got) != 2 || got[0].Date != "2025-04-28" || got[1].Date != "2025-04-24" {
		t.Errorf("ASX kept %+v, want Anzac Day dropped", got)
	}
	if got := storableDailyRows("NYSE", rows, now); len(got) != 3 {
		t.Errorf("NYSE kept %d rows, want all 3", len(got))
	}
}

func TestResampleWeekendSessionJoinsItsWeek(t *testing.T) {
	// NSE's Sunday 2026-02-01 session belongs to the Monday-to-Sunday week
	// stamped Friday 2026-01-30, not to a one-day bar stamped Sunday 2026-02-08.
	rows := []DailyRow{
		{Date: "2026-01-26", Open: 1, High: 1, Low: 1, Close: 1, Volume: 1},
		{Date: "2026-01-30", Open: 2, High: 2, Low: 2, Close: 2, Volume: 2},
		{Date: "2026-02-01", Open: 3, High: 5, Low: 0.5, Close: 3, Volume: 10},
		{Date: "2026-02-02", Open: 4, High: 4, Low: 4, Close: 4, Volume: 30},
	}
	got := map[string]weeklyBar{}
	for _, w := range resampleDailyToWeekly(rows) {
		got[w.WeekEnding.Format("2006-01-02")] = w
	}
	if len(got) != 2 {
		t.Fatalf("got weeks %v, want 2026-01-30 and 2026-02-06", got)
	}
	w := got["2026-01-30"]
	if w.Open != 1 || w.High != 5 || w.Low != 0.5 || w.Close != 3 || w.Volume != 13 {
		t.Errorf("week ending 2026-01-30 = %+v, want open 1 high 5 low 0.5 close 3 volume 13", w)
	}
}
