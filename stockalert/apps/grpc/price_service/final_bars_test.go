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
