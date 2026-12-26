package main

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func TestStorableDailyRowsDropsClosedDayBars(t *testing.T) {
	// FMP's ASX history holds a bar for Anzac Day 2025, when the exchange was closed.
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
