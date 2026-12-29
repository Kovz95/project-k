package price

import (
	"context"
	"testing"
	"time"

	"stockalert/calendar"
)

// Monday 2026-12-28 as FMP served it at 18:30 New York: one price from the next
// session, and the session's hourly candles.
func TestFuturesStubIsBuiltFromHourly(t *testing.T) {
	now := time.Date(2026, 12, 28, 23, 30, 0, 0, time.UTC)
	stub := DailyRow{Date: "2026-12-28", Open: 7480.25, High: 7480.25, Low: 7480.25, Close: 7480.25}
	thursday := DailyRow{Date: "2026-12-24", Open: 7454.25, High: 7499.75, Low: 7440, Close: 7494.25, Volume: 9}
	hourly := []HourlyRow{ // newest first, as FMP sends them
		{Date: "2026-12-28 18:00:00", Open: 7480.5, High: 7999, Low: 7000, Close: 7481, Volume: 5}, // Tuesday's session
		{Date: "2026-12-28 16:00:00", Open: 7481.75, High: 7484.75, Low: 7478.75, Close: 7482, Volume: 30},
		{Date: "2026-12-28 10:00:00", Open: 7490, High: 7501, Low: 7466.5, Close: 7470, Volume: 200},
		{Date: "2026-12-27 18:00:00", Open: 7492, High: 7495, Low: 7488, Close: 7490, Volume: 10}, // Sunday evening
		{Date: "2026-12-24 12:00:00", Open: 1, High: 1, Low: 1, Close: 1, Volume: 1},
	}
	u := NewUpdater(nil, &MockFMP{Hourly: map[string][]HourlyRow{"ESUSD": hourly}}, nil, 0, 0, 0, 0)
	rows := []DailyRow{stub, thursday}
	got := storableDailyRows(calendar.ExchangeFutures, u.fillFuturesDays(context.Background(), calendar.ExchangeFutures, "ESUSD", rows, now), now)
	want := DailyRow{Date: "2026-12-28", Open: 7492, High: 7501, Low: 7466.5, Close: 7482, Volume: 240}
	if len(got) != 2 || got[0] != want || got[1] != thursday {
		t.Fatalf("got %+v, want %+v then Thursday's as FMP has it", got, want)
	}
	if rows[0] != stub {
		t.Error("the fetched rows were changed")
	}
	// No hourly candles: the stub isn't stored.
	got = storableDailyRows(calendar.ExchangeFutures, u.fillFuturesDays(context.Background(), calendar.ExchangeFutures, "DCUSD", rows, now), now)
	if len(got) != 1 || got[0] != thursday {
		t.Errorf("without hourly candles: got %+v, want Thursday only", got)
	}
}

func TestOneFuturesPriceAnOldDayOrAStockKeepsItsBar(t *testing.T) {
	now := time.Date(2026, 12, 28, 23, 30, 0, 0, time.UTC)
	old := []DailyRow{{Date: "2026-12-14", Open: 16, High: 16, Low: 16, Close: 16, Volume: 3}}
	if got := storableDailyRows(calendar.ExchangeFutures, old, now); len(got) != 1 {
		t.Error("a settled one-price futures day was dropped")
	}
	day := []DailyRow{{Date: "2026-12-28", Open: 16, High: 16, Low: 16, Close: 16}}
	if got := storableDailyRows(calendar.ExchangeNYSE, day, now); len(got) != 1 {
		t.Error("a stock's one-price day was dropped")
	}
}
