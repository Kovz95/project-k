package calendar

import "time"

// Daily bars FMP holds for a day the exchange was closed.
//
// FMP's ASX history has a bar dated Friday 2025-04-25 (Anzac Day; the ASX was
// closed) for nearly every ticker. viz's Price sources report found it on 269
// of the 281 Australian names it compares (2026-12-16), and migration 024
// deleted the stored ones. The daily writers drop these days from every fetch,
// so a backfill can't store one again: price_service fetches 750 days for a
// ticker it holds nothing for.
//
// The generated holiday list (holidays_generated.go) starts in 2026 and drives
// scheduling, not which bars are stored. This short list is separate: each day
// on it was found in FMP's data and checked against the exchange's closures.
var closedDayBars = map[string]map[string]bool{
	ExchangeASX: {"2025-04-25": true},
}

// ClosedDayBar reports whether a daily bar dated date (its calendar day) is one
// FMP holds for a day the exchange was closed (closedDayBars).
// Futures' are worked out by rule: every holiday but Good Friday (futures.go).
func ClosedDayBar(exchange string, date time.Time) bool {
	if exchange == ExchangeFutures {
		return futuresHoliday(date) && !isGoodFriday(date)
	}
	return closedDayBars[exchange][date.Format("2006-01-02")]
}
