package calendar

import (
	"testing"
	"time"
)

// TestSessionsFitRolloverWindow guards the invariant expr's cross-timeframe
// alignment relies on (expr/align.go, rolloverClock): every regular session
// dated D (exchange-local) lies inside the UTC window [D-1 22:00, D 22:00].
// expr treats a daily/weekly/monthly bar dated D as complete at D 22:00 UTC
// when lining it up with hourly bars, so an exchange whose session straddled
// 22:00 UTC would leak a day's close into its own hourly bars, or hide it from
// the next session's. Checked for every day of a year, covering both DST
// states everywhere.
func TestSessionsFitRolloverWindow(t *testing.T) {
	const rolloverHour = 22
	for exchange, closeSpec := range RegularSessionClose {
		openSpec, ok := RegularSessionOpen[exchange]
		if !ok {
			t.Errorf("%s: no regular-session open", exchange)
			continue
		}
		loc, err := time.LoadLocation(closeSpec.TZ)
		if err != nil {
			t.Errorf("%s: load %s: %v", exchange, closeSpec.TZ, err)
			continue
		}
		for d := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC); d.Year() == 2026; d = d.AddDate(0, 0, 1) {
			open := time.Date(d.Year(), d.Month(), d.Day(), openSpec.H, openSpec.M, 0, 0, loc)
			closeAt := time.Date(d.Year(), d.Month(), d.Day(), closeSpec.H, closeSpec.M, 0, 0, loc)
			if exchange == ExchangeFutures {
				open = open.AddDate(0, 0, -1) // its session opens the evening before
			}
			windowEnd := time.Date(d.Year(), d.Month(), d.Day(), rolloverHour, 0, 0, 0, time.UTC)
			windowStart := windowEnd.AddDate(0, 0, -1)
			if open.Before(windowStart) || closeAt.After(windowEnd) {
				t.Errorf("%s session %s (%s–%s UTC) leaves the window %s–%s UTC",
					exchange, d.Format("2006-01-02"),
					open.UTC().Format("01-02 15:04"), closeAt.UTC().Format("01-02 15:04"),
					windowStart.Format("01-02 15:04"), windowEnd.Format("01-02 15:04"))
				break // one report per exchange
			}
		}
	}
}
