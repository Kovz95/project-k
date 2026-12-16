package main

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func d(s string) time.Time {
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		panic(err)
	}
	return t
}

func TestStorableWeeks(t *testing.T) {
	ny, _ := time.LoadLocation("America/New_York")
	now := time.Date(2026, 12, 2, 18, 0, 0, 0, ny) // Wednesday evening
	bars := []weeklyBar{
		{WeekEnding: d("2026-11-27")}, // oldest bucket of the fetch
		{WeekEnding: d("2026-12-04")}, // the current, unfinished week
		{WeekEnding: d("2026-11-20")},
	}
	got := storableWeeks(calendar.ExchangeNYSE, bars, true, now)
	if len(got) != 1 || !got[0].WeekEnding.Equal(d("2026-11-27")) {
		t.Errorf("incremental: got %v, want only 2026-11-27 (oldest dropped, current week unfinished)", got)
	}
	got = storableWeeks(calendar.ExchangeNYSE, bars, false, now)
	if len(got) != 2 {
		t.Errorf("full backfill: got %d bars, want 2 (only the unfinished week dropped)", len(got))
	}
	// Friday at the 16:40 run the week is complete.
	fri := time.Date(2026, 12, 4, 16, 40, 0, 0, ny)
	if got := storableWeeks(calendar.ExchangeNYSE, bars[1:2], false, fri); len(got) != 1 {
		t.Error("the week should be storable at Friday's close + 40")
	}
}

func TestStorableMonths(t *testing.T) {
	ny, _ := time.LoadLocation("America/New_York")
	// A manual update on Dec 15: the fetch starts mid-November (oldest bucket,
	// partial) and December hasn't finished, so nothing is stored.
	now := time.Date(2026, 12, 15, 18, 0, 0, 0, ny)
	bars := []monthlyBar{{MonthEnding: d("2026-11-30")}, {MonthEnding: d("2026-12-15")}}
	if got := storableMonths(calendar.ExchangeNYSE, bars, true, now); len(got) != 0 {
		t.Errorf("got %v, want none", got)
	}
	// On Jan 5: November is the partial oldest bucket, December is complete,
	// January isn't.
	now = time.Date(2027, 1, 5, 18, 0, 0, 0, ny)
	bars = []monthlyBar{{MonthEnding: d("2026-11-30")}, {MonthEnding: d("2026-12-31")}, {MonthEnding: d("2027-01-05")}}
	got := storableMonths(calendar.ExchangeNYSE, bars, true, now)
	if len(got) != 1 || !got[0].MonthEnding.Equal(d("2026-12-31")) {
		t.Errorf("got %v, want only December", got)
	}
}

func TestStorableDailyRowsDropsWeekendDuplicates(t *testing.T) {
	rows := []dailyRow{{Date: "2026-11-02", Close: 50.78}, {Date: "2026-11-01", Close: 50.78}, {Date: "2026-10-30", Close: 51}}
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	got := storableDailyRows(calendar.ExchangeASX, rows, now)
	if len(got) != 2 || got[0].Date != "2026-11-02" || got[1].Date != "2026-10-30" {
		t.Errorf("kept %+v, want the Sunday duplicate dropped", got)
	}
	if dups := weekendDuplicateDates(calendar.ExchangeASX, rows); len(dups) != 1 || dups[0].Time.Format("2006-01-02") != "2026-11-01" {
		t.Errorf("weekendDuplicateDates = %v, want [2026-11-01]", dups)
	}
}

func TestStorableDailyRowsDropsClosedDayBars(t *testing.T) {
	// A 750-day backfill reaches FMP's bar for Anzac Day 2025, when the ASX was closed.
	rows := []dailyRow{{Date: "2025-04-28", Close: 10.2}, {Date: "2025-04-25", Close: 10.1}, {Date: "2025-04-24", Close: 10.1}}
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	got := storableDailyRows(calendar.ExchangeASX, rows, now)
	if len(got) != 2 || got[0].Date != "2025-04-28" || got[1].Date != "2025-04-24" {
		t.Errorf("ASX kept %+v, want Anzac Day dropped", got)
	}
	if got := storableDailyRows("NYSE", rows, now); len(got) != 3 {
		t.Errorf("NYSE kept %d rows, want all 3", len(got))
	}
}
