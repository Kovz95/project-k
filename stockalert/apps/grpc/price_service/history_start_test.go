package main

import (
	"testing"
	"time"

	"stockalert/calendar"
)

// The writers keep nothing dated before the database's first day, as the
// worker's (apps/scheduler/internal/price).
func TestStorableDailyRowsDropBarsBeforeTheHistoryStart(t *testing.T) {
	rows := []dailyRow{
		{Date: "2003-01-02", Close: 3},
		{Date: "2002-12-31", Close: 2},
		{Date: "1998-06-01", Close: 1},
	}
	got := storableDailyRows(calendar.ExchangeNYSE, rows, time.Date(2026, 12, 16, 23, 0, 0, 0, time.UTC))
	if len(got) != 1 || got[0].Date != "2003-01-02" {
		t.Fatalf("kept %v, want only 2003-01-02", got)
	}
}
